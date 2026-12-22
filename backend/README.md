# 本地语音服务

TTS 使用 [M5-TTS CustomVoice](https://github.com/ASLP-lab/M5-TTS)，ASR 使用 [Qwen3-ASR 0.6B](https://github.com/QwenLM/Qwen3-ASR)。支持普通话、粤语、川渝话。Windows 运行游戏，Linux / WSL 运行模型服务。模型按请求加载，两个服务通过共享文件锁串行使用 GPU。

## 模型工作目录

下文 /path/to/model-workspace 和 /path/to/LostInTranscription 均为占位符，请替换为自己的实际路径。

```text
model-workspace/
  models/
    m5_custom/          # ASLP-lab/M5-TTS-50M-CustomVoice
    m5_codec/           # ASLP-lab/M5-TTS-Audio-Tokenizer
    qwen_asr/           # Qwen/Qwen3-ASR-0.6B
  third_party/M5-TTS/   # M5 官方源码，包含 inference.py
  records/versions/model-manifest.json
```

源码与权重版本统一记录在 [model-manifest.example.json](model-manifest.example.json)：m5_source.revision 是 M5 源码的 Git commit，其余 revision 是对应模型权重仓库的版本。

按各模型官方说明安装依赖、准备源码和下载权重，再将该文件复制到工作目录的 records/versions/model-manifest.json，确保记录与实际部署版本一致。

分别准备 relay-m5、relay-asr 两个 Python 环境，在各环境安装相应模型依赖及 HTTP 层依赖：

```bash
python -m pip install -r /path/to/LostInTranscription/backend/relay_http/requirements-http.txt
```

需要可访问且支持 BF16 的 NVIDIA GPU、兼容的 PyTorch / CUDA、FlashAttention 2、FFmpeg，以及模型依赖的音频库。权重、环境和第三方模型源码不随本仓库分发，使用时遵循各上游许可证。

## 运行

TTS 终端：

```bash
conda activate relay-m5
export RELAY_ROOT=/path/to/model-workspace
bash /path/to/LostInTranscription/backend/relay_http/start.sh tts
```

ASR 终端：

```bash
conda activate relay-asr
export RELAY_ROOT=/path/to/model-workspace
bash /path/to/LostInTranscription/backend/relay_http/start.sh asr
```

在 Windows 检查 http://127.0.0.1:8011/health 和 http://127.0.0.1:8012/health ，configured=true。model_loaded=false 是按请求加载的正常状态。

两服务必须使用相同 RELAY_ROOT。保持前台终端开启，可直接观察日志；Ctrl+C 停止。端口占用时先确认是否已有服务，勿重复启动。

## HTTP 接口

| 操作 | 请求 | 返回 |
|---|---|---|
| 合成 | POST :8011/tts，JSON：request_id、dialect、text | job_id、audio_url、audio_sha256 |
| 下载 | GET :8011/audio/{job_id}/output | WAV 原始字节 |
| 识别 | POST :8012/asr?dialect=...&request_id=...，请求体为音频原始字节 | text_raw、input_audio_sha256 |

dialect：普通话 zh、粤语 yue、川渝话 chuan。普通话 TTS 使用 lang=Chinese, accent=None；方言使用对应 accent。ASR 查询参数 language_mode 默认为 auto，使用 language=None 自动判断。设为 known 时，普通话和川渝话映射到 Chinese，粤语映射到 Cantonese。川渝话只限定为中文，不指定四川口音。结果中的 model.language_setting 和 model.language_mode 记录实际配置。简体/繁体的回放显示由客户端处理，text_raw 保留模型输出。

本地游戏的「AI配置」提供「识别方式」，可选「自动判断」或「按朗读方言」。后者使用上一棒朗读席位的预设语种，真人可能说出不同语种。旧设置文件默认迁移为自动判断。更新后需从本仓库的 backend/relay_http/start.sh 启动 ASR 服务，确保同目录的 language.py、server.py、infer_job.py 和 common.py 都来自新版源码。仅重建 Windows 客户端不会更新 WSL 中的独立代码副本。

文本限 1–120 字符；音频限 0.2–40 秒、8 MiB。服务仅监听本机 loopback。任务数据保存在 RELAY_ROOT/records/http 下。

429/GPU_BUSY 表示共享锁已被其他请求占用，等待当前推理结束后重试。客户端断连不代表推理已取消。不要删除运行中的 gpu.lock；默认推理超时 480 秒，可用 RELAY_JOB_TIMEOUT 调整，客户端超时需留出传输余量。

## 接口检查

在安装 HTTP 依赖的 Linux Python 环境运行：

```bash
python -m unittest discover -s /path/to/LostInTranscription/backend/relay_http/tests -v
```
