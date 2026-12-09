#!/bin/sh
# Choony Local installer (macOS, Apple silicon, 64 GB recommended). Safe to re-run.
# It does NOT start anything at login and does NOT send anything anywhere except the downloads below.
set -e
cd "$(dirname "$0")"
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
MEM=$(( $(sysctl -n hw.memsize) / 1073741824 ))
say "1/5 Checking this Mac ($MEM GB memory)"
[ "$(uname -m)" = "arm64" ] || { echo "Apple silicon is required."; exit 1; }
[ "$MEM" -ge 48 ] || echo "Warning: Qwen4 8-bit needs about 47 GB. Set CHOONY_QUANT=Q4_K_M for a smaller (~22 GB) file."
command -v node >/dev/null || { echo "Install Node 22+ first (https://nodejs.org)."; exit 1; }
command -v docker >/dev/null || { echo "Install OrbStack (https://orbstack.dev, Apple silicon build) and start it."; exit 1; }
docker info >/dev/null 2>&1 || { echo "Start OrbStack, then re-run."; exit 1; }

say "2/5 Engine packages (Alchemy beta.88, Effect 4.2, TypeScript 7)"
(cd engine/template && npm ci --legacy-peer-deps --no-audit --no-fund)
(cd engine/runner && npm ci --no-audit --no-fund)

say "3/5 Sandbox image (AI-written code only ever runs in here: no network, no keys, user nobody)"
docker build -q -f engine/Dockerfile -t choony-local-engine:dev .

say "4/5 Model: Qwen4-35B-A3B (Apache 2.0)"
MODELS=${CHOONY_MODELS:-$HOME/.choony/models}; QUANT=${CHOONY_QUANT:-Q8_0}
if curl -sf -m 3 http://127.0.0.1:8114/health >/dev/null; then echo "A model server is already answering on :8114, using it.";
else
  mkdir -p "$MODELS"
  command -v llama-server >/dev/null || { echo "Install llama.cpp (build b13034 or newer): https://github.com/ggml-org/llama.cpp/releases, put llama-server on PATH, re-run."; exit 1; }
  echo "Downloading ggml-org/Qwen4-35B-A3B-GGUF ($QUANT) into $MODELS (tens of GB; resumable)."
  command -v hf >/dev/null || pip3 install -q -U "huggingface_hub[cli]"
  hf download ggml-org/Qwen4-35B-A3B-GGUF --include "*${QUANT}*" --local-dir "$MODELS"
  echo "Start it with: ./bin/choony-model   (port 8114, this machine only)"
fi

say "5/5 Health check"
./bin/choony doctor || true
echo "\nDone. Start the studio:  ./bin/choony studio   then open http://127.0.0.1:7788"
