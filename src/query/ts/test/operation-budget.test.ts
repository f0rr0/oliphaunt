import { expect, test } from 'bun:test';
import {
  OperationBudget,
  OperationQueueFullError,
  normalizeAdmissionLimits,
  snapshotProtocolInput,
} from '../src/operation-budget.js';
import { binary, describeQuery, planQuery, structuredSimpleQuery, text } from '../src/query.js';

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('count admission precedes copying and releases after the owner settles', async () => {
  const budget = new OperationBudget();
  const owner = latch();
  for (let count = 0; count < 64; count++) {
    budget.admit(
      () => owner.promise,
      () => owner.promise,
    );
  }
  let copied = false;
  expect(() =>
    budget.admit(
      () => {
        copied = true;
        return owner.promise;
      },
      () => owner.promise,
    ),
  ).toThrow(/queue is full/);
  expect(copied).toBe(false);
  owner.resolve();
  await owner.promise;
  await budget.admit(
    () => Promise.resolve(),
    () => Promise.resolve(),
  );
});

test('byte admission includes inferred parameter snapshots and rejects before another copy', async () => {
  const budget = new OperationBudget();
  const owner = latch();
  budget.admit(
    (retain) => {
      retain(128 * 1024 * 1024);
      return owner.promise;
    },
    () => owner.promise,
  );
  const input = Uint8Array.of(1);
  expect(() =>
    budget.admit(
      (retain) => {
        snapshotProtocolInput(input, retain);
        return owner.promise;
      },
      () => owner.promise,
    ),
  ).toThrow(/queue is full/);
  owner.resolve();
  await owner.promise;
  let bytes = 0;
  const plan = planQuery('SELECT $1', [binary(new Uint8Array(1024))], {}, (count) => {
    bytes += count;
  });
  expect(plan.kind).toBe('describe');
  expect(bytes).toBe('SELECT $1'.length * 2 + 8 + 1024 + plan.input.byteLength);
});

test('nested numeric arrays reserve slots before reading values and run alone above the watermark', async () => {
  const budget = new OperationBudget({ maxPendingOperations: 2, highWaterMarkBytes: 2048 });
  const owner = latch();
  budget.admit(
    () => owner.promise,
    () => owner.promise,
  );
  const values = Array(50000).fill(1);
  let reads = 0;
  Object.defineProperty(values, 0, {
    get() {
      reads++;
      return 1;
    },
  });
  const query = () =>
    budget.admit(
      (retain) => {
        planQuery('SELECT $1::int[][]', [[values]], {}, retain);
        return Promise.resolve();
      },
      () => Promise.resolve(),
    );
  expect(query).toThrow(/queue is full/);
  expect(reads).toBe(0);
  owner.resolve();
  await owner.promise;
  await query();
  expect(reads).toBe(1);
});

test.each([
  undefined,
  { maxPendingOperations: 1, highWaterMarkBytes: 8 },
])('deadline rejection retains admission until the queued closure releases its input', async (limits) => {
  const budget = new OperationBudget(limits);
  const owner = latch();
  const expired = new Error('expired before dispatch');
  const rejected = budget.admit(
    (retain) => {
      retain(128 * 1024 * 1024);
      return Promise.reject(expired);
    },
    () => owner.promise,
  );
  await expect(rejected).rejects.toBe(expired);
  expect(() =>
    budget.admit(
      () => Promise.resolve(),
      () => Promise.resolve(),
    ),
  ).toThrow(/queue is full/);
  owner.resolve();
  await owner.promise;
  await budget.admit(
    () => Promise.resolve(),
    () => Promise.resolve(),
  );
});

test('failed preparation releases its reservation and large single requests remain admissible', async () => {
  const budget = new OperationBudget();
  expect(() =>
    budget.admit(
      (retain) => {
        retain(8);
        throw new Error('invalid input');
      },
      () => Promise.resolve(),
    ),
  ).toThrow('invalid input');
  await budget.admit(
    (retain) => {
      retain(129 * 1024 * 1024);
      return Promise.resolve();
    },
    () => Promise.resolve(),
  );
});

test('explicit limits are immutable, complete, and validated before preparation', () => {
  const input = { maxPendingOperations: 2, highWaterMarkBytes: 8 };
  const limits = normalizeAdmissionLimits(input)!;
  input.maxPendingOperations = 99;
  expect(limits.maxPendingOperations).toBe(2);
  expect(Object.isFrozen(limits)).toBe(true);
  for (const value of [
    null,
    {},
    { maxPendingOperations: 1 },
    { maxPendingOperations: 1, highWaterMarkBytes: 0 },
    { maxPendingOperations: 1.5, highWaterMarkBytes: 8 },
    { maxPendingOperations: 1, highWaterMarkBytes: 8, typo: 1 },
  ]) {
    expect(() => normalizeAdmissionLimits(value as never)).toThrow();
  }
});

test('a configured watermark permits an oversized operation only alone, including zero-input work', async () => {
  const budget = new OperationBudget({ maxPendingOperations: 2, highWaterMarkBytes: 8 });
  const owner = latch();
  budget.admit(
    (retain) => {
      retain(9);
      return owner.promise;
    },
    () => owner.promise,
  );
  let prepared = false;
  expect(() =>
    budget.admit(
      () => {
        prepared = true;
        return owner.promise;
      },
      () => owner.promise,
    ),
  ).toThrow(/queue is full/);
  expect(prepared).toBe(false);
  owner.resolve();
  await owner.promise;
  await budget.admit(
    () => Promise.resolve(),
    () => Promise.resolve(),
  );
});

