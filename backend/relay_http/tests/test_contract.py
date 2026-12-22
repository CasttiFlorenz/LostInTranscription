"""只在 CPU 上检查 HTTP 接口和调度。这些测试不加载真实语音模型。"""
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
import wave
import httpx

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import JobError, gpu_lock, run_process, sha256, write_json
from server import create_app



def wav():
    """生成一段 1 秒的静音 wav，供接口测试代替真实合成结果。"""
    data = io.BytesIO()
    with wave.open(data, 'wb') as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(16000)
        f.writeframes(b'\0\0' * 16000)
    return data.getvalue()


class HTTPContract(unittest.TestCase):
    """用临时目录和假推理进程，检查对外约定是否保持稳定。"""

    def setUp(self):
        """准备一份最小的本地模型目录，使配置检查可以通过。"""
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        for name in ['m5_custom', 'm5_codec', 'qwen_asr']:
            folder = self.root / 'models' / name
            folder.mkdir(parents=True)
            (folder / 'config.json').write_text('{}')
        (self.root / 'models/m5_custom/conditioning.json').write_text('{}')
        (self.root / 'third_party/M5-TTS').mkdir(parents=True)
        (self.root / 'third_party/M5-TTS/inference.py').write_text('')
        (self.root / 'records/versions').mkdir(parents=True)
        write_json(self.root / 'records/versions/model-manifest.json',
                   {key: {'revision': 'test-only', 'repo_id': key} for key in ['m5_custom', 'm5_codec', 'qwen_asr']})
        self.tts = TestClient(create_app('tts', self.root))
        self.asr = TestClient(create_app('asr', self.root))

    def tearDown(self):
        """删除本次测试的临时目录。"""
        self.temp.cleanup()

    @staticmethod
    def fake_child(args, log_path, timeout, lock_fd=None, env=None):
        """代替真实推理：合成写一段静音，识别返回固定文本。"""
        kind, folder = args[2], Path(args[3])
        if kind == 'tts':
            (folder / 'audio.wav').write_bytes(wav())
            value = {'ok': True, 'audio_sha256': sha256(folder / 'audio.wav'), 'duration_s': 1, 'sample_rate': 16000}
        else:
            value = {'ok': True, 'text_raw': '十點，原樣保留。', 'input_audio_sha256': sha256(folder / 'original.bin')}
        write_json(folder / 'result.json', value)
        return 0

    def test_health_is_not_model_validation(self):
        """健康检查只表示服务活着且文件齐全，不表示模型已经加载。"""
        body = self.tts.get('/health').json()
        self.assertTrue(body['http_alive'])
        self.assertTrue(body['configured'])
        self.assertFalse(body['model_loaded'])

    def test_language_mode_validation_and_forwarding(self):
        self.assertEqual(self.asr.get('/health').json()['language_modes'], ['auto', 'known'])
        with patch('common.run_process', side_effect=self.fake_child) as child:
            invalid = self.asr.post('/asr?dialect=yue&request_id=invalid&language_mode=bad', content=wav())
            self.assertEqual(invalid.status_code, 422)
            child.assert_not_called()
            for suffix, expected in [('', 'auto'), ('&language_mode=known', 'known')]:
                response = self.asr.post('/asr?dialect=yue&request_id=mode' + suffix, content=wav())
                self.assertEqual(response.status_code, 200)
                folder = self.asr.app.state.jobs.records / response.json()['job_id']
                payload = json.loads((folder / 'request.json').read_text(encoding='utf-8'))
                self.assertEqual(payload['language_mode'], expected)

    def test_mandarin_round_trip(self):
        with patch('common.run_process', side_effect=self.fake_child):
            response = self.tts.post('/tts', json={'request_id': 'mandarin', 'dialect': 'zh', 'text': '今天下午四点见。'})
            self.assertEqual(response.status_code, 200)
            audio = self.tts.get(response.json()['audio_url']).content
            recognized = self.asr.post('/asr?dialect=zh&request_id=mandarin-asr', content=audio,
                                       headers={'Content-Type': 'audio/wav'})
            self.assertEqual(recognized.status_code, 200)
            self.assertEqual(recognized.json()['input_audio_sha256'], response.json()['audio_sha256'])

    def test_round_trip_and_audio_identity(self):
        """合成出的音频原样传给识别，两边记录的哈希必须相同。"""
        with patch('common.run_process', side_effect=self.fake_child):
            tts = self.tts.post('/tts', json={'request_id': 'hop-1', 'dialect': 'yue', 'text': '四點。'})
            self.assertEqual(tts.status_code, 200)
            voice = self.tts.get(tts.json()['audio_url']).content
            asr = self.asr.post('/asr?dialect=yue&request_id=hop-1-asr', content=voice,
                                headers={'Content-Type': 'audio/wav'})
            self.assertEqual(asr.status_code, 200)
            self.assertEqual(asr.json()['text_raw'], '十點，原樣保留。')
            self.assertEqual(asr.json()['input_audio_sha256'], tts.json()['audio_sha256'])
            original = self.asr.get(asr.json()['original_audio_url']).content
            self.assertEqual(original, voice)

    def test_validation_does_not_launch_model(self):
        """非法方言、空白文本和多余字段应在启动模型前被拒绝。"""
        with patch('common.run_process') as child:
            for body in [dict(request_id='x', dialect='wu', text='x'),
                         dict(request_id='x', dialect='yue', text='   '),
                         dict(request_id='x', dialect='yue', text='x', original_question='leak')]:
                self.assertEqual(self.tts.post('/tts', json=body).status_code, 422)
            child.assert_not_called()

    def test_asr_empty_and_oversized(self):
        """空音频返回 422，超过 8MiB 返回 413，并且都不启动推理。"""
        with patch('common.run_process') as child:
            self.assertEqual(self.asr.post('/asr?dialect=chuan&request_id=x', content=b'').status_code, 422)
            self.assertEqual(self.asr.post('/asr?dialect=chuan&request_id=x', content=b'x' * (8 * 1024 * 1024 + 1)).status_code, 413)
            child.assert_not_called()

    def test_shared_gpu_lock_rejects_both_services(self):
        """锁已被占用时，合成和识别都应返回 429，且不启动子进程。"""
        path = self.root / 'records/http/gpu.lock'
        with gpu_lock(path), patch('common.run_process') as child:
            response = self.tts.post('/tts', json={'request_id': 'x', 'dialect': 'yue', 'text': 'x'})
            self.assertEqual(response.status_code, 429)
            response = self.asr.post('/asr?dialect=yue&request_id=x', content=wav())
            self.assertEqual(response.status_code, 429)
            self.assertEqual(response.json()['error']['code'], 'GPU_BUSY')
            child.assert_not_called()

    def test_missing_model_fails_without_launch(self):
        """权重文件缺失时返回 503，不尝试启动推理进程。"""
        (self.root / 'models/m5_custom/config.json').unlink()
        with patch('common.run_process') as child:
            response = self.tts.post('/tts', json={'request_id': 'x', 'dialect': 'yue', 'text': 'x'})
            self.assertEqual(response.status_code, 503)
            child.assert_not_called()

    def test_child_failure_is_recorded_and_next_request_can_run(self):
        """一次显存不足被记录后，相同 request_id 的下一次调用仍可得到新任务。"""
        def oom(args, log, timeout, lock_fd=None, env=None):
            write_json(Path(args[3]) / 'result.json', {'ok': False, 'error': {'code': 'GPU_OOM', 'message': 'test OOM'}})
            return 1
        payload = {'request_id': 'same-id', 'dialect': 'yue', 'text': 'x'}
        with patch('common.run_process', side_effect=oom):
            failed = self.tts.post('/tts', json=payload)
            self.assertEqual(failed.status_code, 503)
        with patch('common.run_process', side_effect=self.fake_child):
            success = self.tts.post('/tts', json=payload)
            self.assertEqual(success.status_code, 200)
            self.assertNotEqual(success.json()['job_id'], failed.json()['job_id'])
        records = list((self.root / 'records/http/tts').glob('*/record.json'))
        self.assertEqual(len(records), 2)

    def test_timeout_kills_child_and_releases_lock(self):
        """超时后子进程应被结束，随后同一把 GPU 锁还能再次获取。"""
        pid_file = self.root / 'child.pid'
        script = f'import os,time; open({str(pid_file)!r}, "w").write(str(os.getpid())); time.sleep(30)'
        with gpu_lock(self.root / 'records/http/gpu.lock') as fd:
            with self.assertRaises(JobError) as ctx:
                run_process([sys.executable, '-c', script], self.root / 'timeout.log', 0.3, fd)
            self.assertEqual(ctx.exception.code, 'INFERENCE_TIMEOUT')
        pid = int(pid_file.read_text())
        self.assertFalse(Path(f'/proc/{pid}').exists())
        with gpu_lock(self.root / 'records/http/gpu.lock'):
            pass


if __name__ == '__main__':
    unittest.main(verbosity=2)
