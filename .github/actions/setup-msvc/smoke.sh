#!/usr/bin/env bash
# Exercise the environment as seen by the next Git Bash step, including the
# SDK headers, import libraries and Cargo's choice of linker.
set -euo pipefail
: "${CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER:?setup-msvc must export the linker}"
bash src/native/runtime/bin/build-postgres18-windows.sh --check-msvc
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
cd "$scratch"
mkdir src
cat > Cargo.toml <<'TOML'
[package]
name = "msvc-probe"
version = "0.0.0"
edition = "2021"
TOML
echo 'fn main() { assert!(cfg!(all(windows, target_env = "msvc"))); }' >src/main.rs
cargo run --offline --target x86_64-pc-windows-msvc
