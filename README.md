# Lost in Transcription

A Windows desktop game of telephone across Chinese dialects. A speaker reads a line, a listener transcribes it, and the next speaker reads **that transcript**. Replay the recordings side by side with the original sentence to find the first change. The interface is in English. The Chinese prompts, speech and transcripts are part of the experiment.

![The English main menu in offline demo mode](docs/menu.png)

## Choose how to play

| Mode | What you need beyond the desktop app | What happens |
| --- | --- | --- |
| Offline demo | Nothing | Bundled WAVs and scripted answers exercise the relay and replay. They cannot recognize new speech. |
| Bailian cloud | Internet, a standard Alibaba Cloud Model Studio API key and model access | Real speech synthesis (TTS) and recognition (ASR). Text and audio go to the provider. Requests can cost money. |
| Local models | Linux or WSL 2 with a compatible NVIDIA GPU and two Python services | M5-TTS and Qwen3-ASR run on your machine. See the [local setup guide](backend/README.md). |

**Already have the Windows package?** Extract the entire folder somewhere writable. Keep the executable beside its DLLs and `resources` directory. Open `Offline Demo.cmd` for a trial or `LostInTranscription.exe` for real speech. You can skip the source build and Node.js installation.

## Build and play a first game

Use Windows x64 with [Git](https://git-scm.com/downloads/win) and [Node.js 24 x64](https://nodejs.org/en/download) including npm. The install needs network access to npm and the Electron binary download. Python, WSL, a GPU and an API key are unnecessary for the demo and desktop build.

Open PowerShell in a writable parent directory. If you downloaded a source archive, extract it and change to the directory containing `package.json` instead of cloning.

```powershell
git clone https://github.com/CasttiFlorenz/LostInTranscription.git
cd LostInTranscription
node --version
node -p "process.platform + ' ' + process.arch"
npm --version
npm ci
node -p "require('electron')"
npm run build
npm run demo
```

Expect `v24.x.x` and `win32 x64`. The lockfile installs React, OpenCC, Electron, esbuild and TypeScript locally. The Electron check fetches the Electron runtime if needed and prints its executable path. The build recreates `dist/`. Choose **Play**, select **AI only**, set **Turns** to **4** and press **Start**. Check that you hear the sample speech, see a transcript and can replay the game. Close the demo before starting a real session.

For normal use, run `npm start` from the repository root. Rebuild after source edits. After pulling updates, run `npm ci` again if dependencies changed.

## Configure real speech

### Bailian cloud

1. In [Alibaba Cloud Model Studio](https://bailian.console.aliyun.com/), check model access, billing and the region of your workspace. Create a standard API key. Subscription keys beginning with `sk-sp-` are unsupported.
2. Run `npm start` or open the packaged executable. Open **AI setup**, select **Bailian API** and enter the key. Expand **Models, voices and endpoints** to review the region and model IDs. For a shared regional endpoint, leave the workspace ID blank. For a workspace-specific endpoint, enter the ID only. Match the region to your key.
3. Keep the default models and voices if available in your region. Select Mandarin alone, click **Save configuration** and run a short all-AI game. A completed speech and transcription pair verifies both endpoints. Then enable other dialects or try a human turn.

| Setting | Default | Purpose |
| --- | --- | --- |
| `BAILIAN_REGION` | `cn-beijing` | The client also recognizes `ap-southeast-1`, `cn-hongkong` and `us-east-1`. Model availability varies. |
| `BAILIAN_WORKSPACE_ID` | empty | Optional workspace subdomain |
| `BAILIAN_TTS_MODEL` | `qwen-audio-3.1-tts-flash` | Required by the client for the extended dialect set |
| `BAILIAN_ASR_MODEL` | `qwen-audio-3.1-asr-flash` | Recognition model |
| `BAILIAN_VOICE_ZH`, `BAILIAN_VOICE_YUE`, `BAILIAN_VOICE_CHUAN` | `longanhuan_v3.1` | Voice IDs for Mandarin, Cantonese and Sichuan–Chongqing speech |

### Configuration files and secrets

The UI saves a supplied key in **plain text** under `DASHSCOPE_API_KEY`. Keep the file private. Never include it in a commit, screenshot or distributed folder. To configure by hand, create a file once and edit it locally.

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

- Source launch reads the repository's `.env`. Direct executable launch reads `.env` beside the executable. The generated root `Play.cmd` points the packaged app at the repository's `.env`.
- To choose a separate writable location, set `$env:LIT_ENV_FILE` to an absolute file path before launching the app. Create its parent directory first.
- File values override process variables, including blank values. Saved model, voice and region choices override `BAILIAN_*` defaults. Change these in the UI if editing the file appears to have no effect. Restart after manual edits.

### Local models

Follow [the installation and inference checks](backend/README.md) first. Keep both services running, open **AI setup** and select **Local models**, check both connections, select at least one dialect and save. The default endpoints are `http://127.0.0.1:8011` for TTS and `http://127.0.0.1:8012` for ASR. The client accepts loopback HTTP URLs only. The local inference timeout defaults to 510,000 ms.

## Playing and reviewing a relay

- Choose 4, 6 or 8 turns. In all-AI play the game supplies the prompt. Mixed play gives you one turn. A custom prompt of 1–120 characters puts you in the first reading seat.
- Enable microphone access in Windows privacy settings for human reading turns. Use headphones to keep playback out of your recording.
- Open history from game setup to review recordings, transcripts, character error rates and reactions. The app stores WAVs and game records in `%APPDATA%\lost-in-transcription\games\`. Saved games can be replayed without a running model. Preferences live in the adjacent `settings.json`.

## Package and test

Run these commands from the repository root. Close any running packaged copy before rebuilding.

```powershell
npm run typecheck
npm test
node docs/evaluation/analyze.mjs
npm run package
npm run test:desktop
```

The first two commands check types and run Node tests. The [offline analysis](docs/evaluation/README.md) checks the archived benchmark. Packaging rebuilds the app and produces `release/LostInTranscription/`. The desktop check launches that executable in demo mode with temporary data, simulated media and debugging port `19347`. It requires a Windows desktop session. If Windows cannot capture a hidden window, use `npm run test:desktop -- --no-screenshots` to keep layout and gameplay checks without PNG capture. Python service tests are [separate](backend/README.md).

Distribute the complete output directory from a clean build. Inspect it for leftover `.env` files before sharing. The package includes the Electron runtime and sample audio. Python services and model files are separate.

## Troubleshooting

| Symptom | Next step |
| --- | --- |
| PowerShell blocks `npm.ps1` | Use `npm.cmd` in place of `npm` in each command. |
| Missing Electron executable or missing `dist/main.cjs` | Confirm Node 24 x64, network access and npm install scripts. Run `npm ci`, `node -p "require('electron')"` and `npm run build`. |
| Demo always produces the same words | Close the demo and use `npm start` or the regular executable. |
| Cloud 401 or 403 | Check the key, region, workspace and model permissions. `AllocationQuota.FreeTierOnly` means the free quota ran out under free-only mode. Choose demo or local models to avoid charges. Only enable paid usage if intended. See [Bailian error codes](https://help.aliyun.com/zh/model-studio/error-code). |
| No microphone input | Check the default input device and Windows desktop-app microphone permission. Try all-AI mode to isolate recording problems. |
| Local service unavailable | Check both `/health` endpoints and the [backend diagnostic steps](backend/README.md). |

## Source map

| Location | Responsibility |
| --- | --- |
| `src/main.ts`, `src/preload.ts`, `src/bridge.ts` | Electron window, configuration and desktop bridge |
| `src/app.tsx`, `src/controls.tsx`, `src/media.tsx` | Game screens, microphone and playback |
| `src/prompts.ts`, `src/dialects.ts` | Chinese speech corpus and English dialect labels |
| `src/host.ts`, `src/lineup.ts`, `src/metrics.ts` | Turn order, session state, history and scores |
| `src/bailian.ts`, `src/local.ts`, `src/offline.ts`, `src/service-error.ts` | Cloud, local and simulated speech and service diagnostics |
| `backend/relay_http/` | Linux model services and Python contract tests |
| `assets/audio/`, `docs/evaluation/` | Demo recordings and reproducible experiments |
| `scripts/`, `tests/` | Build and packaging tools, desktop checks and Node regression tests |
