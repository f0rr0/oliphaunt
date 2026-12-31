import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { sha256File } from '../../../../third-party/tools/source-fetch-core.mts';
import { cacheProfile, runCacheProducer } from './cache-producer.mts';

const root = path.resolve(import.meta.dir, '../../../../..');
const engine = path.join(root, 'target/oliphaunt-wasix/engine/windows-x64-msvc');
const output = path.join(engine, 'cache/sse41');
const work = path.join(root, 'target/oliphaunt-wasix/engine/cache-producer');
const source = JSON.parse(readFileSync(path.join(engine, 'source.json'), 'utf8'));
assert.equal(sha256File(path.join(engine, 'oliphaunt_wee8.dll')), source.dllSha256);
mkdirSync(output, { recursive: true });
mkdirSync(work, { recursive: true });
for (const file of ['cache-producer.exe', 'oliphaunt_wee8.dll']) {
  copyFileSync(path.join(engine, file), path.join(work, file));
}

const env = { ...process.env, WINEPREFIX: path.join(work, 'wine-prefix'), WINEDEBUG: '-all' };
function run(command: string[]) {
  const result = Bun.spawnSync(command, {
    cwd: work,
    env,
    timeout: 900_000,
  });
  assert.equal(result.exitCode, 0, result.stdout.toString() + result.stderr.toString());
  return result.stdout.toString();
}
const wine = '/usr/lib/wine/wine64';
run([wine, 'cmd', '/c', 'exit', '0']);
let wineMask: number | undefined;
async function produce(guest: Buffer, digest: string, emulated: boolean) {
  const command = [
    ...(emulated ? ['qemu-x86_64', '-cpu', 'Penryn'] : []),
    wine,
    'cache-producer.exe',
  ];
  const options = { cwd: work, env: { ...env, WINELOADERNOEXEC: '1' } };
  const log = await runCacheProducer([...command, 'write'], options);
  assert.match(log, /native_deserialize=PASS/);
  const cache = readFileSync(path.join(work, 'cache.bin'));
  const mask = cacheProfile(cache, guest);
  if (emulated) assert.equal(mask, 0xe, 'expected Penryn SSE4.1 cache');
  assert(log.includes('cpu_mask=0x' + mask.toString(16) + ' '), 'writer CPU profile differs');
  const read = await runCacheProducer([...command, 'read'], options);
  assert.match(read, /native_deserialize=PASS/, 'fresh-process native cache reader');
  assert(read.includes('cpu_mask=0x' + mask.toString(16) + ' '), 'reader CPU profile differs');
  const file = path.join(output, digest + (mask === 0x1000e ? '.cet.bin' : '.bin'));
  // Never replace the qualified Penryn output with a second baseline.
  if (emulated || mask === 0x1000e) writeFileSync(file, cache);
  return { mask, cacheSha256: sha256File(path.join(work, 'cache.bin')), bytes: cache.length };
}
const receipts = [];
const products = Bun.argv.slice(2);
assert(
  products.length > 0 &&
    products.every((product) => ['runtime', 'tools', 'extensions'].includes(product)),
);
for (const product of products) {
  const plan = Bun.spawnSync(
    [
      'cargo',
      'run',
      '-p',
      'xtask',
      '--locked',
      '--',
      'assets',
      'prepare-aot',
      '--target-triple',
      'x86_64-pc-windows-msvc',
      '--product',
      product,
    ],
    { cwd: root },
  );
  assert.equal(plan.exitCode, 0, plan.stderr.toString());
  for (const row of plan.stdout.toString().trim().split('\n')) {
    const [input, destination] = row.split('\t');
    assert(input && destination, 'incomplete AOT producer input');
    const guest = readFileSync(input);
    copyFileSync(input, path.join(work, 'guest.wasm'));
    const digest = sha256File(input);
    const baseline = await produce(guest, digest, true);
    // Probe the actual DLL once per host. If Wine also runs on a baseline
    // CPU, only a CET-capable Windows producer can finish this candidate.
    let cet = null;
    if (wineMask !== 0xe) {
      const native = await produce(guest, digest, false);
      wineMask ??= native.mask;
      assert.equal(native.mask, wineMask, 'inconsistent Wine CPU profile');
      if (native.mask === 0x1000e) cet = native;
    }
    receipts.push({ product, moduleSha256: digest, ...baseline, cet });
    console.log(
      `Windows AOT ${product}: ${path.basename(input)} (SSE4.1 via Penryn, CET via ${cet ? 'Wine' : 'Windows'})`,
    );
  }
}
writeFileSync(
  path.join(output, 'source.json'),
  JSON.stringify(
    {
      sourceSha: source.sourceSha,
      dllSha256: source.dllSha256,
      cpu: 'Penryn',
      nativeCpuMask: '0xe',
      cetSource: wineMask === 0x1000e ? 'wine' : 'windows',
      modules: receipts,
    },
    null,
    2,
  ) + '\n',
);
