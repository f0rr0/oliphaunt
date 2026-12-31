import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { arch, platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { NormalizedOpenConfig } from '../config.js';
import { simpleQuery } from '../protocol.js';
import {
  envVar,
  ICU_DATA_ENV,
  LIBOLIPHAUNT_RUNTIME_DIR_ENV,
  nativeRuntimeLibraryEnvironment,
  OLIPHAUNT_EMBEDDED_MODULE_DIR_ENV,
  OLIPHAUNT_ICU_DATA_DIR_ENV,
} from '../native/common.js';
import { resolveExactNativeRuntimeProfile } from '../native/runtime-profile.js';
import {
  type BrokerResponseFrame,
  readBrokerBackup,
  readBrokerResponse,
  writeBrokerRequest,
} from './broker-frames.js';
import { type ByteStream, withStreamDeadline } from './byte-stream.js';
import { authenticatePostgresStream } from './pgwire.js';
import {
  BrokerExchangeClient,
  BrokerExchangeError,
  rawExchangeRecovered,
} from './broker-exchange.js';
import { throwCollectedCloseFailures } from './close.js';
import { createForgottenRuntimeHandleCleanup } from './forgotten-handle.js';
import {
  cleanupFailedManagedLaunch,
  connectEndpoint,
  createTempDir,
  type FailedManagedLaunch,
  type ManagedChild,
  type LocalEndpoint,
  parseReadyEndpoint,
  randomHexToken,
  readReadyLine,
  removeTree,
  spawnManagedChild,
  unixSocketPathsFit,
  waitForManagedChild,
} from './node-adapter.js';
import type { RuntimeBinding, RuntimeHandle } from './types.js';
import {
  CONTROL_TIMEOUT_MS_ENV,
  DEFAULT_CONTROL_TIMEOUT_MS,
  DEFAULT_STARTUP_TIMEOUT_MS,
  lifecycleTimeoutMs,
} from './timeouts.js';

// Cap only the in-memory collector. Streaming output has no total byte limit.
const MAX_BUFFERED_RESPONSE_BYTES = 128 * 1024 * 1024;
const READY_PREFIX = 'OLIPHAUNT_BROKER_READY ';
const ERROR_PREFIX = 'OLIPHAUNT_BROKER_ERROR ';
const LIBOLIPHAUNT_PATH_ENV = 'LIBOLIPHAUNT_PATH';
const OLIPHAUNT_INSTALL_DIR_ENV = 'OLIPHAUNT_INSTALL_DIR';
const OLIPHAUNT_BROKER_ENV = 'OLIPHAUNT_BROKER';
const OLIPHAUNT_BROKER_STARTUP_TIMEOUT_MS_ENV = 'OLIPHAUNT_BROKER_STARTUP_TIMEOUT_MS';
const require = createRequire(import.meta.url);

export type BrokerRuntimeBindingOptions = {
  executable?: string;
};

export function createBrokerRuntimeBinding(
  options: BrokerRuntimeBindingOptions = {},
): RuntimeBinding {
  const forgottenHandles = createForgottenRuntimeHandleCleanup<BrokerHandle>((handle) =>
    handle.detach(),
  );
  return {
    async open(config: NormalizedOpenConfig): Promise<BrokerHandle> {
      return openBrokerHandle(config.brokerExecutable ?? options.executable, config);
    },
    execProtocolRaw(handle: RuntimeHandle, request: Uint8Array): Promise<Uint8Array> {
      return asBrokerHandle(handle).execProtocolRaw(request);
    },
    execProtocolStream(
      handle: RuntimeHandle,
      request: Uint8Array,
      onChunk: (chunk: Uint8Array) => void,
    ): Promise<void> {
      return asBrokerHandle(handle).execProtocolStream(request, onChunk);
    },
    execSimpleQuery(handle: RuntimeHandle, sql: string): Promise<Uint8Array> {
      return asBrokerHandle(handle).execProtocolRaw(simpleQuery(sql));
    },
    backup(handle: RuntimeHandle): Promise<Uint8Array> {
      return asBrokerHandle(handle).backup();
    },
    backupStream(handle: RuntimeHandle, onChunk: (chunk: Uint8Array) => void): Promise<void> {
      return asBrokerHandle(handle).backupTo(onChunk);
    },
    cancel(handle: RuntimeHandle): Promise<void> {
      return asBrokerHandle(handle).cancel();
    },
    async close(handle: RuntimeHandle) {
      try {
        await asBrokerHandle(handle).detach();
        return { state: 'closed' };
      } catch (error) {
        // BrokerHandle.detach() crosses its destructive cutoff before any
        // fallible teardown. The public owner must be retired even when later
        // process or filesystem cleanup reports an error.
        return { state: 'terminal', error };
      }
    },
    registerForgottenHandleCleanup(
      owner: object,
      handle: RuntimeHandle,
      _releaseOwnership: () => void,
    ): void {
      forgottenHandles.register(owner, asBrokerHandle(handle));
    },
    unregisterForgottenHandleCleanup(owner: object): void {
      forgottenHandles.unregister(owner);
    },
  };
}

/** @internal Runtime-owned handle; exported only for package-internal contract tests. */
export class BrokerHandle {
  #child: ManagedChild | undefined;
  #stream: ByteStream | undefined;
  #client: BrokerExchangeClient | undefined;
  readonly #controlEndpoint: LocalEndpoint | undefined;
  readonly #authToken: string | undefined;
  #ipcDir: string | undefined;
  #temporaryInstanceDirectory: string | undefined;
  #failed = false;
  #failure: unknown;
  #closed = false;

  constructor(
    readonly config: NormalizedOpenConfig,
    launch: BrokerLaunch,
    private readonly shutdownTimeoutMs = DEFAULT_CONTROL_TIMEOUT_MS,
  ) {
    this.#child = launch.child;
    this.#stream = launch.stream;
    this.#client = launch.client;
    this.#controlEndpoint = launch.controlEndpoint;
    this.#authToken = launch.authToken;
    this.#ipcDir = launch.ipcDir;
    this.#temporaryInstanceDirectory = config.temporaryDirectory
      ? config.instanceDirectory
      : undefined;
  }

  async requestOk(frame: Parameters<typeof writeBrokerRequest>[1]): Promise<Uint8Array> {
    const response = await this.request(frame);
    switch (response.kind) {
      case 'ok':
        return response.bytes;
      case 'error':
        throw new Error(response.message);
    }
  }

  async backup(): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    await this.backupTo((chunk) => {
      chunks.push(chunk);
      size += chunk.length;
    });
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  }

  async backupTo(onChunk: (chunk: Uint8Array) => void | Promise<void>): Promise<void> {
    const stream = await this.ensureStream();
    let result: Awaited<ReturnType<typeof readBrokerBackup>>;
    try {
      await writeBrokerRequest(stream, { kind: 'backup-stream' });
      result = await readBrokerBackup(stream, onChunk);
    } catch (error) {
      await this.markFailed(error);
      throw error;
    }
    if (result.response.kind === 'error') {
      const error = new Error(result.response.message);
      if (result.destinationFailure !== undefined)
        throw new AggregateError(
          [error, result.destinationFailure.error],
          'backup and destination both failed',
        );
      throw error;
    }
    if (result.destinationFailure !== undefined) throw result.destinationFailure.error;
  }

  async execProtocolRaw(request: Uint8Array): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    await this.execProtocolStream(request, (chunk) => {
      size += chunk.length;
      if (size > MAX_BUFFERED_RESPONSE_BYTES) {
        // The exchange drains before propagating a callback error. An unknown
        // outcome or a failed terminal takes precedence over collector failure.
        chunks.length = 0;
        throw new BrokerExchangeError({
          reason: 'callback',
          execution: 'completed',
          requiresReopen: false,
          detail: 'native broker response exceeds 128 MiB',
        });
      }
      chunks.push(chunk);
    });
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.length;
    }
    return result;
  }

  async execProtocolStream(
    request: Uint8Array,
    onChunk: (chunk: Uint8Array) => void,
  ): Promise<void> {
    await this.ensureStream();
    const client = this.#client;
    if (!client) throw new Error('native broker SQL connection is unavailable');
    let callbackFailure: { error: unknown } | undefined;
    try {
      await client.execProtocolStream(request, (chunk) => {
        try {
          onChunk(chunk);
        } catch (error) {
          callbackFailure = { error };
          throw error;
        }
      });
    } catch (error) {
      if (!rawExchangeRecovered(error, callbackFailure)) await this.markFailed(error);
      throw error;
    }
  }

  async cancel(): Promise<void> {
    // Capture before connecting: a delayed cancel can never target the next exchange.
    const active = this.#client?.activeRequest;
    if (active === undefined) return;
    await this.ensureStream();
    if (this.#controlEndpoint === undefined || this.#authToken === undefined)
      throw new Error('native broker cancellation credential is unavailable');
    const controller = new AbortController();
    const deadline = performance.now() + this.shutdownTimeoutMs;
    const timer = setTimeout(() => controller.abort(), this.shutdownTimeoutMs);
    let stream: ByteStream | undefined;
    const failures: unknown[] = [];
    try {
      stream = await connectEndpoint(this.#controlEndpoint, controller.signal);
      const connection = stream;
      await withStreamDeadline(
        connection,
        deadline,
        async () => {
          await writeBrokerRequest(connection, {
            kind: 'cancel',
            token: this.#authToken!,
            ...active,
          });
          const response = await readBrokerResponse(connection);
          if (response.kind === 'error') throw new Error(response.message);
        },
        'native broker cancellation',
      );
    } catch (error) {
      failures.push(error);
    } finally {
      clearTimeout(timer);
      try {
        await stream?.close();
      } catch (error) {
        failures.push(error);
      }
    }
    throwCollectedCloseFailures(failures, 'native broker cancellation and close failed');
  }

  async detach(): Promise<void> {
    const firstAttempt = !this.#closed;
    this.#closed = true;
    const failures: unknown[] = [];
    const deadline = performance.now() + this.shutdownTimeoutMs;
    const client = this.#client;
    if (client) {
      try {
        await client.close();
        this.#client = undefined;
      } catch (error) {
        failures.push(error);
      }
    }
    const stream = this.#stream;
    if (stream !== undefined) {
      if (firstAttempt && !this.#failed) {
        try {
          const response = await withStreamDeadline(
            stream,
            deadline,
            async () => {
              await writeBrokerRequest(stream, { kind: 'close' });
              return readBrokerResponse(stream);
            },
            'native broker close acknowledgement',
          );
          if (response.kind === 'error') {
            throw new Error(`native broker close failed: ${response.message}`);
          }
        } catch (error) {
          failures.push(error);
        }
      }
      try {
        await stream.close();
        if (this.#stream === stream) {
          this.#stream = undefined;
        }
      } catch (error) {
        // Retain the exact stream so a later internal cleanup attempt can
        // retry releasing it. Public close still memoizes this first terminal
        // result and never presents the handle as usable again.
        failures.push(error);
      }
    }
    const child = this.#child;
    if (child !== undefined) {
      try {
        let exited = await waitForManagedChild(child, Math.max(0, deadline - performance.now()));
        if (!exited) {
          failures.push(new Error(`native broker did not stop within ${this.shutdownTimeoutMs}ms`));
          child.kill('SIGKILL');
          exited = await waitForManagedChild(child, this.shutdownTimeoutMs);
          if (!exited) {
            failures.push(
              new Error(
                `native broker was not reaped within ${this.shutdownTimeoutMs}ms after SIGKILL`,
              ),
            );
          }
        }
        if (exited && this.#child === child) {
          this.#child = undefined;
        }
      } catch (error) {
        // An unconfirmed reap remains owned by this terminal handle. Never
        // discard the only child handle merely because wait/kill failed.
        failures.push(error);
      }
    }
    // A process whose reap is unconfirmed may still have its IPC endpoint and
    // PGDATA open. Never remove either tree underneath it; retain the exact
    // paths until a later internal cleanup attempt confirms the reap.
    if (this.#child === undefined) {
      const ipcDir = this.#ipcDir;
      try {
        await removeTree(ipcDir);
        if (this.#ipcDir === ipcDir) {
          this.#ipcDir = undefined;
        }
      } catch (error) {
        // Retain the path so later best-effort cleanup can retry it.
        failures.push(error);
      }
      const temporaryInstanceDirectory = this.#temporaryInstanceDirectory;
      if (temporaryInstanceDirectory !== undefined) {
        try {
          await removeTree(temporaryInstanceDirectory);
          if (this.#temporaryInstanceDirectory === temporaryInstanceDirectory) {
            this.#temporaryInstanceDirectory = undefined;
          }
        } catch (error) {
          // Retain the managed-root cleanup identity after a failed removal.
          failures.push(error);
        }
      }
    }
    if (
      this.#stream !== undefined ||
      this.#client !== undefined ||
      this.#child !== undefined ||
      this.#ipcDir !== undefined ||
      this.#temporaryInstanceDirectory !== undefined
    ) {
      // Public close is terminal after the first destructive attempt, so no
      // later facade call is available to own these uncertain resources. Keep
      // the exact private handle alive through process exit instead of letting
      // GC discard the only stream/child/path cleanup identity.
      retainedFailedBrokerHandles.add(this);
    } else {
      retainedFailedBrokerHandles.delete(this);
    }
    throwCollectedCloseFailures(failures, 'native broker teardown failed');
  }

  async request(frame: Parameters<typeof writeBrokerRequest>[1]): Promise<BrokerResponseFrame> {
    const stream = await this.ensureStream();
    try {
      await writeBrokerRequest(stream, frame);
      return await readBrokerResponse(stream);
    } catch (error) {
      await this.markFailed(error);
      throw error;
    }
  }

  async ensureStream(): Promise<ByteStream> {
    if (this.#closed) {
      throw new Error('native broker session is closed');
    }
    if (this.#failed) {
      throw new Error(
        'native broker helper failed; close and reopen the database before running more work',
        { cause: this.#failure },
      );
    }
    if (this.#stream === undefined) {
      throw new Error(
        'native broker stream is unavailable; close and reopen the database before running more work',
      );
    }
    return this.#stream;
  }

  async markFailed(error: unknown): Promise<void> {
    if (!this.#failed) {
      this.#failed = true;
      this.#failure = error;
    }
    const client = this.#client;
    try {
      await client?.close();
      if (this.#client === client) this.#client = undefined;
    } catch {
      /* Explicit close retains ownership of an unreleased SQL stream. */
    }
    const stream = this.#stream;
    try {
      await stream?.close();
      if (this.#stream === stream) {
        this.#stream = undefined;
      }
    } catch {
      // Preserve the operation/transport failure that made session state
      // unknown. Keep cleanup ownership so explicit close can retry it.
    }
    const child = this.#child;
    if (child !== undefined) {
      try {
        child.kill('SIGKILL');
        const reaped = await waitForManagedChild(child, this.shutdownTimeoutMs);
        if (reaped && this.#child === child) {
          this.#child = undefined;
        }
      } catch {
        // Retain the child handle so explicit close can retry reaping it.
      }
    }
    if (this.#child === undefined) {
      const ipcDir = this.#ipcDir;
      try {
        await removeTree(ipcDir);
        if (this.#ipcDir === ipcDir) {
          this.#ipcDir = undefined;
        }
      } catch {
        // Retain the path so explicit close retries filesystem cleanup.
      }
    }
  }
}

// Intentionally process-lifetime ownership for resources whose destructive
// cleanup did not complete. Entries are removed only if a package-internal
// best-effort retry later releases every exact resource.
const retainedFailedBrokerHandles = new Set<BrokerHandle>();

type BrokerLaunch = {
  child: ManagedChild;
  stream: ByteStream;
  client: BrokerExchangeClient;
  controlEndpoint?: LocalEndpoint;
  authToken?: string;
  ipcDir?: string;
};

async function openBrokerHandle(
  executable: string | undefined,
  config: NormalizedOpenConfig,
): Promise<BrokerHandle> {
  let controlTimeoutMs = DEFAULT_CONTROL_TIMEOUT_MS;
  const failedLaunch: FailedManagedLaunch = {
    paths: [undefined, config.temporaryDirectory ? config.instanceDirectory : undefined],
  };
  try {
    controlTimeoutMs =
      config.timeouts?.shutdownTimeoutMs ??
      lifecycleTimeoutMs(CONTROL_TIMEOUT_MS_ENV, DEFAULT_CONTROL_TIMEOUT_MS);
    const startupTimeoutMs =
      config.timeouts?.startupTimeoutMs ??
      lifecycleTimeoutMs(OLIPHAUNT_BROKER_STARTUP_TIMEOUT_MS_ENV, DEFAULT_STARTUP_TIMEOUT_MS);
    const authToken = randomHexToken();
    const resolvedExecutable = await resolveBrokerExecutable(executable);
    const endpoint = await allocateBrokerEndpoint(config);
    failedLaunch.paths[0] = endpoint.ipcDir;
    const nativeInstall = await resolveBrokerNativeInstall(config);
    const child = spawnManagedChild({
      executable: resolvedExecutable,
      args: brokerSpawnArgs(config, endpoint),
      env: brokerSpawnEnv(authToken, nativeInstall),
      replaceEnv: true,
    });
    failedLaunch.child = child;
    const deadline = performance.now() + startupTimeoutMs;
    const startup = new AbortController();
    const startupTimer = setTimeout(() => startup.abort(), startupTimeoutMs);
    const readiness = new AbortController();
    try {
      const line = await Promise.race([
        readReadyLine(child.stdout, startupTimeoutMs, 'native broker', readiness.signal),
        child.exited().then((code) => {
          throw new Error(`native broker exited before readiness with code ${code ?? 'signal'}`);
        }),
      ]).finally(() => readiness.abort());
      const ready = parseBrokerReadyLine(line);
      const controlEndpoint = parseReadyEndpoint(ready.control);
      const stream = await connectEndpoint(controlEndpoint, startup.signal);
      failedLaunch.stream = stream;
      await withStreamDeadline(
        stream,
        deadline,
        () => authenticateBroker(stream, authToken),
        'native broker authentication',
      );
      const sqlStream = await connectEndpoint(parseReadyEndpoint(ready.primary), startup.signal);
      let client: BrokerExchangeClient;
      try {
        client = await withStreamDeadline(
          sqlStream,
          deadline,
          async () => {
            await authenticatePostgresStream(
              sqlStream,
              config.username,
              config.database,
              authToken,
              {
                '_pq_.oliphaunt_exchange': '1',
              },
            );
            return BrokerExchangeClient.open(sqlStream);
          },
          'native broker SQL startup',
        );
      } catch (error) {
        try {
          await sqlStream.close();
        } catch (closeError) {
          throw new AggregateError(
            [error, closeError],
            'native broker SQL startup and close failed',
          );
        }
        throw error;
      }
      return new BrokerHandle(
        config,
        { child, stream, client, controlEndpoint, authToken, ipcDir: endpoint.ipcDir },
        controlTimeoutMs,
      );
    } finally {
      clearTimeout(startupTimer);
    }
  } catch (error) {
    const cleanupFailures = await cleanupFailedManagedLaunch(
      failedLaunch,
      controlTimeoutMs,
      'native broker startup child',
    );
    throwCollectedCloseFailures(
      [error, ...cleanupFailures],
      'native broker startup and cleanup failed',
    );
    throw error;
  }
}

type BrokerNativeInstall = {
  libraryPath: string;
  runtimeDirectory?: string;
  icuDataDirectory?: string;
  catalogProfile: 'standard' | 'icu';
  moduleDirectory?: string;
};

async function resolveBrokerNativeInstall(config: {
  instanceDirectory: string;
  libraryPath?: string;
  runtimeDirectory?: string;
  extensions?: readonly string[];
  extensionDescriptors?: readonly import('../extensions.js').NativeExtension[];
  seed?: import('../config.js').NormalizedResourceDirectory;
  icuData?: import('../config.js').NormalizedResourceDirectory;
}): Promise<BrokerNativeInstall> {
  const extensions = config.extensions ?? [];
  const assets = await import('../native/assets.js');
  const install = await assets.selectNativeResources(
    await assets.resolveNativeInstall(config.libraryPath),
    config,
    config.instanceDirectory,
  );
  const explicitRuntimeDirectory =
    config.runtimeDirectory !== undefined || install.packageManaged === false;
  const resolved = {
    libraryPath: install.libraryPath,
    runtimeDirectory: config.runtimeDirectory ?? install.runtimeDirectory,
    icuDataDirectory: install.icuDataDirectory,
    catalogProfile: install.catalogProfile ?? ('standard' as const),
  };
  const prepared = await assets.prepareExtensionInstall(resolved, extensions, {
    explicitRuntimeDirectory,
    descriptors: config.extensionDescriptors,
  });
  if (
    !explicitRuntimeDirectory ||
    config.icuData !== undefined ||
    prepared.runtimeDirectory === undefined
  ) {
    return {
      ...prepared,
      catalogProfile: prepared.catalogProfile ?? 'standard',
    };
  }
  return {
    ...prepared,
    ...(await resolveExactNativeRuntimeProfile(prepared.runtimeDirectory)),
  };
}

function brokerSpawnEnv(
  authToken: string,
  nativeInstall: BrokerNativeInstall,
): Record<string, string> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env[OLIPHAUNT_ICU_DATA_DIR_ENV];
  delete env[ICU_DATA_ENV];
  return {
    ...env,
    OLIPHAUNT_BROKER_AUTH_TOKEN: authToken,
    ...brokerNativeInstallEnv(nativeInstall),
  };
}

function brokerNativeInstallEnv(nativeInstall: BrokerNativeInstall): Record<string, string> {
  const env: Record<string, string> = {
    [LIBOLIPHAUNT_PATH_ENV]: nativeInstall.libraryPath,
  };
  if (nativeInstall.runtimeDirectory !== undefined) {
    env[OLIPHAUNT_INSTALL_DIR_ENV] = nativeInstall.runtimeDirectory;
    env[LIBOLIPHAUNT_RUNTIME_DIR_ENV] = nativeInstall.runtimeDirectory;
    Object.assign(env, nativeRuntimeLibraryEnvironment(nativeInstall.runtimeDirectory, platform()));
  }
  if (nativeInstall.icuDataDirectory !== undefined) {
    env[OLIPHAUNT_ICU_DATA_DIR_ENV] = nativeInstall.icuDataDirectory;
    env[ICU_DATA_ENV] = nativeInstall.icuDataDirectory;
  }
  if (nativeInstall.moduleDirectory !== undefined) {
    env[OLIPHAUNT_EMBEDDED_MODULE_DIR_ENV] = nativeInstall.moduleDirectory;
  }
  return env;
}

async function authenticateBroker(stream: ByteStream, authToken: string): Promise<void> {
  await writeBrokerRequest(stream, { kind: 'authenticate', token: authToken });
  const response = await readBrokerResponse(stream);
  if (response.kind === 'error') {
    throw new Error(`native broker authentication failed: ${response.message}`);
  }
}

type BrokerEndpointPlan =
  | { kind: 'unix'; socket: string; controlSocket: string; ipcDir: string }
  | { kind: 'tcp'; listen: string; controlListen: string; ipcDir?: undefined };

async function allocateBrokerEndpoint(config: NormalizedOpenConfig): Promise<BrokerEndpointPlan> {
  const canUseUnix = process.platform !== 'win32';
  if (canUseUnix) {
    const ipcDir = await createTempDir('lpgo-');
    const endpoint = {
      kind: 'unix',
      socket: join(ipcDir, 's'),
      controlSocket: join(ipcDir, 'c'),
      ipcDir,
    } as const;
    if (unixSocketPathsFit(endpoint.socket, endpoint.controlSocket)) return endpoint;
    await removeTree(ipcDir);
  }
  return { kind: 'tcp', listen: '127.0.0.1:0', controlListen: '127.0.0.1:0' };
}

export function brokerSpawnArgs(
  config: NormalizedOpenConfig,
  endpoint: BrokerEndpointPlan,
): string[] {
  const args = [
    '--root',
    config.instanceDirectory,
    '--username',
    config.username,
    '--database',
    config.database,
  ];
  if (endpoint.kind === 'unix') {
    args.push('--socket', endpoint.socket, '--control-socket', endpoint.controlSocket);
  } else {
    args.push('--listen', endpoint.listen, '--control-listen', endpoint.controlListen);
  }
  if (config.brokerRecoveryTimeoutMs !== undefined)
    args.push('--recovery-timeout-ms', String(config.brokerRecoveryTimeoutMs));
  if (config.brokerMaxPendingHandshakes !== undefined)
    args.push('--max-pending-handshakes', String(config.brokerMaxPendingHandshakes));
  if (config.brokerHandshakeTimeoutMs !== undefined) {
    args.push('--handshake-timeout-ms', String(config.brokerHandshakeTimeoutMs));
  }
  if (config.seed !== undefined)
    args.push(
      '--seed-directory',
      config.seed.directory,
      '--seed-manifest',
      config.seed.manifestPath,
    );
  if (config.icuData !== undefined)
    args.push(
      '--icu-data-directory',
      config.icuData.directory,
      '--icu-data-manifest',
      config.icuData.manifestPath,
    );
  for (const extension of config.extensions) {
    args.push('--extension', extension);
  }
  for (const assignment of startupAssignments(config.startupArgs)) {
    args.push('--startup-guc', assignment);
  }
  return args;
}

function parseBrokerReadyLine(line: string): {
  primary: string;
  control: string;
} {
  if (line.startsWith(ERROR_PREFIX)) {
    throw new Error(`native broker failed to start: ${line.slice(ERROR_PREFIX.length)}`);
  }
  if (!line.startsWith(READY_PREFIX)) {
    throw new Error(`native broker did not print a ready line: ${line}`);
  }
  const parts = line.slice(READY_PREFIX.length).trim().split(/\s+/);
  const primary = parts[0];
  const control = parts[1]?.startsWith('control=') ? parts[1].slice('control='.length) : undefined;
  if (parts.length !== 2 || primary === undefined || control === undefined) {
    throw new Error('native broker ready line did not include primary and control endpoints');
  }
  return { primary, control };
}

async function resolveBrokerExecutable(explicit: string | undefined): Promise<string> {
  if (explicit !== undefined) {
    return requireExecutableFile(explicit, 'brokerExecutable');
  }

  const configured = envVar(OLIPHAUNT_BROKER_ENV);
  if (configured !== undefined && configured.trim().length > 0) {
    if (configured.includes('\0')) {
      throw new Error(`${OLIPHAUNT_BROKER_ENV} must not contain NUL bytes`);
    }
    return requireExecutableFile(configured, OLIPHAUNT_BROKER_ENV);
  }

  for (const candidate of packageAdjacentExecutables('oliphaunt-broker')) {
    if (await isFile(candidate)) {
      return candidate;
    }
  }
  const version = await packageBrokerVersion();
  const target = brokerPackageTarget(platform(), arch());
  const installed = await packageBrokerExecutable(target, version);
  if (installed !== undefined) {
    return installed;
  }
  throw new Error(
    `${target.packageName} ${version} is not installed; reinstall @oliphaunt/ts with optional dependencies enabled`,
  );
}

async function requireExecutableFile(path: string, source: string): Promise<string> {
  if (!(await isFile(path))) {
    throw new Error(`${source} does not point to an existing file: ${path}`);
  }
  return path;
}

function packageAdjacentExecutables(base: string): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  return [
    join(here, base),
    join(here, `${base}.exe`),
    join(here, '..', base),
    join(here, '..', `${base}.exe`),
    resolve(process.cwd(), base),
    resolve(process.cwd(), `${base}.exe`),
  ];
}

type BrokerPackageTarget = {
  id: string;
  packageName: string;
  executableRelativePath: string;
};

async function packageBrokerVersion(): Promise<string> {
  type PackageMetadata = {
    name?: string;
    version?: string;
    oliphaunt?: { brokerVersion?: string };
  };
  const packageJson = JSON.parse(
    await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
  ) as PackageMetadata;
  const version = packageJson.oliphaunt?.brokerVersion;
  if (packageJson.name !== '@oliphaunt/ts' || version === undefined || version.length === 0) {
    throw new Error('@oliphaunt/ts package metadata does not pin brokerVersion');
  }
  return version;
}

function brokerPackageTarget(currentPlatform: string, currentArch: string): BrokerPackageTarget {
  const normalizedPlatform = normalizeBrokerPlatform(currentPlatform);
  const normalizedArch = normalizeBrokerArchitecture(currentArch);
  if (normalizedPlatform === 'darwin' && normalizedArch === 'arm64') {
    return {
      id: 'macos-arm64',
      packageName: '@oliphaunt/broker-darwin-arm64',
      executableRelativePath: 'bin/oliphaunt-broker',
    };
  }
  if (normalizedPlatform === 'linux' && normalizedArch === 'x64') {
    return {
      id: 'linux-x64-gnu',
      packageName: '@oliphaunt/broker-linux-x64-gnu',
      executableRelativePath: 'bin/oliphaunt-broker',
    };
  }
  if (normalizedPlatform === 'linux' && normalizedArch === 'arm64') {
    return {
      id: 'linux-arm64-gnu',
      packageName: '@oliphaunt/broker-linux-arm64-gnu',
      executableRelativePath: 'bin/oliphaunt-broker',
    };
  }
  if (normalizedPlatform === 'windows' && normalizedArch === 'x64') {
    return {
      id: 'windows-x64-msvc',
      packageName: '@oliphaunt/broker-win32-x64-msvc',
      executableRelativePath: 'bin/oliphaunt-broker.exe',
    };
  }
  throw new Error(
    `no oliphaunt-broker package is defined for ${currentPlatform}/${currentArch}; pass brokerExecutable explicitly for this platform`,
  );
}

async function packageBrokerExecutable(
  target: BrokerPackageTarget,
  expectedVersion: string,
): Promise<string | undefined> {
  let packageJsonPath: string;
  try {
    packageJsonPath = require.resolve(`${target.packageName}/package.json`);
  } catch {
    return undefined;
  }
  type BrokerPackageMetadata = {
    name?: string;
    version?: string;
    oliphaunt?: {
      brokerHelper?: string;
      target?: string;
      executableRelativePath?: string;
    };
  };
  const packageJson = JSON.parse(await readFile(packageJsonPath, 'utf8')) as BrokerPackageMetadata;
  if (packageJson.name !== target.packageName) {
    throw new Error(
      `${target.packageName} package metadata has name ${packageJson.name ?? '<missing>'}`,
    );
  }
  if (packageJson.version !== expectedVersion) {
    throw new Error(
      `${target.packageName} version ${packageJson.version ?? '<missing>'} does not match @oliphaunt/ts brokerVersion ${expectedVersion}`,
    );
  }
  if (packageJson.oliphaunt?.brokerHelper !== 'oliphaunt-broker') {
    throw new Error(`${target.packageName} package metadata does not declare oliphaunt-broker`);
  }
  if (packageJson.oliphaunt?.target !== target.id) {
    throw new Error(`${target.packageName} package metadata does not target ${target.id}`);
  }
  const executable = join(
    dirname(packageJsonPath),
    packageJson.oliphaunt.executableRelativePath ?? target.executableRelativePath,
  );
  return requireExecutableFile(executable, `${target.packageName} broker helper`);
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

function startupAssignments(startupArgs: string[]): string[] {
  const assignments: string[] = [];
  for (let i = 0; i < startupArgs.length; i += 2) {
    const assignment = startupArgs[i + 1];
    if (startupArgs[i] === '-c' && assignment !== undefined) {
      assignments.push(assignment);
    }
  }
  return assignments;
}

function asBrokerHandle(handle: RuntimeHandle): BrokerHandle {
  if (handle instanceof BrokerHandle) {
    return handle;
  }
  throw new Error('invalid native broker handle');
}

function normalizeBrokerPlatform(value: string): string {
  switch (value) {
    case 'darwin':
    case 'macos':
      return 'darwin';
    case 'win32':
    case 'windows':
      return 'windows';
    default:
      return value;
  }
}

function normalizeBrokerArchitecture(value: string): string {
  switch (value) {
    case 'arm64':
    case 'aarch64':
      return 'arm64';
    case 'x64':
    case 'x86_64':
      return 'x64';
    default:
      return value;
  }
}
