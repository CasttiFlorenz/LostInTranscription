"""Shared job, lock and subprocess utilities. Keep torch out of the HTTP process."""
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
    """A public error code and HTTP status that the server can serialize."""

    def __init__(self, code, message, status=500):
        self.code, self.message, self.status = code, message, status
        super().__init__(message)


def write_json(path, value):
    """Replace the file only after the complete JSON document has been written."""
    path = Path(path)
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    temp.replace(path)


def sha256(path):
    """Hash the audio so clients can verify the downloaded bytes."""
    with open(path, 'rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest() if hasattr(hashlib, 'file_digest') else _hash(stream)


def _hash(stream):
    """Stream 1 MiB chunks on Python versions without file_digest."""
    digest = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b''):
        digest.update(chunk)
    return digest.hexdigest()


@contextmanager
def gpu_lock(path):
    """Wait for exclusive GPU access or return 429 immediately by default."""
    # Keep this inode in place while workers are running or they could lock different files.
    with open(path, 'a+') as stream:
        deadline = time.monotonic() + min(120, max(0, float(os.getenv('RELAY_GPU_WAIT', '0'))))
        while True:
            try:
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise JobError('GPU_BUSY', 'Another speech job is running. Try again shortly.', 429)
                time.sleep(min(0.2, remaining))
        try:
            yield stream.fileno()
        finally:
            fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def run_process(args, log_path, timeout, lock_fd=None, env=None):
    """Terminate the entire process group on timeout and reap its leader."""
    with open(log_path, 'ab') as log:
        # Isolate descendants so the timeout also stops helper processes.
        # Inherit the lock so a surviving worker still owns the GPU if its parent exits.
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
                raise JobError('INFERENCE_TIMEOUT', 'Inference timed out and the worker was stopped.', 504)


class Jobs:
    """Manage paths, readiness checks and worker execution for a single service."""

    def __init__(self, kind, root):
        """Resolve model files, job records and the shared GPU lock."""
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
        """List missing weights, source files and revision metadata."""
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
        """Allocate a fresh folder even when the client reuses a request ID."""
        job_id = uuid.uuid4().hex
        folder = self.records / job_id
        folder.mkdir()
        job = {'schema_version': '1.1', 'job_id': job_id, 'request_id': request_id,
               'kind': self.kind, 'dialect': dialect, 'provider': 'local',
               'status': 'received', 'created_at_unix': time.time()}
        write_json(folder / 'record.json', job)
        return folder, job

    def execute(self, folder, job, payload):
        """Check readiness, lock the GPU and run one worker in this Python environment."""
        started = time.perf_counter()
        try:
            missing = self.check_config()
            if missing:
                raise JobError('MODEL_UNAVAILABLE', 'Model or configuration missing. Check /health.', 503)
            with gpu_lock(self.lock_path) as lock_fd:
                write_json(folder / 'request.json', payload)
                job['status'] = 'running'
                write_json(folder / 'record.json', job)
                # Use local weights only, even if the model library normally downloads files.
                env = dict(os.environ, HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1',
                           TOKENIZERS_PARALLELISM='false')
                rc = run_process([sys.executable, str(Path(__file__).with_name('infer_job.py')),
                                  self.kind, str(folder), str(self.root)],
                                 folder / 'worker.log', self.timeout, lock_fd, env)
                result_file = folder / 'result.json'
                if not result_file.is_file():
                    raise JobError('INFERENCE_FAILED', 'Worker produced no result. Check worker.log.')
                result = json.loads(result_file.read_text(encoding='utf-8'))
                if rc != 0 or not result.get('ok'):
                    error = result.get('error', {})
                    code = error.get('code', 'INFERENCE_FAILED')
                    status = {'INVALID_AUDIO': 422, 'GPU_OOM': 503,
                              'MODEL_UNAVAILABLE': 503, 'AUDIO_TOO_LONG': 422}.get(code, 500)
                    raise JobError(code, error.get('message', 'Inference failed.'), status)
                job.update(result)
                job['status'] = 'succeeded'
                job['elapsed_s'] = time.perf_counter() - started
                write_json(folder / 'record.json', job)
                # Release the GPU lock only after the worker exits.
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
            raise JobError('INFERENCE_FAILED', 'Worker orchestration failed. Check the job record.') from exc
