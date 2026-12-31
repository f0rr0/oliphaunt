import assert from 'node:assert/strict';

// V8 prefixes the native header with the ULEB128 guest length and wire bytes.
export function cacheProfile(cache: Buffer, guest: Buffer): number {
  let length = 0;
  for (let index = 0; index < 10; index++) {
    const byte = cache.readUInt8(index);
    length += (byte & 127) * 2 ** (index * 7);
    if (byte & 128) continue;
    assert.equal(length, guest.length, 'native cache wire length');
    const header = index + 1 + length;
    assert(cache.length - header >= 20, 'missing native cache');
    assert.deepEqual(cache.subarray(index + 1, header), guest, 'native cache guest identity');
    assert.equal(cache.readUInt32LE(header), 0xc0de0689, 'pinned native cache format');
    const mask = cache.readUInt32LE(header + 8);
    assert(mask === 0xe || mask === 0x1000e, 'unsupported Windows CPU profile');
    return mask;
  }
  throw new Error('unterminated native cache wire length');
}

/** Stop the emulated helper only after it explicitly reports its result. */
export async function runCacheProducer(
  command: string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv; timeoutMs?: number },
): Promise<string> {
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    env: options.env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'inherit',
  });
  const reader = child.stdout.getReader();
  // Wine services can inherit stdout. A dead helper must not wait for their EOF.
  const exited = child.exited.finally(() => reader.cancel());
  const decoder = new TextDecoder();
  let log = '';
  let result: number | undefined;
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, options.timeoutMs ?? 900_000);
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      log += decoder.decode(value, { stream: true });
      const completion = /(?:^|\n)producer_exit=(\d+)\n/.exec(log);
      if (completion === null) continue;
      result = Number(completion[1]);
      child.kill('SIGKILL');
      break;
    }
    await exited;
    assert(!timedOut, `cache producer timed out\n${log}`);
    assert(
      result !== undefined && child.signalCode === 'SIGKILL',
      `cache producer exited before supervised completion (${child.exitCode}, ${child.signalCode})\n${log}`,
    );
    assert.equal(result, 0, log);
    return log;
  } finally {
    clearTimeout(timeout);
    child.kill('SIGKILL');
    await exited;
  }
}
