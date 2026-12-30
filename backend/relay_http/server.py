"""Model-free HTTP layer. Use relay-m5 for synthesis and relay-asr for recognition."""
"""Validate requests and enforce upload and concurrency limits."""
import asyncio
import importlib.metadata
import os
from pathlib import Path
import re
import time
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator

from common import JobError, Jobs, write_json


class TTSInput(BaseModel):
    """Reject extra fields to prevent leaking the original prompt into a relay."""

    model_config = ConfigDict(extra='forbid')
    request_id: str = Field(min_length=1, max_length=80, pattern=r'^[A-Za-z0-9_.-]+$')
    dialect: Literal['zh', 'yue', 'chuan']
    text: str = Field(min_length=1, max_length=120)

    @field_validator('text')
    @classmethod
    def nonempty(cls, text):
        """Reject blank input but preserve the exact submitted text."""
        if not text.strip():
            raise ValueError('text cannot be blank')
        return text  # Leave normalization to the upstream synthesizer.


def create_app(kind=None, root=None):
    """Build one service. The environment can supply kind and root."""
    kind = kind or os.environ.get('RELAY_KIND', '')
    if kind not in ('tts', 'asr'):
        raise RuntimeError('Set RELAY_KIND=tts or RELAY_KIND=asr')
    root = root or os.environ.get('RELAY_ROOT')
    if not root:
        raise RuntimeError('Set RELAY_ROOT to your Linux project root')
    jobs = Jobs(kind, root)
    app = FastAPI(title='Dialect Relay ' + kind.upper(), version='1.0')
    app.state.jobs = jobs

    @app.exception_handler(JobError)
    async def job_error(request, exc):
        """Tell clients to wait two seconds before retrying a busy GPU."""
        return JSONResponse(status_code=exc.status,
            content={'ok': False, 'error': {'code': exc.code, 'message': exc.message},
                     'job_id': getattr(request.state, 'job_id', None)},
            headers={'Retry-After': '2'} if exc.status == 429 else None)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        """Never echo user text or uploaded audio in validation errors."""
        return JSONResponse(status_code=422, content={'ok': False, 'error': {
            'code': 'INVALID_INPUT', 'message': 'Check the field types and limits in /docs.'}})

    @app.get('/health')
    def health():
        """Report file readiness only. Workers load models on demand."""
        missing = jobs.check_config()
        last = sorted(jobs.records.glob('*/record.json'), key=lambda p: p.stat().st_mtime, reverse=True)
        return {'service': kind, 'http_alive': True, 'configured': not missing,
                'model_loaded': False, 'model_validation': 'requires a successful /tts or /asr request',
                'lifecycle': 'per_request_process', 'language_modes': ['auto', 'known'], 'missing': missing,
                'last_record_exists': bool(last)}

    @app.get('/audio/{job_id}/{variant}')
    def audio(job_id: str, variant: str):
        """Serve job audio by validated ID. Invalid IDs return 404."""
        if not re.fullmatch(r'[a-f0-9]{32}', job_id):
            raise HTTPException(404)
        filenames = {'output': 'audio.wav'} if kind == 'tts' else {'original': 'original.bin', 'normalized': 'normalized.wav'}
        if variant not in filenames:
            raise HTTPException(404)
        path = jobs.records / job_id / filenames[variant]
        if not path.is_file():
            raise HTTPException(404)
        # The original upload may use any browser-supported audio container.
        media = 'audio/wav' if path.suffix == '.wav' else 'application/octet-stream'
        return FileResponse(path, media_type=media, filename=path.name)

    if kind == 'tts':
        @app.post('/tts')
        async def tts(data: TTSInput, request: Request):
            """Run synthesis in a background thread and return the audio URL."""
            folder, job = jobs.new(data.request_id, data.dialect)
            request.state.job_id = job['job_id']
            # Keep blocking worker supervision off the event loop.
            result = await asyncio.to_thread(jobs.execute, folder, job, data.model_dump())
            result = dict(result, audio_id=job['job_id'], audio_url=f"/audio/{job['job_id']}/output")
            write_json(folder / 'record.json', result)
            return result
    else:
        @app.post('/asr')
        async def asr(request: Request, dialect: Literal['zh', 'yue', 'chuan'], request_id: str, language_mode: Literal['auto', 'known'] = 'auto'):
            """Save raw audio before starting recognition."""
            if not re.fullmatch(r'[A-Za-z0-9_.-]{1,80}', request_id):
                raise JobError('INVALID_INPUT', 'request_id has an invalid format', 422)
            folder, job = jobs.new(request_id, dialect)
            request.state.job_id = job['job_id']
            count = 0
            try:
                # Expect raw bytes rather than multipart data or a client-side path.
                with open(folder / 'original.bin', 'wb') as stream:
                    async for chunk in request.stream():
                        count += len(chunk)
                        if count > 8 * 1024 * 1024:
                            raise JobError('INVALID_AUDIO', 'Upload exceeds 8 MiB.', 413)
                        stream.write(chunk)
                if count == 0:
                    raise JobError('INVALID_AUDIO', 'Empty audio upload.', 422)
                payload = {'dialect': dialect, 'request_id': request_id,
                           'language_mode': language_mode, 'original_content_type': request.headers.get('content-type', 'application/octet-stream')}
                result = await asyncio.to_thread(jobs.execute, folder, job, payload)
                result = dict(result, original_audio_url=f"/audio/{job['job_id']}/original")
                write_json(folder / 'record.json', result)
                return result
            except JobError as exc:
                # Record preflight failures here. execute records worker failures.
                if job['status'] == 'received':
                    job.update(status='failed', error={'code': exc.code, 'message': exc.message})
                    write_json(folder / 'record.json', job)
                raise
    return app
