#!/bin/sh
# The studio test app as a phone and Mac app: export it with engine/exact/translate.mjs and run
# studio-native.test.contract (plus the generated app.test.contract) on the iOS Simulator and macOS
# against a fresh, seeded preview on 8933. Needs Exact ($EXACT, default ~/PROJECTS/tools/exact), Bun,
# Xcode with an iOS Simulator, and `npm ci` done in engine/template. Everything it makes goes in a
# temporary folder that is removed at the end (a failing test prints the end of its log first).
#   sh engine/tests/native.sh            iOS and macOS
#   sh engine/tests/native.sh ios        one of them
set -eu
R=$(cd "$(dirname "$0")/../.." && pwd)
export EXACT="${EXACT:-$HOME/PROJECTS/tools/exact}" EXACT_FEEDBACK=0 EXACT_SIM="${EXACT_SIM:-iPhone 18 Pro}"
HOSTS="${*:-ios macos}"
T=$(mktemp -d); A="$T/app"; O="$T/out"; PORT=8933
stop() { [ -f "$T/pid" ] && kill "$(cat "$T/pid")" 2>/dev/null || true; }
trap 'stop; rm -rf "$T"' EXIT

mkdir -p "$A/server" "$A/data"
cp -R "$R/engine/tests/studio-app/." "$A/"
cp "$R"/engine/template/server/* "$A/server/" 2>/dev/null || true
cp "$R/engine/preview/preview.ts" "$A/server/"
ln -s "$R/engine/template/node_modules" "$A/node_modules"
node -e 'const fs=require("fs");const ui=JSON.parse(fs.readFileSync(process.argv[1]+"/ui/app.json"));fs.writeFileSync(process.argv[1]+"/server/rules.json",JSON.stringify({title:"Kiln Club",brief:"",rules:[],ui,assets:{},proof:[]}))' "$A"
(cd "$A" && node server/pack.mjs > /dev/null)
node "$R/engine/exact/translate.mjs" --app "$A" --api "http://127.0.0.1:$PORT" --out "$O" --exact "$EXACT" > /dev/null
cp "$R/engine/tests/studio-native.test.contract" "$O/behaviour.test.contract"
(cd "$O" && bun exact.mjs --help > /dev/null 2>&1; bun install > /dev/null 2>&1)
case "$HOSTS" in *ios*) xcrun simctl boot "$EXACT_SIM" 2>/dev/null || true ;; esac

fail=0
for host in $HOSTS; do
  stop; rm -rf "$A/data"; mkdir -p "$A/data"
  (cd "$A" && PORT=$PORT PREVIEW_DATA="$A/data" PREVIEW_OWNER=owner@kiln.test exec node server/preview.ts > "$T/preview.log" 2>&1 < /dev/null) & echo $! > "$T/pid"
  for i in $(seq 1 40); do curl -s -o /dev/null "http://127.0.0.1:$PORT/manifest.json" && break; sleep 1; done
  node "$R/engine/tests/studio-native-seed.mjs" "http://127.0.0.1:$PORT" > /dev/null
  for f in behaviour.test.contract app.test.contract; do
    start=$(date +%s)
    if [ "$host" = macos ]; then (cd "$O" && bun exact.mjs agent macos --chrome platform --test $f < /dev/null > "$T/$host-$f.log" 2>&1) || ok=1
    else (cd "$O" && bun exact.mjs test ios $f < /dev/null > "$T/$host-$f.log" 2>&1) || ok=1; fi
    echo "$host $f $(( $(date +%s) - start ))s: $(grep -E 'passed|failed' "$T/$host-$f.log" | tail -1)"
    [ "${ok:-0}" = 0 ] || { tail -25 "$T/$host-$f.log"; fail=1; ok=0; }
  done
done
exit $fail