test('byte admission precedes packet encoding and failed preparation releases once', async () => {
  const budget = new OperationBudget({ maxPendingOperations: 3, highWaterMarkBytes: 8 });
  const owner = latch();
  budget.admit(
    (retain) => {
      retain(7);
      return owner.promise;
    },
    () => owner.promise,
  );
  let read = false;
  const oids = [23];
  Object.defineProperty(oids, 0, {
    get() {
      read = true;
      return 23;
    },
  });
  expect(() =>
    budget.admit(
      (retain) => {
        describeQuery('SELECT $1', oids, retain);
        return owner.promise;
      },
      () => owner.promise,
    ),
  ).toThrow(OperationQueueFullError);
  expect(read).toBe(false);
  // A failed reservation did not consume another slot or byte.
  budget.admit(
    (retain) => {
      retain(1);
      return owner.promise;
    },
    () => owner.promise,
  );
  owner.resolve();
  await owner.promise;
  await budget.admit(
    () => Promise.resolve(),
    () => Promise.resolve(),
  );
});

test('raw inputs and OIDs copy exactly the reserved indices, independent of iteration', () => {
  const input = [23];
  Object.defineProperty(input, '0', {
    get() {
      input.push(24);
      return 23;
    },
  });
  let charge = 0;
  expect(
    snapshotProtocolInput(input, (bytes) => {
      charge += bytes;
    }),
  ).toEqual(Uint8Array.of(23));
  expect(charge).toBe(1);
  const altered = [23];
  Object.defineProperty(altered, Symbol.iterator, { value: () => [99, 100][Symbol.iterator]() });
  expect(snapshotProtocolInput(altered)).toEqual(Uint8Array.of(23));
  expect(describeQuery('select $1', altered)).toEqual(describeQuery('select $1', [23]));
});

test('a later reservation cannot revoke an earlier inferred operation at Bind', async () => {
  const budget = new OperationBudget({ maxPendingOperations: 3, highWaterMarkBytes: 2048 });
  const owner = latch();
  const first = budget.admit(
    (retain) => {
      const plan = planQuery(
        'insert into x values (cardinality($1::int[]))',
        [Array(180).fill(1)],
        {},
        retain,
      );
      if (plan.kind !== 'describe') throw new Error('expected type inference');
      return owner.promise.then(() => plan.bind([1007]));
    },
    () => owner.promise,
  );
  const second = budget.admit(
    (retain) => {
      const plan = planQuery('insert into x values (2)', [], {}, retain);
      return owner.promise.then(() => plan.input);
    },
    () => owner.promise,
  );
  owner.resolve();
  expect((await first).length).toBeGreaterThan(0);
  expect((await second).length).toBeGreaterThan(0);
});

test('queued complete packets replace their preparation allowance and use exact UTF-8 lengths', async () => {
  const sql = 'select $1 /* ascii é 漢 😀 \ud800 */';
  const parameters = [text('κόσμος', 25)];
  const size = planQuery(sql, parameters).input.length;
  const other = structuredSimpleQuery(sql).length;
  const budget = new OperationBudget({ maxPendingOperations: 3, highWaterMarkBytes: size + other });
  const owner = latch();
  const first = budget.admit(
    (retain) => {
      planQuery(sql, parameters, {}, retain);
      return owner.promise;
    },
    () => owner.promise,
  );
  const second = budget.admit(
    (retain) => {
      structuredSimpleQuery(sql, retain);
      return owner.promise;
    },
    () => owner.promise,
  );
  expect(() =>
    budget.admit(
      () => owner.promise,
      () => owner.promise,
    ),
  ).toThrow(OperationQueueFullError);
  owner.resolve();
  await Promise.all([first, second]);
});

test('explicit admission releases before a sequential caller continues on success or owner error', async () => {
  const budget = new OperationBudget({ maxPendingOperations: 1, highWaterMarkBytes: 8 });
  for (const fail of [false, true, false]) {
    const result = fail ? Promise.reject(new Error('owner failed')) : Promise.resolve();
    const operation = budget.admit(() => result);
    expect(operation).toBe(result);
    if (fail) await expect(operation).rejects.toThrow('owner failed');
    else await operation;
  }
});

test('BEGIN reservation releases before callback work and owner-tail cleanup releases only once', async () => {
  const budget = new OperationBudget({ maxPendingOperations: 1, highWaterMarkBytes: 8 });
  const lease = latch();
  const callbackOwner = latch();
  await budget.admit(
    (retain, release) => {
      retain(9);
      release();
      release();
      return Promise.resolve();
    },
    () => lease.promise,
  );
  const callback = budget.admit(
    () => callbackOwner.promise,
    () => callbackOwner.promise,
  );
  lease.resolve();
  await lease.promise;
  expect(() =>
    budget.admit(
      () => Promise.resolve(),
      () => Promise.resolve(),
    ),
  ).toThrow(/queue is full/);
  callbackOwner.resolve();
  await callback;
  await budget.admit(
    () => Promise.resolve(),
    () => Promise.resolve(),
  );
});
