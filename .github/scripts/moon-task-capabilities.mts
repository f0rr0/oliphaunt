import { DESKTOP_TARGETS } from '../../tools/release/release-artifact-targets.mts';

const DISPLAY_WORDS = Object.freeze({
  abi: 'ABI',
  aot: 'AOT',
  api: 'API',
  ci: 'CI',
  e2e: 'E2E',
  icu: 'ICU',
  ios: 'iOS',
  js: 'JavaScript',
  liboliphaunt: 'liboliphaunt',
  macos: 'macOS',
  napi: 'Node-API',
  node: 'Node.js',
  npm: 'npm',
  sdk: 'SDK',
  sql: 'SQL',
  ts: 'TypeScript',
  wasm: 'WebAssembly',
  wasix: 'WASIX',
  xtask: 'xtask',
});
const DISPLAY_PARTS = Object.freeze({
  'extension-artifacts-native': 'Native Extension Artifacts',
  'liboliphaunt-native': 'Native Runtime',
  'liboliphaunt-wasix': 'WASIX Runtime',
  'oliphaunt-rust': 'Rust SDK',
  'oliphaunt-kotlin': 'Kotlin SDK',
  'oliphaunt-swift': 'Swift SDK',
  'oliphaunt-react-native': 'React Native SDK',
  'oliphaunt-wasix-rust': 'WASIX Rust SDK',
  'oliphaunt-wasix-ts': 'WASIX TypeScript SDK',
});

export const MAX_TARGETS_PER_JOB = 4;

function taskTags(task) {
  return new Set(Array.isArray(task?.tags) ? task.tags : []);
}

export function taskDependencies(task) {
  return (Array.isArray(task?.deps) ? task.deps : [])
    .map((dependency) => {
      if (typeof dependency === 'string') return dependency;
      if (dependency && typeof dependency === 'object' && typeof dependency.target === 'string') {
        return dependency.target;
      }
      return '';
    })
    .filter(Boolean);
}

function taskTarget(task) {
  if (typeof task?.target !== 'string' || task.target.length === 0) {
    throw new Error('Moon task capability resolution requires a task target');
  }
  return task.target;
}

export function taskCapabilities(task, taskMap, state = {}) {
  const target = taskTarget(task);
  const memo = state.memo ?? new Map();
  const visiting = state.visiting ?? new Set();
  const cached = memo.get(target);
  if (cached !== undefined) return cached;
  if (visiting.has(target)) {
    throw new Error(`Moon task capability dependency cycle through ${target}`);
  }

  visiting.add(target);
  const tags = taskTags(task);
  const capabilities = {
    requires_rust: tags.has('requires-rust') || tags.has('requires-maintainer-tools'),
    requires_maintainer_tools: tags.has('requires-maintainer-tools'),
    requires_android_sdk: tags.has('requires-android-sdk'),
    requires_apple: tags.has('requires-apple'),
    requires_swift: tags.has('requires-swift'),
    requires_wasmer_llvm: tags.has('requires-wasmer-llvm'),
    requires_workspace: Array.isArray(task.toolchains) && task.toolchains.includes('bun'),
    requires_msvc: tags.has('requires-msvc'),
    requires_wasix_builder: tags.has('requires-wasix-builder'),
  };

  for (const dependency of taskDependencies(task)) {
    const dependencyTask = taskMap.get(dependency);
    if (dependencyTask === undefined) {
      throw new Error(
        `${target} capability dependency ${dependency} is missing from Moon task metadata`,
      );
    }
    const inherited = taskCapabilities(dependencyTask, taskMap, { memo, visiting });
    for (const key of Object.keys(inherited)) capabilities[key] ||= inherited[key];
  }

  visiting.delete(target);
  if (
    [
      capabilities.requires_apple,
      capabilities.requires_msvc,
      capabilities.requires_wasix_builder,
    ].filter(Boolean).length > 1
  ) {
    throw new Error(`${target} requires incompatible runner platforms`);
  }
  Object.freeze(capabilities);
  memo.set(target, capabilities);
  return capabilities;
}

export function matrixTarget(task, upstream, taskMap) {
  return {
    target: taskTarget(task),
    label: taskLabel(taskTarget(task)),
    upstream,
    ...taskCapabilities(task, taskMap),
  };
}

export function taskLabel(target) {
  return target
    .split(':')
    .map(
      (part) =>
        DISPLAY_PARTS[part] ??
        part
          .split('-')
          .map((word) => DISPLAY_WORDS[word] ?? `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`)
          .join(' '),
    )
    .join(' / ');
}

function compareTargets(left, right) {
  return left.target < right.target ? -1 : left.target > right.target ? 1 : 0;
}

// Group and forward the same capability record used by task dependency propagation.
function setupFlags(row) {
  return Object.fromEntries(Object.entries(row).filter(([key]) => key.startsWith('requires_')));
}

function runnerFor(flags) {
  if (flags.requires_msvc) return DESKTOP_TARGETS['windows-x64-msvc'].runner;
  if (flags.requires_apple) return DESKTOP_TARGETS['macos-arm64'].runner;
  return DESKTOP_TARGETS['linux-x64-gnu'].runner;
}

function groupRow(targets) {
  const first = targets[0];
  const projects = [...new Set(targets.map(({ target }) => target.split(':')[0]))];
  return {
    label: projects
      .map((project) => taskLabel(project).replace(/^(?:Oliphaunt|liboliphaunt) /u, ''))
      .join(' + '),
    target_count: targets.length,
    ...setupFlags(first),
    runner: runnerFor(first),
    targets_json: JSON.stringify({
      include: targets.map(({ target, upstream }) => ({ target, upstream })),
    }),
  };
}

export function groupTargets(targets, { maxTargets = MAX_TARGETS_PER_JOB } = {}) {
  if (!Number.isInteger(maxTargets) || maxTargets < 1) {
    throw new Error('target group size must be a positive integer');
  }
  const ordered = [...targets].sort(compareTargets);
  const unique = new Set(ordered.map(({ target }) => target));
  if (unique.size !== ordered.length) {
    throw new Error('target group input contains duplicate Moon targets');
  }

  const byCapabilities = new Map();
  for (const target of ordered) {
    const key =
      Object.entries(setupFlags(target))
        .filter(([, needed]) => needed)
        .map(([name]) => name.slice('requires_'.length))
        .sort()
        .join('-') || 'base';
    byCapabilities.set(key, [...(byCapabilities.get(key) ?? []), target]);
  }
  const groups = [];
  const rows = [];
  for (const [key, targetsWithSameSetup] of byCapabilities) {
    for (let index = 0; index < targetsWithSameSetup.length; index += maxTargets) {
      const batch = targetsWithSameSetup.slice(index, index + maxTargets);
      groups.push(batch);
      rows.push({ ...groupRow(batch), cache_partition: `${key}-${index / maxTargets}` });
    }
  }
  return rows.map((row, index) => {
    if (rows.filter(({ label }) => label === row.label).length === 1) return row;
    // A component may have separate setup profiles or span multiple batches.
    // Name the distinguishing tasks instead of assigning an opaque shard number.
    const tasks = [...new Set(groups[index].map(({ target }) => taskLabel(target.split(':')[1])))];
    return { ...row, label: `${row.label} (${tasks.join(' + ')})` };
  });
}
