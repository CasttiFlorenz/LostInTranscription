"""WSL 下共用的任务、锁和子进程工具。本模块不导入 torch。"""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
import uuid
from contextlib import contextmanager


class JobError(Exception):
    """携带 HTTP 状态码和错误码的业务异常，由接口层转换成 JSON 响应。"""

    def __init__(self, code, message, status=500):
        self.code, self.message, self.status = code, message, status
        super().__init__(message)


def write_json(path, value):
    """先写入临时文件再替换，避免进程中断时留下半截 JSON。"""
    path = Path(path)
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    temp.replace(path)


def sha256(path):
    """计算文件的 SHA256，供调用方核对下载到的音频是否与服务端一致。"""
    with open(path, 'rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest() if hasattr(hashlib, 'file_digest') else _hash(stream)


def _hash(stream):
    """旧版 Python 没有 file_digest 时，按 1MB 分块计算 SHA256。"""
    digest = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b''):
        digest.update(chunk)
    return digest.hexdigest()


@contextmanager
def gpu_lock(path):
    """按启动配置限时等待跨进程独占锁，默认立即返回 429。"""
    # 服务运行期间不要删除或替换这个锁文件，否则两个进程会失去互斥。
    with open(path, 'a+') as stream:
        deadline = time.monotonic() + min(120, max(0, float(os.getenv('RELAY_GPU_WAIT', '0'))))
        while True:
            try:
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise JobError('GPU_BUSY', '另一条语音任务正在运行，请稍后重试', 429)
                time.sleep(min(0.2, remaining))
        try:
            yield stream.fileno()
        finally:
            fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def run_process(args, log_path, timeout, lock_fd=None, env=None):
    """等待子进程结束。超时后结束整个进程组，并确认子进程已经退出。"""
    with open(log_path, 'ab') as log:
        # start_new_session 让子进程单独成组，超时后可以连同它拉起的进程一起终止。
        # pass_fds 把锁的文件描述符传给子进程，避免父进程关闭锁时子进程仍在运行。
        with subprocess.Popen(args, stdout=log, stderr=subprocess.STDOUT,
                              start_new_session=True, env=env,
                              pass_fds=(() if lock_fd is None else (lock_fd,))) as child:
            try:
                return child.wait(timeout=timeout)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                child.wait()
                raise JobError('INFERENCE_TIMEOUT', '任务超时，推理子进程已终止', 504)


class Jobs:
    """管理一类任务（合成或识别）的目录、配置检查和子进程执行。"""

    def __init__(self, kind, root):
        """按任务类型确定模型目录、记录目录和共享 GPU 锁的位置。"""
        self.kind, self.root = kind, Path(root).expanduser().resolve()
        self.records = self.root / 'records' / 'http' / kind
        self.records.mkdir(parents=True, exist_ok=True)
        self.lock_path = self.root / 'records' / 'http' / 'gpu.lock'
        self.timeout = int(os.environ.get('RELAY_JOB_TIMEOUT', '480'))
        self.manifest_path = self.root / 'records/versions/model-manifest.json'
        self.model_path = self.root / 'models' / ('m5_custom' if kind == 'tts' else 'qwen_asr')
        self.codec_path = self.root / 'models/m5_codec'
        self.m5_repo = self.root / 'third_party/M5-TTS'

    def check_config(self):
        """检查本地权重、源码和版本清单是否齐全。缺什么就返回路径列表。"""
        missing = []
        paths = [self.model_path / 'config.json', self.manifest_path]
        if self.kind == 'tts':
            paths += [self.codec_path / 'config.json', self.m5_repo / 'inference.py',
                      self.model_path / 'conditioning.json']
        for path in paths:
            if not path.is_file():
                missing.append(str(path))
        try:
            manifest = json.loads(self.manifest_path.read_text(encoding='utf-8'))
            keys = ['m5_custom', 'm5_codec'] if self.kind == 'tts' else ['qwen_asr']
            for key in keys:
                if not manifest.get(key, {}).get('revision'):
                    missing.append('manifest revision: ' + key)
        except (OSError, ValueError):
            missing.append('valid model-manifest.json')
        return missing

    def new(self, request_id, dialect):
        """为一次调用分配新的 job_id 和记录目录。相同 request_id 也不会复用旧任务。"""
        job_id = uuid.uuid4().hex
        folder = self.records / job_id
        folder.mkdir()
        job = {'schema_version': '1.1', 'job_id': job_id, 'request_id': request_id,
               'kind': self.kind, 'dialect': dialect, 'provider': 'local',
               'status': 'received', 'created_at_unix': time.time()}
        write_json(folder / 'record.json', job)
        return folder, job

    def execute(self, folder, job, payload):
        """检查配置、占用 GPU 锁，并在同环境的 Python 子进程中完成一次推理。"""
        started = time.perf_counter()
        try:
            missing = self.check_config()
            if missing:
                raise JobError('MODEL_UNAVAILABLE', '配置或本地模型不完整；查看 /health', 503)
            with gpu_lock(self.lock_path) as lock_fd:
                write_json(folder / 'request.json', payload)
                job['status'] = 'running'
                write_json(folder / 'record.json', job)
                # 强制离线，避免推理时再去访问 Hugging Face。
                env = dict(os.environ, HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1',
                           TOKENIZERS_PARALLELISM='false')
                rc = run_process([sys.executable, str(Path(__file__).with_name('infer_job.py')),
                                  self.kind, str(folder), str(self.root)],
                                 folder / 'worker.log', self.timeout, lock_fd, env)
                result_file = folder / 'result.json'
                if not result_file.is_file():
                    raise JobError('INFERENCE_FAILED', '推理子进程未生成结果；查看 worker.log')
                result = json.loads(result_file.read_text(encoding='utf-8'))
                if rc != 0 or not result.get('ok'):
                    error = result.get('error', {})
                    code = error.get('code', 'INFERENCE_FAILED')
                    status = {'INVALID_AUDIO': 422, 'GPU_OOM': 503,
                              'MODEL_UNAVAILABLE': 503, 'AUDIO_TOO_LONG': 422}.get(code, 500)
                    raise JobError(code, error.get('message', '推理失败'), status)
                job.update(result)
                job['status'] = 'succeeded'
                job['elapsed_s'] = time.perf_counter() - started
                write_json(folder / 'record.json', job)
                # 子进程已经结束，离开 with 后才释放跨进程锁。
                return job
        except JobError as exc:
            job.update(status='failed', error={'code': exc.code, 'message': exc.message},
                       elapsed_s=time.perf_counter() - started)
            write_json(folder / 'record.json', job)
            raise
        except Exception as exc:
            job.update(status='failed', error={'code': 'INFERENCE_FAILED', 'message': str(exc)},
                       elapsed_s=time.perf_counter() - started)
            write_json(folder / 'record.json', job)
            raise JobError('INFERENCE_FAILED', '封装层发生错误；查看任务记录') from exc
