#!/bin/sh
# Choony installer for macOS and Linux. Safe to re-run. A model on this machine needs about 48 GB of
# memory (Apple silicon, or a Linux box with a GPU); a hosted model needs neither.
# It does NOT start anything at login and does NOT send anything anywhere except the downloads below.
set -e
cd "$(dirname "$0")"
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
OS=$(uname -s)
if [ "$OS" = "Darwin" ]; then MEM=$(( $(sysctl -n hw.memsize) / 1073741824 )); else MEM=$(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1048576 )); fi
say "1/5 Checking this machine ($OS, $MEM GB memory)"
[ "$MEM" -ge 48 ] || echo "Note: Qwen4 8-bit on this machine needs about 47 GB. Use CHOONY_QUANT=Q4_K_M (~22 GB) or a hosted model (Settings → Model)."
command -v node >/dev/null || { echo "Install Node 22+ first (https://nodejs.org)."; exit 1; }
if [ "$OS" = "Darwin" ]; then DOCKER_HINT="Install OrbStack (https://orbstack.dev) or Docker Desktop and start it."; else DOCKER_HINT="Install Docker Engine (https://docs.docker.com/engine/install/) and add your user to the docker group."; fi
command -v docker >/dev/null || { echo "$DOCKER_HINT"; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker is installed but not answering. $DOCKER_HINT Then re-run."; exit 1; }

say "2/5 Engine packages (Alchemy beta.88, Effect 4.2, TypeScript 7)"
(cd engine/template && npm ci --legacy-peer-deps --no-audit --no-fund)
(cd engine/runner && npm ci --no-audit --no-fund)
node engine/template/server/pack.mjs   # the app page, packed into server/assets.ts (generated, not in git)

say "3/5 Sandbox image (AI-written code only ever runs in here: no network, no keys, user nobody)"
docker build -q -f engine/Dockerfile -t choony-local-engine:dev .

say "4/5 Model (optional here: you can pick any model, local or hosted, in the studio's Settings)"
MODELS=${CHOONY_MODELS:-$HOME/.choony/models}; QUANT=${CHOONY_QUANT:-Q8_0}
if [ "${CHOONY_LOCAL_MODEL:-ask}" = "ask" ] && [ -t 0 ]; then printf "Download Qwen4-35B-A3B (Apache 2.0, ~40 GB) to run a model on this machine? [y/N] "; read -r a; [ "$a" = "y" ] || CHOONY_LOCAL_MODEL=no; fi
if [ "${CHOONY_LOCAL_MODEL:-ask}" = "no" ]; then echo "Skipped. Choose a model in Settings when the studio opens.";
elif curl -sf -m 3 http://127.0.0.1:8114/health >/dev/null; then echo "A model server is already answering on :8114, using it.";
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
echo "\nDone. Start the studio:  ./bin/choony studio   then open http://127.0.0.1:7788 (the setup wizard opens first)"
