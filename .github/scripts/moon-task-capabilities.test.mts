import { describe, test } from 'bun:test';
import { strict as assert } from 'node:assert';

import {
  groupTargets,
  matrixTarget,
  taskCapabilities,
  taskLabel,
} from './moon-task-capabilities.mts';

function tasks(...entries) {
  return new Map(entries.map((task) => [task.target, task]));
}

describe('Moon task capabilities', () => {
  test('renders human-readable task labels', () => {
    assert.equal(
      taskLabel('oliphaunt-wasix-napi:format-check'),
      'Oliphaunt WASIX Node-API / Format Check',
    );
    assert.equal(taskLabel('extension-artifacts-native:test'), 'Native Extension Artifacts / Test');
  });

  test('propagates capabilities through dependencies and makes maintainer tools imply Rust', () => {
    const taskMap = tasks(
      {
        target: 'repo:leaf',
        tags: ['requires-maintainer-tools', 'requires-wasmer-llvm', 'requires-swift'],
        toolchains: ['bun'],
      },
      { target: 'repo:middle', tags: ['requires-android-sdk'], deps: [{ target: 'repo:leaf' }] },
      { target: 'repo:root', tags: [], deps: ['repo:middle'] },
    );

    assert.deepEqual(taskCapabilities(taskMap.get('repo:root'), taskMap), {
      requires_rust: true,
      requires_maintainer_tools: true,
      requires_android_sdk: true,
      requires_apple: false,
      requires_swift: true,
      requires_wasmer_llvm: true,
      requires_workspace: true,
      requires_msvc: false,
      requires_wasix_builder: false,
    });
  });

  test('keeps host-specific dependency chains on compatible runners', () => {
    const map = tasks(
      { target: 'tools:win', tags: ['requires-msvc'] },
      { target: 'tools:link', deps: ['tools:win'] },
      { target: 'tools:builder', tags: ['requires-wasix-builder'] },
      { target: 'tools:plain' },
    );
    const rows = groupTargets([...map.values()].map((task) => matrixTarget(task, 'deep', map)));
    assert.equal(rows.length, 3);
    const windows = rows.find((row) => row.requires_msvc);
    assert.match(windows.runner, /^windows-/u);
    assert.equal(windows.target_count, 2);
    assert.match(rows.find((row) => row.requires_wasix_builder).runner, /^ubuntu-/u);
    assert.throws(
      () => taskCapabilities({ target: 'tools:mixed', deps: ['tools:win', 'tools:builder'] }, map),
      /incompatible runner/u,
    );
  });

  test('fails closed for incomplete or cyclic dependency metadata', () => {
    const incomplete = tasks({ target: 'repo:root', deps: ['repo:missing'] });
    assert.throws(() => taskCapabilities(incomplete.get('repo:root'), incomplete), /repo:missing/u);

    const cyclic = tasks(
      { target: 'repo:first', deps: ['repo:second'] },
      { target: 'repo:second', deps: ['repo:first'] },
    );
    assert.throws(() => taskCapabilities(cyclic.get('repo:first'), cyclic), /dependency cycle/u);
  });

  test('creates bounded groups with one setup profile per job', () => {
    const taskMap = tasks(
      ...Array.from({ length: 9 }, (_, index) => ({ target: `plain:${index}`, tags: [] })),
      { target: 'rust:first', tags: ['requires-rust'] },
      { target: 'rust:second', tags: ['requires-rust'] },
      { target: 'android:check', tags: ['requires-android-sdk'] },
      { target: 'apple:check', tags: ['requires-apple'] },
      { target: 'workspace:check', tags: [], toolchains: ['bun'] },
      { target: 'aot:check', tags: ['requires-wasmer-llvm'] },
    );
    const targets = [...taskMap.values()].map((task) => matrixTarget(task, 'deep', taskMap));
    const groups = groupTargets(targets, { maxTargets: 4 });

    assert.deepEqual(
      groups.map(({ target_count }) => target_count),
      [1, 1, 1, 4, 4, 1, 2, 1],
    );
    assert.equal(groups[3].label, 'Plain (0 + 1 + 2 + 3)');
    assert.equal(groups[6].label, 'Rust');
    assert.equal(groups.filter(({ requires_rust }) => requires_rust).length, 1);
    assert.equal(groups.filter(({ requires_android_sdk }) => requires_android_sdk).length, 1);
    assert.equal(groups.filter(({ requires_apple }) => requires_apple).length, 1);
    assert.equal(groups.filter(({ requires_workspace }) => requires_workspace).length, 1);
    assert.equal(groups.filter(({ requires_wasmer_llvm }) => requires_wasmer_llvm).length, 1);
    assert.equal(groups.find(({ requires_apple }) => requires_apple).runner, 'macos-26');
    const selected = groups.flatMap(({ targets_json }) =>
      JSON.parse(targets_json).include.map(({ target }) => target),
    );
    assert.deepEqual(selected.sort(), [...taskMap.keys()].sort());
  });

  test('names grouped components and distinguishes their task batches without setup labels', () => {
    const taskMap = tasks(
      { target: 'liboliphaunt-native:test' },
      { target: 'liboliphaunt-wasix:test' },
      { target: 'oliphaunt-kotlin:format-check', tags: ['requires-android-sdk'] },
      { target: 'oliphaunt-kotlin:lint', tags: ['requires-android-sdk', 'requires-rust'] },
    );
    const targets = [...taskMap.values()].map((task) => matrixTarget(task, 'deep', taskMap));
    const labels = (rows) => groupTargets(rows).map(({ label }) => label);
    assert.deepEqual(labels(targets), [
      'Native Runtime + WASIX Runtime',
      'Kotlin SDK (Format Check)',
      'Kotlin SDK (Lint)',
    ]);
    assert.deepEqual(labels([...targets].reverse()), labels(targets));
    assert.equal(new Set(labels(targets)).size, labels(targets).length);
  });

  test('keeps cache partitions stable across unrelated groups and separates batch writers', () => {
    const taskMap = tasks(
      { target: 'a:check' },
      { target: 'rust:first', tags: ['requires-rust'] },
      { target: 'rust:second', tags: ['requires-rust'] },
    );
    const targets = [...taskMap.values()].map((task) => matrixTarget(task, 'deep', taskMap));
    const rustOnly = groupTargets(targets.slice(1), { maxTargets: 1 });
    const withUnrelated = groupTargets(targets, { maxTargets: 1 }).filter(
      ({ requires_rust }) => requires_rust,
    );
    assert.deepEqual(
      withUnrelated.map(({ cache_partition }) => cache_partition),
      rustOnly.map(({ cache_partition }) => cache_partition),
    );
    assert.equal(new Set(withUnrelated.map(({ cache_partition }) => cache_partition)).size, 2);
  });

  test('rejects duplicate targets and invalid shard limits', () => {
    const row = {
      target: 'repo:check',
      upstream: 'deep',
      requires_rust: false,
      requires_maintainer_tools: false,
      requires_android_sdk: false,
      requires_apple: false,
      requires_wasmer_llvm: false,
      requires_workspace: false,
    };
    assert.throws(() => groupTargets([row, row]), /duplicate/u);
    assert.throws(() => groupTargets([row], { maxTargets: 0 }), /positive integer/u);
  });
});
