# Lost in Transcription

一款 Windows 方言传话游戏。每局有 4、6 或 8 棒。生成棒把上一棒的文字说出来，识别棒把听到的语音写下来。可以让 AI 完成全部接力，也可以随机加入一棒。结算后点选进度节点，逐棒听录音、看文字，找出一句话是从哪里开始变样的。

## 从源码启动

使用 Windows x64、Node.js 24 和 npm。在包含 `package.json` 的目录打开 PowerShell，运行以下命令。首次安装需要联网下载依赖和 Electron 运行时。

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd run demo
```

离线演示使用随附的 WAV 和本机模拟服务，不需要 API Key。识别结果由模拟服务返回。小模型接口已预留，当前版本的本地推理尚未接入。

## 使用百炼 API

构建后运行 `npm.cmd start`。在主菜单进入「AI 玩家配置」，选择「百炼 API」，输入自己的标准百炼 API Key，勾选方言并保存。默认合成和识别模型分别为 `qwen-audio-3.1-tts-flash` 和 `qwen-audio-3.1-asr-flash`。使用共享接入地址时，工作空间 ID 可留空。

## 生成 Windows 客户端

```powershell
npm.cmd run package
```

客户端位于 `release/LostInTranscription/`。完整解压或复制此目录后，双击 `LostInTranscription.exe` 进入游戏，双击 `Offline Demo.cmd` 进入离线演示。

## 文件与验证

`src/` 包含游戏界面、方言与题库、接力流程和模型调用。`prototype/` 下的两段 WAV 供离线演示和测试读取。`examples/` 是首次启动时载入的六棒示例回放。

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run package
npm.cmd run test:desktop
```

桌面验收在本机通过模拟麦克风和离线服务运行。
