#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Nested bun commands in the docs scripts resolve through PATH.
bun_bin="$(bash ../../tools/dev/bun.sh -p 'process.execPath')"
export PATH="${bun_bin%/*}:$PATH"
exec bun run build
