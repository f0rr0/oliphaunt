import { extendedQuery, toUint8Array, type RetainInput } from './query.js';

// BEGIN uses extended-query framing. Derive its fixed packet size from the encoder.
const TRANSACTION_BEGIN_REQUEST_BYTES = extendedQuery('BEGIN', []).byteLength;

// Active work stays charged until its owner's closure settles, including cleanup.
const DEFAULT_MAX_PENDING_OPERATIONS = 64;
// Retention watermark: one larger operation is allowed when admission is empty.
const DEFAULT_HIGH_WATER_MARK_BYTES = 128 * 1024 * 1024;

/** The owner rejected this call before submission. Previously admitted work continues. */
export class OperationQueueFullError extends Error {
  readonly code = 'OLIPHAUNT_QUEUE_FULL';
  readonly execution = 'not-started';

  constructor() {
    super('Oliphaunt operation queue is full; wait for pending work to finish');
    this.name = 'OperationQueueFullError';
  }
}

/** Pending preparation, queued and executing work for one database owner. */
export type AdmissionLimits = Readonly<{
  maxPendingOperations: number;
  /** Conservative retained input allowance; a larger operation runs alone. */
  highWaterMarkBytes: number;
}>;

/** Snapshot before loading resources or publishing an owner. Both fields are required. */
export function normalizeAdmissionLimits(
  value: AdmissionLimits | undefined,
): AdmissionLimits | undefined {
  if (value === undefined) return undefined;
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => key !== 'maxPendingOperations' && key !== 'highWaterMarkBytes')
  ) {
    throw new TypeError('admission requires maxPendingOperations and highWaterMarkBytes');
  }
  const { maxPendingOperations, highWaterMarkBytes } = value;
  if (
    !Number.isSafeInteger(maxPendingOperations) ||
    maxPendingOperations <= 0 ||
    !Number.isSafeInteger(highWaterMarkBytes) ||
    highWaterMarkBytes <= 0
  ) {
    throw new RangeError('admission limits must be positive safe integers');
  }
  return Object.freeze({ maxPendingOperations, highWaterMarkBytes });
}

/** Internal accounting only; execution order and deadlines belong to each SDK. */
export class OperationBudget {
  #count = 0;
  #bytes = 0;
  readonly #limits: AdmissionLimits;

  constructor(limits?: AdmissionLimits) {
    this.#limits = normalizeAdmissionLimits(limits) ?? {
      maxPendingOperations: DEFAULT_MAX_PENDING_OPERATIONS,
      highWaterMarkBytes: DEFAULT_HIGH_WATER_MARK_BYTES,
    };
  }

  /** BEGIN needs ordinary capacity. The callback holds a lease and can reuse its slot. */
  admitBegin<T>(
    enter: (release: () => void) => Promise<T>,
    ownerTail?: () => Promise<unknown>,
  ): Promise<T> {
    return this.admit((retain, release) => {
      retain(TRANSACTION_BEGIN_REQUEST_BYTES);
      return enter(release);
    }, ownerTail);
  }

  admit<T>(
    prepare: (retain: RetainInput, release: () => void) => Promise<T>,
    ownerTail?: () => Promise<unknown>,
  ): Promise<T> {
    if (
      this.#count >= this.#limits.maxPendingOperations ||
      this.#bytes >= this.#limits.highWaterMarkBytes
    ) {
      throw new OperationQueueFullError();
    }
    this.#count++;
    let retained = 0;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.#count--;
      this.#bytes -= retained;
    };
    try {
      const operation = prepare((bytes, mode) => {
        if (!Number.isSafeInteger(bytes) || bytes < 0)
          throw new RangeError('invalid retained byte count');
        // A finished packet can replace the temporary snapshots used to build it.
        const delta = mode === 'replace' ? bytes - retained : bytes;
        // One large operation retains its existing input limit and runs alone.
        if (this.#count > 1 && delta > this.#limits.highWaterMarkBytes - this.#bytes) {
          throw new OperationQueueFullError();
        }
        if (!Number.isSafeInteger(this.#bytes + delta))
          throw new RangeError('retained byte count exceeds safe integer range');
        retained += delta;
        this.#bytes += delta;
      }, release);
      // Observe the same promise as the transaction drain. A new promise here
      // would independently reject for an unawaited, already-tracked failure.
      // Only callers with early expiry need a separate owner completion signal.
      void (ownerTail?.() ?? operation).then(release, release);
      return operation;
    } catch (error) {
      release();
      throw error;
    }
  }
}

export function snapshotProtocolInput(
  input: Parameters<typeof toUint8Array>[0],
  retain?: (bytes: number) => void,
): Uint8Array {
  if (Array.isArray(input)) {
    // Iteration can yield more than the reserved length, including via index getters.
    const length = input.length;
    retain?.(length);
    const copy = new Uint8Array(length);
    for (let index = 0; index < length; index++) copy[index] = input[index]!;
    return copy;
  }
  if (!ArrayBuffer.isView(input) && !(input instanceof ArrayBuffer))
    throw new TypeError('expected an ArrayBuffer, array buffer view or array of bytes');
  const bytes = toUint8Array(input);
  retain?.(bytes.byteLength);
  return bytes.slice();
}
