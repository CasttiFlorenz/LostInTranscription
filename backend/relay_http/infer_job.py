"""Load one model per request in a process independent of the HTTP framework."""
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
    """Decode mono 16 kHz PCM and reject malformed audio or invalid durations."""
    import numpy as np
    import soundfile as sf
    source = folder / 'original.bin'
    normalized = folder / 'normalized.wav'
    try:
        # Decode 40.1 s to detect overlong input without silently truncating it.
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file,pipe', '-i', str(source),
                        '-t', '40.1', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
                        str(normalized)], check=True, timeout=30,
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        samples, sr = sf.read(normalized, dtype='float32')
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, RuntimeError) as exc:
        raise JobError('INVALID_AUDIO', 'Cannot decode audio. Upload a valid WAV, WebM, MP3 or M4A recording.', 422) from exc
    duration = len(samples) / sr
    if duration < 0.2:
        raise JobError('INVALID_AUDIO', 'Audio must be at least 0.2 seconds long.', 422)
    if duration > 40:
        raise JobError('AUDIO_TOO_LONG', 'Audio must be between 0.2 and 40 seconds. No audio was truncated.', 422)
    if not np.isfinite(samples).all():
        raise JobError('INVALID_AUDIO', 'Audio contains non-finite samples.', 422)
    return samples, sr, duration


def run(kind, folder, root):
    """Run a single model and return a serializable result."""
    payload = json.loads((folder / 'request.json').read_text(encoding='utf-8'))
    manifest = json.loads((root / 'records/versions/model-manifest.json').read_text(encoding='utf-8'))
    # Reject invalid audio before importing torch or loading weights.
    audio_data = prepare_audio(folder) if kind == 'asr' else None
    language = asr_language(payload) if kind == "asr" else None
    import torch
    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
        raise JobError('MODEL_UNAVAILABLE', 'A BF16-capable NVIDIA GPU is required.', 503)
    import flash_attn
    torch.cuda.synchronize()
    torch.cuda.reset_peak_memory_stats()
    started = time.perf_counter()
    if kind == 'tts':
        # Use the upstream M5 loader with local weights.
        sys.path.insert(0, str(root / 'third_party/M5-TTS'))
        from inference import M5TTS
        model = M5TTS.from_pretrained(str(root / 'models/m5_custom'),
            codec=str(root / 'models/m5_codec'), device='cuda:0',
            attention='flash_attention_2', local_files_only=True)
        # Read the actual dtype from the upstream private model instance.
        network = getattr(model.generator, '_model', None)
    else:
        # Qwen3-ASR detects the language unless the caller supplies a hint.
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
    # Measure inference separately from model loading.
    torch.cuda.reset_peak_memory_stats()
    torch.cuda.synchronize()
    started = time.perf_counter()
    with torch.inference_mode():
        if kind == 'tts':
            # Fix the seed and sampling settings for comparisons across runs.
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
        # Treat near-limit output as potentially truncated.
        if duration >= 39.9:
            raise JobError('AUDIO_TOO_LONG', 'Output may be truncated at the generation limit. Shorten the input.', 422)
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
    # The server passes the service kind, job directory and workspace root.
    kind, folder_arg, root_arg = sys.argv[1:]
    folder = Path(folder_arg)
    try:
        value = run(kind, folder, Path(root_arg))
        write_json(folder / 'result.json', value)
    except Exception as exc:
        traceback.print_exc()
        # Avoid importing torch on early failures. Return a stable error code.
        code = getattr(exc, 'code', 'INFERENCE_FAILED')
        if 'out of memory' in str(exc).lower():
            code = 'GPU_OOM'
        elif isinstance(exc, (ImportError, FileNotFoundError)):
            code = 'MODEL_UNAVAILABLE'
        write_json(folder / 'result.json', {'ok': False, 'error': {'code': code, 'message': str(exc)[:500]}})
        sys.exit(1)
