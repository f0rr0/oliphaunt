#!/usr/bin/env bash
set -euo pipefail
root="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
cd "$root"
. src/native/runtime/tools/runtime-preflight.sh
case "$(uname -s):$(uname -m)" in
  Linux:x86_64 | Linux:amd64)
    target=linux-x64-gnu
    library=lib/liboliphaunt.so
    ;;
  Linux:aarch64 | Linux:arm64)
    target=linux-arm64-gnu
    library=lib/liboliphaunt.so
    ;;
  Darwin:arm64 | Darwin:aarch64)
    target=macos-arm64
    library=lib/liboliphaunt.dylib
    ;;
  MINGW*:x86_64 | MSYS*:x86_64)
    target=windows-x64-msvc
    library=bin/oliphaunt.dll
    ;;
  *)
    echo 'Unsupported native artifact test host' >&2
    exit 2
    ;;
esac
if [ -n "${OLIPHAUNT_CI_TARGET:-}" ] && [ "$OLIPHAUNT_CI_TARGET" != "$target" ]; then
  echo "Cannot execute $OLIPHAUNT_CI_TARGET artifacts on $target" >&2
  exit 2
fi
version="$(bun tools/release/product-version.mts version liboliphaunt-native)"
asset_dir="${OLIPHAUNT_LIBOLIPHAUNT_RELEASE_ASSETS:-$root/target/liboliphaunt/desktop-release-assets/$target}"
work_root="${OLIPHAUNT_WORK_ROOT:-}"
case "$target" in
  linux-*) work_root="${OLIPHAUNT_LINUX_WORK_ROOT:-$work_root}" ;;
  windows-*)
    work_root="${OLIPHAUNT_WINDOWS_WORK_ROOT:-$work_root}"
    asset_dir="$(cygpath -u "$asset_dir")"
    ;;
esac
test_root="$root/target/liboliphaunt/artifact-test-$target"
stage="$test_root/package"
rm -rf "$test_root"
oliphaunt_runtime_extract_desktop_asset "$target" "$asset_dir/liboliphaunt-$version-$target" "$stage"
case "$target" in
  linux-*) bash tools/packaging/check-linux-consumer-baseline.sh --target "$target" --root "$stage" ;;
esac
env OLIPHAUNT_WORK_ROOT="$work_root" LIBOLIPHAUNT_PATH="$stage/$library" OLIPHAUNT_INSTALL_DIR="$stage/runtime" \
  OLIPHAUNT_SMOKE_BIN_DIR="$test_root/bin" OLIPHAUNT_SMOKE_ROOT="$test_root/databases" \
  bash src/native/runtime/tools/run-host-c-smoke.sh
# One-time PR reproduction with the Windows runtime from this build.
if [ "$target" = windows-x64-msvc ]; then
  bun install --frozen-lockfile --filter @oliphaunt/ts-query --filter @oliphaunt/ts
  (cd src/query/ts && bun run build)
  (cd src/native/sdks/ts && bun run build)
  bash src/native/node-addon/tools/build-native.sh
  export OLIPHAUNT_NODE_ADDON="$(cygpath -aw target/oliphaunt-node-direct/native/oliphaunt_node.node)"
  cat > "$test_root/probe.mjs" <<'JS'
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
const { Oliphaunt } = await import(pathToFileURL(resolve('src/native/sdks/ts/lib/index.js')));
const [script, stage, root, phase] = process.argv.slice(1);
if (!phase) {
  const app = join(root, 'Andréa', 'app');
  const sample = join(root, 'source');
  mkdirSync(sample, {recursive: true});
  writeFileSync(join(sample, 'probe'), 'probe');
  try {
    cpSync(sample, join(root, 'copy-Andréa'), {recursive: true});
    console.log('Node cpSync probe', readdirSync(root), existsSync(join(root, 'copy-Andréa', 'probe')));
  } catch (error) { console.log('Node cpSync probe', error.code); }
  await cp(stage, app, { recursive: true });
  assert.ok(existsSync(join(app, 'runtime', 'bin', 'initdb.exe')), 'missing relocated initdb');
  const long = join(root, 'x'.repeat(170 - root.length - 1));
  assert.equal(long.length, 170);
  for (const [runtime, parent] of [[stage, join(root, 'Café')], [stage, join(root, 'Liège')], [stage, join(root, '日本')], [stage, long], [app, join(root, 'ascii')], [app, join(root, '日本-app')]]) {
    mkdirSync(parent, { recursive: true });
    const database = join(parent, 'database');
    for (const step of ['create','reopen']) execFileSync(process.execPath, [script, runtime, database, step], { stdio: 'inherit' });
    assert.ok(existsSync(join(database, 'pgdata', 'PG_VERSION')));
    assert.ok(!readdirSync(parent).some(name => name.startsWith('.pg-')));
    console.log('Node verified open, checkpoint, reopen', database, runtime);
  }
} else {
  const database = await Oliphaunt.open({ topology: 'direct', libraryPath: join(stage, 'bin', 'oliphaunt.dll'), runtimeDirectory: join(stage, 'runtime'), storage: { kind: 'directory', path: root } });
  try {
    if (phase === 'create') {
      await database.exec('CREATE TABLE probe (v int); INSERT INTO probe VALUES (42); CHECKPOINT');
    }
    assert.deepEqual((await database.query('SELECT v FROM probe')).rows, [{v: 42}]);
  } finally {
    await database.close();
  }
}
JS
  node "$test_root/probe.mjs" "$(cygpath -aw "$stage")" "$(cygpath -aw "$test_root/repro")"
fi
