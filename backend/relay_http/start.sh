#!/usr/bin/env bash
# Run from the active Conda environment.
set -euo pipefail
kind="${1:?Usage: bash start.sh tts|asr}"
# Each endpoint needs a different Python environment.
case "$kind" in
  tts) port=8011; expected=relay-m5 ;;
  asr) port=8012; expected=relay-asr ;;
  *) echo 'Expected tts or asr' >&2; exit 2 ;;
esac
# Fail before importing incompatible packages.
if [[ "${CONDA_DEFAULT_ENV:-}" != "$expected" ]]; then
  echo "Activate $expected first" >&2
  exit 2
fi
: "${RELAY_ROOT:?Set RELAY_ROOT to your model workspace}"
export RELAY_ROOT
export RELAY_KIND="$kind"
export CUDA_VISIBLE_DEVICES="${CUDA_VISIBLE_DEVICES:-0}"
# Disable downloads during inference.
export HF_HUB_OFFLINE=1
export TRANSFORMERS_OFFLINE=1
export RELAY_JOB_TIMEOUT="${RELAY_JOB_TIMEOUT:-480}"
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
# Bind one worker to loopback only.
exec python -m uvicorn server:create_app --factory --host 127.0.0.1 --port "$port" --workers 1
