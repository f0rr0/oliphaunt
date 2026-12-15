#!/usr/bin/env bash
# Git Bash need not ship unzip. Use the same verified Windows tar extraction
# as the Node bootstrap, without the installer's cargo-binstall fallback.
set -euo pipefail
source tools/dev/acquisition.sh
source tools/dev/curl-platform-flags.sh
version=15.1.0
asset="ripgrep-$version-x86_64-pc-windows-msvc"
archive_sha=124510b94b6baa3380d051fdf4650eaa80a302c876d611e9dba0b2e18d87493a
binary_sha=decdd4992f3f1b9a5ef9898f1b40ab16886d579d6516b4efd3d5eaa19364e408
dir="$(mktemp -d "$(cygpath -u "$RUNNER_TEMP")/ripgrep.XXXXXXXX")"
oliphaunt_acquisition_start ripgrep 120
oliphaunt_acquisition_curl 120 3 3 curl --fail --silent --show-error --location \
  --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-filesize 1810687 \
  "$(oliphaunt_curl_platform_tls_flag)" --output "$dir/rg.zip" \
  "https://github.com/BurntSushi/ripgrep/releases/download/$version/$asset.zip"
echo "$archive_sha  $dir/rg.zip" | sha256sum --check -
bash tools/dev/extract-pinned-binary.sh zip "$dir/rg.zip" "$asset/rg.exe" "$dir/rg.exe" "$binary_sha" 4266496
"$dir/rg.exe" --version
cygpath -w "$dir" >> "$GITHUB_PATH"
