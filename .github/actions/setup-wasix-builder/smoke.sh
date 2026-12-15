#!/usr/bin/env bash
set -euo pipefail
source src/wasix/postmaster/lib/common.sh
# Inspect the action output without rebuilding or pulling a replacement image.
image="$(fresh_wasix_builder_image_id)"
docker run --rm --network=none "$image" bash -ec '
  cd /tmp
  echo "int main(void) { return 0; }" > probe.c
  wasixcc probe.c -o probe.wasm >&2
  cat probe.wasm
' | bun -e 'new WebAssembly.Module(await Bun.stdin.arrayBuffer())'
