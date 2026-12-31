import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { archiveTreeDigest, sha256File } from '../../src/third-party/tools/source-fetch-core.mts';
import { ENGINE_SOURCE_CRATES } from '../../src/wasix/runtime/engine/contract.mts';
import { AOT_TARGET_TRIPLES } from '../../src/wasix/runtime/tools/wasix-cargo-artifact-contract.mts';

const mode = process.argv[2];
if (mode === 'engine') {
  // Exercise the real directory merge. It rejects a checkout containing links.
  const destination = process.argv[3];
  const stage = path.dirname(destination);
  assert.equal(path.dirname(stage), process.env.TMPDIR);
  const directory = path.join(stage, 'fixture');
  const engine = path.join(directory, 'target/oliphaunt-wasix/engine/windows-x64-msvc');
  const crates = path.join(directory, 'src/wasix/runtime/engine/crates');
  mkdirSync(engine, { recursive: true });
  mkdirSync(path.join(crates, 'wasmer/prebuilt'), { recursive: true });
  const dll = path.join(engine, 'oliphaunt_wee8.dll');
  const bindings = path.join(crates, 'wasmer/prebuilt/embedded_bindings.rs');
  writeFileSync(dll, 'fixture');
  writeFileSync(bindings, '// fixture');
  const engineSources = {};
  for (const name of ENGINE_SOURCE_CRATES) {
    const source = path.join(crates, name, 'upstream');
    mkdirSync(source, { recursive: true });
    writeFileSync(path.join(source, 'README.md'), name);
    engineSources[name] = archiveTreeDigest(source);
  }
  writeFileSync(
    path.join(engine, 'source.json'),
    JSON.stringify({
      sourceSha: process.env.STALE_ENGINE
        ? process.env.RELEASE_HEAD_SHA
        : process.env.RELEASE_ARTIFACT_SHA,
      source: Bun.TOML.parse(readFileSync('src/wasix/runtime/engine/source.toml', 'utf8')),
      dllSha256: sha256File(dll),
      bindingsSha256: sha256File(bindings),
      engineSources,
    }),
  );
  const artifact = 'liboliphaunt-wasix-windows-engine';
  writeFileSync(
    path.join(stage, 'plan.json'),
    JSON.stringify({ destination, downloads: [{ artifact, directory }] }),
  );
  const result = Bun.spawnSync([
    'bun',
    '.github/scripts/download-build-artifacts.mts',
    'merge',
    stage,
  ]);
  assert.equal(result.exitCode, 0, result.stderr.toString());
} else if (mode === 'targets') {
  for (const id of Object.keys(AOT_TARGET_TRIPLES)) console.log(id);
} else {
  const commands = readFileSync(process.argv[3], 'utf8');
  const count = 1 + Object.keys(AOT_TARGET_TRIPLES).length;
  if (mode === 'failed') {
    assert.doesNotMatch(commands, /unpack|import-download/);
  } else if (mode === 'public') {
    assert.equal(commands.split('\nunpack\n').length - 1, count);
    assert.match(commands, /import-download/);
    assert.doesNotMatch(commands, /--windows-engine-crates/u);
  } else {
    const sha = 'b'.repeat(40);
    assert.equal(commands.split(`CI\n${sha}\n`).length - 1, count + 1);
    assert.ok(!commands.includes('a'.repeat(40)));
    const run = mode === 'selected' ? '777' : '30358387218';
    assert.equal(commands.split(`--run-id\n${run}\n--job\nBuilds\n`).length - 1, count + 1);
    assert.ok(commands.includes('--artifact\nliboliphaunt-wasix-windows-engine\n'));
    if (mode === 'selected') assert.ok(commands.includes(`--commit\n${sha}\n--status\nsuccess`));
    const install = commands.slice(commands.indexOf('import-download\n'));
    assert.ok(install.includes(`--windows-engine-crates\n${ENGINE_SOURCE_CRATES.join(',')}\n`));
    for (const [id, triple] of Object.entries(AOT_TARGET_TRIPLES)) {
      assert.ok(commands.includes(`--artifact\nliboliphaunt-wasix-runtime-aot-${id}\n`));
      assert.ok(install.includes(`--target-triple\n${triple}\n`));
    }
  }
}
