#!/usr/bin/env bash
# Owned localhost and synthetic PostgreSQL only. No target/URL argument.
set -euo pipefail
umask 077
if [[ $# != 2 ]] || [[ "$1" != smoke && "$1" != smoke-32 && "$1" != steady-32 && "$1" != steady-local && "$1" != soak-local ]]; then
  printf 'Usage: %s smoke|smoke-32|steady-32|steady-local|soak-local EXISTING_EVIDENCE_PARENT\n' "$0" >&2
  exit 64
fi
mode=$1
parent=$(cd -- "$2" && pwd -P)
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
cd -- "$root"
node -e 'if(Number(process.versions.node.split(".")[0])<24)process.exit(1)'
for tool in openssl python3 mktemp; do command -v "$tool" >/dev/null; done
test -r accounts/postgres-lab/node_modules/embedded-postgres/dist/index.js
label=${mode%-local}
out=$(mktemp -d "$parent/snake-$mode.XXXXXXXX")
mkdir -m 700 -- "$out/$label-timing"
printf '%s\n' "$out"
stamp() { date -u '+%Y-%m-%dT%H:%M:%SZ'; }
note() { printf '%s %s\n' "$(stamp)" "$1" >> "$out/wrapper-status.log"; }
note start
python3 checks/native-pg-load-smoke/duration-preflight.py > "$out/host-inventory.json"
rc=0
env -u SNAKE_NATIVE_LOAD_128 -u SNAKE_NATIVE_LOAD_128_RESUME_WAVES \
  -u SNAKE_NATIVE_LOAD_128_PUBLIC_WAVES -u SNAKE_NATIVE_LOAD_PUBLIC_WAVES \
  -u SNAKE_NATIVE_LOAD_TRAFFIC \
  SNAKE_NATIVE_LOAD_DURATION="$mode" SNAKE_NATIVE_LOAD_TIMING=1 \
  SNAKE_NATIVE_TIMING_DIR="$out/$label-timing" \
  node --test checks/native-pg-load-smoke/load.test.mjs > "$out/$label.log" 2>&1 || rc=$?
note "driver-exit=$rc"
if ((rc != 0)); then exit "$rc"; fi
python3 checks/native-pg-load-smoke/summary-duration.py "$out" "$mode" > "$out/summary.partial.json" || {
  note summary-rejected
  exit 1
}
mv -- "$out/summary.partial.json" "$out/summary.json"
note verified
