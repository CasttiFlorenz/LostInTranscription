"""一次请求对应一个进程、只加载一个模型。本文件不导入 HTTP 框架。"""
import importlib.metadata
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import traceback

from common import JobError, sha256, write_json
from language import asr_language


def prepare_audio(folder):
    """把上传的原始音频解码成 16kHz 单声道 PCM，并拒绝过短、过长或无法解码的输入。"""
    import numpy as np
    import soundfile as sf
    source = folder / 'original.bin'
    normalized = folder / 'normalized.wav'
    try:
        # 最多解码 40.1 秒，用来判断是否超限；超限直接拒绝，不把音频悄悄截短后继续识别。
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file,pipe', '-i', str(source),
                        '-t', '40.1', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
                        str(normalized)], check=True, timeout=30,
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        samples, sr = sf.read(normalized, dtype='float32')
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, RuntimeError) as exc:
        raise JobError('INVALID_AUDIO', '音频不能解码，请上传 WAV/WebM/MP3/M4A 等有效录音', 422) from exc
    duration = len(samples) / sr
    if duration < 0.2:
        raise JobError('INVALID_AUDIO', '输入音频不足 0.2 秒', 422)
    if duration > 40:
        raise JobError('AUDIO_TOO_LONG', '输入音频须为 0.2–40 秒；本服务不会静默截断', 422)
    if not np.isfinite(samples).all():
        raise JobError('INVALID_AUDIO', '音频包含非有限数值', 422)
    return samples, sr, duration


