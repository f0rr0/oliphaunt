import { physicalArchiveOptions, snapshotRestoreInput } from '../../resources/archive-limits.js';
import { extractTar } from '../../resources/archive.js';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { serializeOpenConfig } from '../../core/open-config.js';
import { hostRuntime } from './host-runtime.js';
import { restoreNativeWasix, restoreNativeWasixDirect } from './native-session.js';
import type { SerializedOpenOptions } from '../../workers/rpc.js';
import type { PersistentWasixStorage } from '../../storage/types.js';
import type { BinaryInput } from '../../core/types.js';

/** @internal Restore a physical archive through the Rust WASIX implementation. */
export async function restoreNodeWasix(
  storage: PersistentWasixStorage,
  bytes: BinaryInput,
  restoreOptions?: import('../../core/types.js').RestoreOptions,
): Promise<void> {
  return restoreNodeArchive(storage, bytes, restoreOptions, restoreNativeWasix);
}

/** @internal Restore synchronously in the importing realm for `/direct`. */
export async function restoreNodeWasixDirect(
  storage: PersistentWasixStorage,
  bytes: BinaryInput,
  restoreOptions?: import('../../core/types.js').RestoreOptions,
): Promise<void> {
  return restoreNodeArchive(storage, bytes, restoreOptions, restoreNativeWasixDirect);
}

function restoreNodeArchive(
  storage: PersistentWasixStorage,
  bytes: BinaryInput,
  restoreOptions: import('../../core/types.js').RestoreOptions | undefined,
  restore: typeof restoreNativeWasix,
): Promise<void> {
  const limits = physicalArchiveOptions(restoreOptions);
  const options = serializeOpenConfig({ storage });
  requireNodeStorage(options);
  const input = snapshotRestoreInput(bytes, limits);
  if (limits !== undefined) extractTar(input, limits);
  return restore(options, input);
}

/** @internal Validate host capabilities and normalize storage for all native entrypoints. */
export function requireNodeStorage(options: SerializedOpenOptions): void {
  if (options.timeouts !== undefined) {
    throw new TypeError(
      'WASIX lifecycle timeouts require the browser host; native addon owners need quiescent cleanup',
    );
  }
  if (options.storage.kind === 'indexed-db' || options.storage.kind === 'opfs') {
    const provider = options.storage.kind === 'indexed-db' ? 'IndexedDB' : 'OPFS';
    throw new TypeError(
      `@oliphaunt/wasix-ts ${provider} storage is browser-only; use memory or the storage/${hostRuntime()} adapter`,
    );
  }
  if (options.storage.kind === 'directory') {
    options.storage = {
      ...options.storage,
      path: resolveNodeDirectoryPath(options.storage.path),
    };
  }
}

function resolveNodeDirectoryPath(input: string): string {
  const requested = input.startsWith('file:') ? fileURLToPath(input) : input;
  return isAbsolute(requested) ? requested : resolve(requested);
}
