import { isAbsolute, resolve, sep } from 'node:path';
import type { OliphauntDatabase } from './core/types.js';
import { admitWasixToolProcess, tryRunWasixNativeToolProcess } from './core/database.js';
import type { WasixToolProcessInput } from './resources/tool-runtime.js';
import type { WasixToolProcessResult } from './hosts/browser/internal-common.js';

export { getWasixDatabaseIdentity } from './core/database.js';

export type {
  WasixToolDescriptor,
  WasixToolProcessOptions,
  WasixToolProcessResult,
} from './hosts/browser/internal-common.js';

export function runWasixToolProcess(
  database: OliphauntDatabase,
  input: WasixToolProcessInput,
): Promise<WasixToolProcessResult> {
  // Capture in the submitting realm, before the database FIFO or Worker handoff.
  const prepare = () => {
    const options = typeof input === 'function' ? input() : input;
    const path = options.outputFile;
    if (path === undefined) return options;
    // Preserve symlink/.. traversal on POSIX, and drive-relative paths on Windows.
    const outputFile =
      process.platform === 'win32'
        ? resolve(path) + (/[\\/]$/.test(path) ? sep : '')
        : isAbsolute(path)
          ? path
          : process.cwd() + sep + path;
    return { ...options, outputFile };
  };
  return admitWasixToolProcess(database, prepare, (prepared) => {
    const native = tryRunWasixNativeToolProcess(database, prepared);
    if (native !== undefined) return native;
    throw new Error(
      'this database is not backed by the Oliphaunt WASIX native runtime required by Node.js, Bun, Deno, and Electron tools',
    );
  });
}
