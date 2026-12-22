"""HTTP 进程本身不加载模型。合成用 relay-m5 启动，识别用 relay-asr 启动。"""
"""接口、参数校验、上传限制和 429 处理"""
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
    """合成请求体。多余字段直接拒绝，避免把原题或提示词混进语音任务。"""

    model_config = ConfigDict(extra='forbid')
    request_id: str = Field(min_length=1, max_length=80, pattern=r'^[A-Za-z0-9_.-]+$')
    dialect: Literal['zh', 'yue', 'chuan']
    text: str = Field(min_length=1, max_length=120)

    @field_validator('text')
    @classmethod
    def nonempty(cls, text):
        """拒绝只含空白的文本，并原样保留调用方提交的文字。"""
        if not text.strip():
            raise ValueError('text 不能全为空白')
        return text  # 文本规范化交给作者的合成代码，这里不改写内容。


def create_app(kind=None, root=None):
    """按任务类型创建合成或识别服务。kind 与 root 也可从环境变量读取。"""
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
        """把业务异常转成 JSON。显卡忙时附带 Retry-After，提示两秒后再试。"""
        return JSONResponse(status_code=exc.status,
            content={'ok': False, 'error': {'code': exc.code, 'message': exc.message},
                     'job_id': getattr(request.state, 'job_id', None)},
            headers={'Retry-After': '2'} if exc.status == 429 else None)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        """参数不合法时只返回固定说明，不把原文或大段上传内容回显出去。"""
        return JSONResponse(status_code=422, content={'ok': False, 'error': {
            'code': 'INVALID_INPUT', 'message': '请按 /docs 中的字段类型和限制提交'}})

    @app.get('/health')
    def health():
        """报告进程存活和本地文件是否齐全。model_loaded 恒为 false，因为模型不常驻。"""
        missing = jobs.check_config()
        last = sorted(jobs.records.glob('*/record.json'), key=lambda p: p.stat().st_mtime, reverse=True)
        return {'service': kind, 'http_alive': True, 'configured': not missing,
                'model_loaded': False, 'model_validation': '需实际 /tts 或 /asr 成功验证',
                'lifecycle': 'per_request_process', 'language_modes': ['auto', 'known'], 'missing': missing,
                'last_record_exists': bool(last)}

    @app.get('/audio/{job_id}/{variant}')
    def audio(job_id: str, variant: str):
        """按任务编号下载合成结果、原始上传或转码后的 wav。非法编号直接 404。"""
        if not re.fullmatch(r'[a-f0-9]{32}', job_id):
            raise HTTPException(404)
        filenames = {'output': 'audio.wav'} if kind == 'tts' else {'original': 'original.bin', 'normalized': 'normalized.wav'}
        if variant not in filenames:
            raise HTTPException(404)
        path = jobs.records / job_id / filenames[variant]
        if not path.is_file():
            raise HTTPException(404)
        # original.bin 可能是浏览器录制的任意音频容器，因此不用 wav 的媒体类型。
        media = 'audio/wav' if path.suffix == '.wav' else 'application/octet-stream'
        return FileResponse(path, media_type=media, filename=path.name)

    if kind == 'tts':
        @app.post('/tts')
        async def tts(data: TTSInput, request: Request):
            """接收方言文本，在后台线程里启动一次性合成进程，并返回音频地址。"""
            folder, job = jobs.new(data.request_id, data.dialect)
            request.state.job_id = job['job_id']
            # 推理是阻塞调用，放到线程中，避免卡住同一个事件循环里的其他请求。
            result = await asyncio.to_thread(jobs.execute, folder, job, data.model_dump())
            result = dict(result, audio_id=job['job_id'], audio_url=f"/audio/{job['job_id']}/output")
            write_json(folder / 'record.json', result)
            return result
    else:
        @app.post('/asr')
        async def asr(request: Request, dialect: Literal['zh', 'yue', 'chuan'], request_id: str, language_mode: Literal['auto', 'known'] = 'auto'):
            """接收原始音频字节，保存后再启动一次性识别进程。dialect 只作记录。"""
            if not re.fullmatch(r'[A-Za-z0-9_.-]{1,80}', request_id):
                raise JobError('INVALID_INPUT', 'request_id 格式不正确', 422)
            folder, job = jobs.new(request_id, dialect)
            request.state.job_id = job['job_id']
            count = 0
            try:
                # 请求体是原始二进制，不是 multipart 表单，也不是调用方电脑上的文件路径。
                with open(folder / 'original.bin', 'wb') as stream:
                    async for chunk in request.stream():
                        count += len(chunk)
                        if count > 8 * 1024 * 1024:
                            raise JobError('INVALID_AUDIO', '上传音频超过 8 MiB', 413)
                        stream.write(chunk)
                if count == 0:
                    raise JobError('INVALID_AUDIO', '音频为空', 422)
                payload = {'dialect': dialect, 'request_id': request_id,
                           'language_mode': language_mode, 'original_content_type': request.headers.get('content-type', 'application/octet-stream')}
                result = await asyncio.to_thread(jobs.execute, folder, job, payload)
                result = dict(result, original_audio_url=f"/audio/{job['job_id']}/original")
                write_json(folder / 'record.json', result)
                return result
            except JobError as exc:
                # 推理开始前就失败时，这里补写失败记录；推理阶段的失败由 execute 自己记录。
                if job['status'] == 'received':
                    job.update(status='failed', error={'code': exc.code, 'message': exc.message})
                    write_json(folder / 'record.json', job)
                raise
    return app
