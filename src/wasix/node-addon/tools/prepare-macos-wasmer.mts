import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Wasmer 7.3 includes #6834 but drops Windows LLVM. Keep the shared AOT
// toolchain pinned and change only the macOS addon's unwind registration.
const { packages } = JSON.parse(readFileSync(0, 'utf8'));
const compilers = packages.filter(({ name }) => name === 'wasmer-compiler');
if (
  compilers.length !== 1 ||
  compilers[0].version !== '7.2.1' ||
  !compilers[0].source?.startsWith('registry+')
) {
  throw new Error('Revisit the macOS unwind backport for the resolved Wasmer compiler');
}

// Cargo path overrides preserve the locked dependency graph. Never patch the
// registry cache or install a workspace-wide override.
const copy = resolve(process.argv[2], 'wasmer-compiler-7.2.1');
rmSync(copy, { recursive: true, force: true });
cpSync(dirname(compilers[0].manifest_path), copy, { recursive: true });
execFileSync('patch', ['-f', '-p1', '-F', '0'], {
  cwd: copy,
  input: readFileSync(new URL('./wasmer-macos-compact-unwind.patch', import.meta.url)),
});

// Exact upstream mod.rs at wasmerio/wasmer e460dd85ecffdf4e43fc49189bcc52b3aaf8effd.
const source = readFileSync(join(copy, 'src/engine/unwind/systemv/compact_unwind/mod.rs'));
if (
  createHash('sha256').update(source).digest('hex') !==
  'add1f2d3463c2b46030f3370aaab89efc12a5822e3603c001291f1be9ea5715b'
) {
  throw new Error('Patched macOS compact unwind source differs from Wasmer #6834');
}
process.stdout.write(`paths = ${JSON.stringify([copy])}`);
