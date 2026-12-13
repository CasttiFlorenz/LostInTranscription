# Lost in Transcription

Windows 语音接力游戏。每局 4、6 或 8 棒，朗读与识别交替进行，最后逐棒回放实际录音和转写，看看一句话从哪里开始变样。

![黄昏海港主菜单 · 离线演示](docs/menu.jpg)

## 第一次玩

想先体验一局？按下方启动步骤完成构建后，运行 `npm run demo`，选择「开始游戏」→「全 AI」。演示不需要 API Key、显卡或 WSL。要用自己的语音测试真实识别，请使用百炼或本地模型。

- **AI配置** 中选择运行方式和语种。百炼的模型、音色与接入地址可以展开修改。
- **开始游戏** 进入开局准备，也可以从这里打开「历史」回听之前的对局。
- **设置** 分别调整语音、游戏音效和背景音乐。菜单、接力和回放采用不同的钢琴编曲，真人接棒或播放录音时配乐淡出。

## 游戏方式

- **全 AI**：系统从题库随机抽题，AI 完成全部接力。
- **人机混合**：每局由真人接一棒。系统抽题时可随机接棒、选择第 1 棒朗读或在后续随机接棒。
- **自主出题**：在人机混合中输入 1–120 字的题目，由出题者完成第 1 棒朗读，后续交给 AI。
- **普通话接力**：在「AI配置」中只勾选普通话，也可以混合选择普通话和方言。

听写界面会标出录音实际使用的语种。设置了玩家反馈交互机制，每棒可献花或扔鸡蛋，表示“这棒很棒”或“这棒听岔了”；反馈保存在该局历史记录中。

## 启动

需要 Windows x64、Node.js 24 和 npm。

```powershell
npm ci
npm run build
npm start
```

在「AI配置」中选择运行方式和参与语种并保存，至少选择一种语种。

### 本地模型模式

按 [后端部署说明](backend/README.md) 准备模型和独立环境。在「AI配置」选择「本地小模型」，检查朗读和听写两项状态。

| 功能 | 模型 | 默认地址 |
| --- | --- | --- |
| 朗读 | M5-TTS CustomVoice | `http://127.0.0.1:8011` |
| 听写 | Qwen3-ASR 0.6B | `http://127.0.0.1:8012` |

「启动服务」和开局自动启动适用于仓库内运行、使用默认端口的开发环境。客户端会检查仓库旁的 `model-workspace/start.sh` 和仓库内的 `backend/relay_http/start.sh`，使用 WSL 的 `Ubuntu-24.04`、用户 `relay`、工作区 `/home/relay/lit`、`/opt/mamba/bin/micromamba` 和 `/opt/relay` 下的 `relay-m5` 与 `relay-asr` 环境。其他部署方式请按后端说明手动启动两个服务，再检查各自的 `/health`。显示「缺少模型文件」时先检查权重路径。
支持普通话、粤语、川渝话。每次请求会加载模型，可能需要等待几十秒。

服务地址和超时默认可直接使用；如需调整，复制 .env.example 为 .env 并修改 LOCAL_* 配置。模型权重与 Python 环境不包含在 Windows 客户端中。

录音须为 0.2–40 秒且不超过 8 MiB。暂停或退出会中断客户端等待，服务端推理仍可能继续；GPU 忙时等待当前任务结束后重试。

### 百炼 API

选择「百炼 API」，输入标准 API Key，并选择语种。默认使用 qwen-audio-3.1-tts-flash 和 qwen-audio-3.1-asr-flash；模型、地域与音色可在配置中调整。

### 离线演示

运行 npm run demo。演示使用随附音频和本机模拟响应，无需 Key 或模型服务。

## Windows 客户端

运行 npm run package，完整复制 release/LostInTranscription/，运行其中的 LostInTranscription.exe；Offline Demo.cmd 启动离线演示。打包程序从 exe 同目录读取 .env，也可用 LIT_ENV_FILE 指定配置文件。

对局和反馈保存在系统应用数据目录下的 lost-in-transcription/games/。历史播放使用本地 WAV，模型服务离线后仍可回放。

## 项目结构

src/ 为客户端，backend/relay_http/ 为模型 HTTP 服务，assets/audio/ 为离线音频素材，tests/ 为自动回归检查，scripts/ 为构建、打包及桌面检查入口。

```powershell
npm run typecheck
npm test
npm run test:desktop
```

桌面检查需先运行 npm run package。
