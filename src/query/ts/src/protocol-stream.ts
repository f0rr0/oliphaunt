type ProtocolChunkCallback = (chunk: Uint8Array) => undefined;

type ProtocolChunkConsumer = {
  callback: ProtocolChunkCallback;
  failure?: { error: unknown };
};

/** Validate during admission. Each adapter still owns transport recovery. */
export function synchronousProtocolChunkConsumer(
  callback: ProtocolChunkCallback,
  enter: () => void,
  leave: () => void,
): ProtocolChunkConsumer {
  if (typeof callback !== 'function')
    throw new TypeError('raw protocol stream callback must be a function');
  const consumer: ProtocolChunkConsumer = {
    callback(chunk) {
      enter();
      try {
        const result = (callback as (chunk: Uint8Array) => unknown)(chunk);
        if (!isThenable(result)) return;
        // The returned task cannot participate in synchronous backpressure.
        // Mark its rejection handled before failing deterministically.
        void Promise.resolve(result).catch(() => undefined);
        throw new TypeError(
          'raw protocol stream callback must complete synchronously and must not return a Promise or thenable',
        );
      } catch (error) {
        consumer.failure ??= { error };
        throw error;
      } finally {
        leave();
      }
    },
  };
  return consumer;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    ((typeof value === 'object' && value !== null) || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}
