import { beforeEach, describe, expect, it, vi } from 'bun:test';

import type { NativeWasixActorSession } from '../hosts/node-api/native-session.js';
import { workerOpenOptions } from './worker-helpers.js';

const nativeMocks = { open: vi.fn(), restore: vi.fn() };

vi.mock('../hosts/node-api/native-session.js', () => ({
  NativeWasixActorSession: { open: nativeMocks.open },
  restoreNativeWasix: nativeMocks.restore,
  restoreNativeWasixDirect: nativeMocks.restore,
}));

import { openNodeActorSession } from '../hosts/node-api/node-actor.js';
import { directory } from '../storage/node.js';
import {
  requireNodeStorage,
  restoreNodeWasix,
  restoreNodeWasixDirect,
} from '../hosts/node-api/node-client-common.js';

beforeEach(() => nativeMocks.open.mockReset());

describe('WASIX Node actor routing', () => {
  it('rejects lifecycle budgets before starting an uninterruptible native owner', () => {
    for (const timeouts of [{ startupTimeoutMs: 10 }, { shutdownTimeoutMs: 10 }]) {
      expect(() => requireNodeStorage({ ...workerOpenOptions(), timeouts })).toThrow(
        'quiescent cleanup',
      );
    }
    expect(nativeMocks.open).not.toHaveBeenCalled();
  });

  it('opens one asynchronous native actor session for the root placement', async () => {
    const options = workerOpenOptions();
    const session = {} as NativeWasixActorSession;
    nativeMocks.open.mockResolvedValueOnce(session);

    await expect(openNodeActorSession(options)).resolves.toBe(session);
    expect(nativeMocks.open).toHaveBeenCalledTimes(1);
    expect(nativeMocks.open).toHaveBeenCalledWith(options);
  });

  it('restores the same bytes that passed archive validation in both native placements', async () => {
    for (const restore of [restoreNodeWasix, restoreNodeWasixDirect]) {
      // Two zero blocks terminate the TAR. A second read would alter its header.
      const archive = new Array<number>(1024).fill(0);
      let reads = 0;
      Object.defineProperty(archive, 0, { get: () => reads++ });
      nativeMocks.restore.mockReset();
      await restore(directory('./restore'), archive, { archiveLimits: { maxArchiveBytes: 1024 } });
      expect(reads).toBe(1);
      expect(nativeMocks.restore).toHaveBeenCalledTimes(1);
      expect(nativeMocks.restore.mock.calls[0]?.[1][0]).toBe(0);
    }
  });

  it('accepts host storage and rejects browser-only storage before native startup', () => {
    const memory = workerOpenOptions();
    expect(() => requireNodeStorage(memory)).not.toThrow();

    const directory = workerOpenOptions();
    directory.storage = {
      schema: 'oliphaunt-wasix-storage-v1',
      kind: 'directory',
      path: 'relative-database',
    };
    requireNodeStorage(directory);
    expect(directory.storage).toMatchObject({
      kind: 'directory',
      path: expect.stringMatching(/[/\\]relative-database$/),
    });

    for (const kind of ['indexed-db', 'opfs'] as const) {
      const browser = workerOpenOptions();
      browser.storage = { schema: 'oliphaunt-wasix-storage-v1', kind, name: 'database' };
      expect(() => requireNodeStorage(browser)).toThrow(/browser-only/);
    }
  });
});
