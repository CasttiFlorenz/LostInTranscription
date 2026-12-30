# Local speech services

Use this guide only for real local inference. For the Windows client, cloud mode or offline demo, follow the [desktop README](../README.md).

The Windows app talks to two Linux processes over loopback. M5-TTS CustomVoice synthesizes speech on port `8011`. Qwen3-ASR 0.6B transcribes it on port `8012`. Both load a model in a fresh worker for each request, then release it. A shared lock allows one GPU job at a time.

## 1. Check the host

Use Linux x86-64 under WSL 2 on the Windows machine. The following examples assume Ubuntu, Bash, Git, Conda initialized for Bash and an NVIDIA GPU visible to WSL. Both workers require BF16, CUDA-enabled PyTorch and FlashAttention 2. There is no CPU inference path. Install a compatible Windows NVIDIA driver and, for source builds of FlashAttention, a Linux CUDA toolkit matching your PyTorch build. Check the [M5-TTS](https://github.com/ASLP-lab/M5-TTS) and [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR) installation notes and licenses before downloading.

Run these commands in Bash **from the repository root**. A Windows checkout at `C:\projects\LostInTranscription` is typically available under `/mnt/c/projects/LostInTranscription` in WSL. Keep the model workspace in the Linux filesystem.

```bash
sudo apt-get update
sudo apt-get install -y git ffmpeg libsndfile1 build-essential
nvidia-smi
conda --version
export REPO="$PWD"
export RELAY_ROOT="$HOME/model-workspace"
mkdir -p "$RELAY_ROOT"/{models,third_party,records/versions}
```

Stop if the GPU is missing. The optional CPU-only contract tests below can still run. Downloads require access to GitHub, Hugging Face and Python package indexes. Neither model weights nor fully locked CUDA environments ship with this project.

## 2. Fetch the pinned source and weights

For a fresh workspace, use [the manifest](model-manifest.example.json) to check out the M5 source and download three exact model snapshots. The following helper uses a separate environment so the download tools do not change either worker. If using an existing workspace, compare its contents and revisions before replacing anything.

```bash
conda create -y -n relay-download python=3.11
conda activate relay-download
python -m pip install huggingface_hub
python - <<'PY'
import json, os, subprocess
from pathlib import Path
from huggingface_hub import snapshot_download

root = Path(os.environ["RELAY_ROOT"])
source = Path(os.environ["REPO"]) / "backend/model-manifest.example.json"
manifest = json.loads(source.read_text(encoding="utf-8"))
m5 = manifest["m5_source"]
repo = root / "third_party/M5-TTS"
if not repo.exists():
    subprocess.run(["git", "clone", m5["repo_url"], str(repo)], check=True)
subprocess.run(["git", "-C", str(repo), "checkout", "--detach", m5["revision"]], check=True)
for name in ("m5_custom", "m5_codec", "qwen_asr"):
    spec = manifest[name]
    snapshot_download(repo_id=spec["repo_id"], revision=spec["revision"],
                      local_dir=str(root / "models" / name))
(root / "records/versions/model-manifest.json").write_bytes(source.read_bytes())
PY
```

The expected paths below are relative to `$RELAY_ROOT`. Keep the full snapshots, including weight shards. The listed files are just the readiness checks.

```text
models/m5_custom/config.json
models/m5_custom/conditioning.json
models/m5_codec/config.json
models/qwen_asr/config.json
third_party/M5-TTS/inference.py
records/versions/model-manifest.json
```

## 3. Create the two worker environments

The launcher checks the active Conda environment by name. Keep these names even if you choose different installation paths. Install FlashAttention **after** PyTorch. Use a compatible wheel or ensure `nvcc --version` matches the CUDA toolchain before compiling. The versions below follow upstream setup guidance. Your driver, toolkit and installed packages must be compatible.

```bash
conda create -y -n relay-m5 python=3.10
conda activate relay-m5
python -m pip install -r "$RELAY_ROOT/third_party/M5-TTS/requirements.txt"
python -m pip install --no-build-isolation flash-attn==2.7.3
python -m pip install -r "$REPO/backend/relay_http/requirements-http.txt"
python -m pip check

conda create -y -n relay-asr python=3.12
conda activate relay-asr
python -m pip install qwen-asr numpy soundfile packaging ninja wheel setuptools
python -m pip install --no-build-isolation 'flash-attn>=2,<3'
python -m pip install -r "$REPO/backend/relay_http/requirements-http.txt"
python -m pip check
```

Run both checks before starting the servers. A failed import or assertion means the worker cannot run even if the HTTP server starts. If ASR installed CPU-only PyTorch, install the [CUDA-enabled build](https://pytorch.org/get-started/locally/) for your system and reinstall matching FlashAttention.

```bash
for env in relay-m5 relay-asr; do
  conda run -n "$env" python -c 'import torch, flash_attn, fastapi, uvicorn
print(torch.__version__, torch.version.cuda, flash_attn.__version__)
assert torch.cuda.is_available() and torch.cuda.is_bf16_supported()'
done
conda run -n relay-asr python -c 'from qwen_asr import Qwen3ASRModel'
```

## 4. Run the servers

Open two WSL terminals at the repository root. Use the **same absolute workspace** for both services. The launcher disables model downloads during inference. Keep the terminals open and use Ctrl+C to stop them.

**Terminal 1**

```bash
conda activate relay-m5
export RELAY_ROOT="$HOME/model-workspace"
bash backend/relay_http/start.sh tts
```

**Terminal 2**

```bash
conda activate relay-asr
export RELAY_ROOT="$HOME/model-workspace"
bash backend/relay_http/start.sh asr
```

Manual startup works with custom installation paths. The optional automatic launcher in [services.ts](../src/services.ts) targets the original development layout with default ports, WSL distribution `Ubuntu-24.04`, user `relay`, workspace `/home/relay/lit`, Micromamba at `/opt/mamba/bin/micromamba` and root prefix `/opt/relay`. It also checks for a sibling `model-workspace/start.sh`. A fresh manual setup does not require that file.

## 5. Verify the entire path

First, in **Windows PowerShell**, verify that Windows can reach both Linux ports.

```powershell
Invoke-RestMethod http://127.0.0.1:8011/health
Invoke-RestMethod http://127.0.0.1:8012/health
```

Expect services `tts` and `asr`, each with `configured=true`. Check the `missing` list if false. The normal idle response is `model_loaded=false`. Health checks inspect files without loading models.

Next, in a third **WSL terminal**, exercise both models with one short Chinese prompt. Allow time for the two model loads.

```bash
conda activate relay-asr
python - <<'PY'
import httpx
with httpx.Client(timeout=510, trust_env=False) as client:
    tts = "http://127.0.0.1:8011"
    job = client.post(tts + "/tts", json={
        "request_id": "check-tts", "dialect": "zh", "text": "红鲤鱼与绿鲤鱼与驴"
    }).raise_for_status().json()
    wav = client.get(tts + job["audio_url"]).raise_for_status().content
    result = client.post("http://127.0.0.1:8012/asr",
                         params={"request_id": "check-asr", "dialect": "zh"},
                         content=wav).raise_for_status().json()
    assert job["audio_sha256"] == result["input_audio_sha256"]
    print(result["text_raw"])
PY
```

A transcript and matching audio hashes confirm that the same WAV reached the recognizer. Recognition can differ from the prompt. In the Windows app, choose local models and save a dialect selection.

## API and operation

| Request | Input | Output |
| --- | --- | --- |
| `POST :8011/tts` | JSON with `request_id`, `dialect`, `text` (1–120 characters) | `job_id`, `audio_url`, `audio_sha256` |
| `GET :8011/audio/{job_id}/output` | Job ID from synthesis | WAV bytes |
| `POST :8012/asr` | Raw audio (0.2–40 s, up to 8 MiB), query parameters `request_id`, `dialect`, optional `language_mode` | `text_raw`, `input_audio_sha256`, model details |

Use `zh` for Mandarin, `yue` for Cantonese or `chuan` for Sichuan–Chongqing speech. Recognition defaults to `auto`. In `known` mode the preceding speaker's selected dialect sets the language hint. Mandarin and Sichuan–Chongqing both map to Chinese, and Cantonese maps to Cantonese. A human speaker may deviate from this setting. Update the full backend directory and restart ASR if `language_modes` is missing from health. Rebuilding Electron alone leaves separate Linux copies unchanged.

- **Connection refused**. Check each terminal for import errors or port conflicts. If Linux can reach the ports but Windows cannot, check WSL localhost forwarding. Keep the servers bound to loopback.
- **GPU_BUSY / 429**. Wait for the previous job. Closing a game can leave inference running. Keep `gpu.lock` intact. Optional `RELAY_GPU_WAIT` controls lock waiting in seconds (default 0, capped at 120).
- **Timeout or failed worker**. Inspect `$RELAY_ROOT/records/http/{tts,asr}/<job_id>/worker.log` and `record.json`. The manual worker timeout `RELAY_JOB_TIMEOUT` defaults to 480 seconds. Allow for lock waiting and transfer time in the Windows `LOCAL_TIMEOUT_MS` setting. Job folders retain text and audio. Treat them as private.
- **Missing models**. Confirm that both terminals point to the same root and snapshots include full weight files. A manifest describes the files but cannot replace them.

## CPU-only HTTP tests

From the repository root on Linux or WSL, use a separate environment to check the HTTP contract and scheduling without downloading models.

```bash
conda create -y -n relay-tests python=3.11
conda activate relay-tests
python -m pip install -r backend/relay_http/requirements-http.txt
python -m unittest discover -s backend/relay_http/tests -v
```