def run(kind, folder, root):
    """在当前进程中加载一个模型并完成一次推理，返回可写入 result.json 的结果。"""
    payload = json.loads((folder / 'request.json').read_text(encoding='utf-8'))
    manifest = json.loads((root / 'records/versions/model-manifest.json').read_text(encoding='utf-8'))
    # 先完成音频解码和校验，再导入体积很大的 torch 与模型。
    audio_data = prepare_audio(folder) if kind == 'asr' else None
    language = asr_language(payload) if kind == "asr" else None
    import torch
    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
        raise JobError('MODEL_UNAVAILABLE', '需要可访问且支持 BF16 的 NVIDIA GPU', 503)
    import flash_attn
    torch.cuda.synchronize()
    torch.cuda.reset_peak_memory_stats()
    started = time.perf_counter()
    if kind == 'tts':
        # 使用作者的 M5 接口加载本地权重，不改模型算法。
        sys.path.insert(0, str(root / 'third_party/M5-TTS'))
        from inference import M5TTS
        model = M5TTS.from_pretrained(str(root / 'models/m5_custom'),
            codec=str(root / 'models/m5_codec'), device='cuda:0',
            attention='flash_attention_2', local_files_only=True)
        # _model 只用于读取实际 dtype，属于作者实现里的内部属性。
        network = getattr(model.generator, '_model', None)
    else:
        # 使用作者的 Qwen3-ASR 接口；language 由请求模式决定，缺省使用自动检测。
        from qwen_asr import Qwen3ASRModel
        model = Qwen3ASRModel.from_pretrained(str(root / 'models/qwen_asr'),
            dtype=torch.bfloat16, device_map='cuda:0', attn_implementation='flash_attention_2',
            max_inference_batch_size=1, max_new_tokens=256, local_files_only=True)
        network = getattr(model, 'model', None)
    torch.cuda.synchronize()
    metrics = {'load_s': time.perf_counter() - started,
               'load_peak_reserved_MiB': torch.cuda.max_memory_reserved() / 2**20,
               'loaded_allocated_MiB': torch.cuda.memory_allocated() / 2**20,
               'loaded_reserved_MiB': torch.cuda.memory_reserved() / 2**20}
    dtype_actual = str(next(network.parameters()).dtype) if network is not None else None
    # 加载耗时单独统计；下面重新计时，得到的是本次推理时间。
    torch.cuda.reset_peak_memory_stats()
    torch.cuda.synchronize()
    started = time.perf_counter()
    with torch.inference_mode():
        if kind == 'tts':
            # 固定种子和采样参数，便于以后对照同一条文本的生成记录。
            torch.manual_seed(42)
            torch.cuda.manual_seed_all(42)
            audio = model.infer(payload['text'], speaker_id=int(os.environ.get('RELAY_SPEAKER_ID', '1')),
                lang='Chinese', accent=None if payload['dialect'] == 'zh' else payload['dialect'], temperature=0.9, topk=10,
                max_audio_length_ms=40000)
        else:
            samples, sr, duration = audio_data
            recognized = model.transcribe(audio=(samples, sr), language=language)
    torch.cuda.synchronize()
    metrics['infer_s'] = time.perf_counter() - started
    metrics['infer_peak_allocated_MiB'] = torch.cuda.max_memory_allocated() / 2**20
    metrics['infer_peak_reserved_MiB'] = torch.cuda.max_memory_reserved() / 2**20
    key = 'm5_custom' if kind == 'tts' else 'qwen_asr'
    configuration = {'model_id': manifest[key]['repo_id'], 'revision': manifest[key]['revision'],
                     'attention': 'flash_attention_2', 'dtype_actual': dtype_actual,
                     'flash_attn_version': flash_attn.__version__, 'torch_version': torch.__version__,
                     'torch_cuda': torch.version.cuda, 'python': sys.version.split()[0],
                     'lifecycle': 'per_request_process', 'config_version': 'http-fa2-v1'}
    if kind == 'tts':
        model.save(folder / 'audio.wav', audio)
        duration = audio.numel() / model.sample_rate
        # 时长贴近 40 秒上限时，视为可能被截断，不把残缺音频当作成功结果。
        if duration >= 39.9:
            raise JobError('AUDIO_TOO_LONG', '输出接近生成上限，可能截断，请缩短输入', 422)
        configuration.update(codec_revision=manifest['m5_codec']['revision'], speaker_id=int(os.environ.get('RELAY_SPEAKER_ID', '1')),
                             lang='Chinese', accent=None if payload['dialect'] == 'zh' else payload['dialect'], seed=42,
                             temperature=0.9, topk=10, max_audio_length_ms=40000)
        result = {'audio_sha256': sha256(folder / 'audio.wav'), 'sample_rate': model.sample_rate,
                  'duration_s': duration, 'received_text': payload['text'], 'tts_normalized_text': None}
    else:
        configuration.update(backend='transformers', language_setting=language, language_mode=payload.get("language_mode", "auto"),
                             max_inference_batch_size=1, max_new_tokens=256)
        result = {'text_raw': recognized[0].text, 'text': recognized[0].text,
                  'detected_language': recognized[0].language,
                  'input_audio_sha256': sha256(folder / 'original.bin'),
                  'normalized_audio_sha256': sha256(folder / 'normalized.wav'),
                  'normalization': {'tool': 'ffmpeg', 'sample_rate': sr, 'channels': 1, 'format': 'PCM16 WAV'},
                  'duration_s': duration, 'sample_rate': sr}
    metrics['rtf'] = metrics['infer_s'] / duration
    result.update(ok=True, model=configuration, metrics=metrics)
    return result


if __name__ == '__main__':
    # 由 HTTP 服务以子进程方式启动：参数依次是任务类型、任务目录、项目根目录。
    kind, folder_arg, root_arg = sys.argv[1:]
    folder = Path(folder_arg)
    try:
        value = run(kind, folder, Path(root_arg))
        write_json(folder / 'result.json', value)
    except Exception as exc:
        traceback.print_exc()
        # 解码或导入失败时不要再导入 torch。按异常类型写成调用方可识别的错误码。
        code = getattr(exc, 'code', 'INFERENCE_FAILED')
        if 'out of memory' in str(exc).lower():
            code = 'GPU_OOM'
        elif isinstance(exc, (ImportError, FileNotFoundError)):
            code = 'MODEL_UNAVAILABLE'
        write_json(folder / 'result.json', {'ok': False, 'error': {'code': code, 'message': str(exc)[:500]}})
        sys.exit(1)
