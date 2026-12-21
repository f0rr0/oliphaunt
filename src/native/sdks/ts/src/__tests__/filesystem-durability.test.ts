import { afterEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncDirectoryTree, syncRuntimeDirectoryTree } from '../native/filesystem-durability.js';

describe('filesystem durability', () => {
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
  });

  it('flushes regular files in both staging trees without truncating their contents', async () => {
    const root = await mkdtemp(join(tmpdir(), 'oliphaunt-sync-'));
    roots.push(root);
    const file = join(root, 'data');
    const payload = Buffer.from([0, 42, 0xff]);
    await writeFile(file, payload);

    await syncRuntimeDirectoryTree(root);
    expect(await readFile(file)).toEqual(payload);
    await syncDirectoryTree(root);
    expect(await readFile(file)).toEqual(payload);
  });

  it.if(process.platform !== 'win32')(
    'accepts packaged runtime symlinks without weakening PGDATA publication',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'oliphaunt-runtime-sync-'));
      roots.push(root);
      const lib = join(root, 'lib');
      await mkdir(lib);
      await writeFile(join(lib, 'libicu.so.1'), 'icu');
      await symlink('libicu.so.1', join(lib, 'libicu.so'));

      await expect(syncRuntimeDirectoryTree(root)).resolves.toBeUndefined();
      await expect(syncDirectoryTree(root)).rejects.toThrow('contains a symbolic link');
    },
  );
});
