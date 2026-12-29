import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseTagRefs } from './git-tag-state.mts';

function pairs(file) {
  const fields = readFileSync(file, 'utf8').split('\0');
  fields.pop();
  const result = new Map();
  for (let index = 0; index < fields.length; index += 2)
    result.set(fields[index], fields[index + 1]);
  return result;
}
function history(root) {
  const directory = process.env.OLIPHAUNT_PRODUCT_HISTORY;
  if (!directory) throw new Error('run through with-product-history.sh');
  const [source, ref, commit] = readFileSync(path.join(directory, 'context'), 'utf8').split('\0');
  if (source !== realpathSync(root))
    throw new Error('product history belongs to another repository');
  return { directory, ref, commit };
}
function pinnedCommit(directory, ref) {
  const tags = parseTagRefs(readFileSync(path.join(directory, 'tag-refs'), 'utf8'));
  const prefixes = readInventory(path.join(directory, 'prefixes'));
  for (const [name, sha] of tags) {
    const tag = name.slice('refs/tags/'.length);
    if (
      !prefixes.some(
        (prefix) => tag.startsWith(prefix) && /^\d+\.\d+\.\d+$/u.test(tag.slice(prefix.length)),
      )
    )
      continue;
    const commit = tags.get(name + '^{}') ?? sha;
    if (ref === tag || ref === name || ref === commit) return commit;
  }
  throw new Error('product history does not include ref ' + ref);
}
export function historyCommit(root, ref, { check = true } = {}) {
  const { directory } = history(root);
  const refs = pairs(path.join(directory, 'refs'));
  const key = refs.has(ref) ? ref : `refs/tags/${ref}`;
  if (!refs.has(key)) return pinnedCommit(directory, ref);
  const commit = refs.get(key);
  if (!commit && check) throw new Error('could not resolve product ref ' + ref);
  return commit || null;
}
function atHead(root, ref) {
  const state = history(root);
  if (historyCommit(root, ref) !== state.commit)
    throw new Error('product history belongs to another head');
  return state.directory;
}
export function historyLatestTag(root, prefix, head) {
  const tags = pairs(path.join(atHead(root, head), 'latest'));
  if (!tags.has(prefix)) throw new Error('product history does not include tag prefix ' + prefix);
  return tags.get(prefix);
}
export function historyChanges(root, base, head) {
  const directory = atHead(root, head);
  return readFileSync(path.join(directory, 'changes', historyCommit(root, base)), 'utf8')
    .split('\0')
    .filter(Boolean);
}
function safePath(file) {
  if (
    path.isAbsolute(file) ||
    file.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error('unsafe historical product path ' + file);
  return file;
}

function packagePaths(config) {
  const result = new Map();
  for (const [directory, entry] of Object.entries(config.packages ?? {})) {
    if (directory !== '.') safePath(directory);
    if (typeof entry.component !== 'string' || !entry.component)
      throw new Error('historical release package has no component: ' + directory);
    if (result.has(entry.component))
      throw new Error('duplicate historical release component: ' + entry.component);
    result.set(entry.component, directory);
  }
  return result;
}

function mappedPath(directory, stage, file) {
  const current = packagePaths(
    JSON.parse(readFileSync(path.join(directory, 'current-config'), 'utf8')),
  );
  const owner = [...current]
    .sort((a, b) => b[1].length - a[1].length)
    .find(([, folder]) => folder === '.' || file === folder || file.startsWith(folder + '/'));
  if (!owner) return file;
  const configFile = path.join(stage, 'blobs', 'release-please-config.json');
  if (!existsSync(configFile)) throw new Error('missing historical release-please-config.json');
  const old = packagePaths(JSON.parse(readFileSync(configFile, 'utf8'))).get(owner[0]);
  if (old === undefined) return null;
  const suffix = owner[1] === '.' ? file : file.slice(owner[1].length).replace(/^\//u, '');
  return old === '.' ? suffix : suffix ? old + '/' + suffix : old;
}

export function historyManifest(root, ref) {
  const { directory } = history(root);
  const stage = path.join(directory, 'trees', historyCommit(root, ref));
  const manifest = JSON.parse(historyFile(root, ref, '.release-please-manifest.json'));
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
    throw new Error('invalid historical release manifest');
  const current = packagePaths(
    JSON.parse(readFileSync(path.join(directory, 'current-config'), 'utf8')),
  );
  if (current.size === 0) return manifest;
  const configFile = path.join(stage, 'blobs', 'release-please-config.json');
  if (!existsSync(configFile)) throw new Error('missing historical release-please-config.json');
  const old = packagePaths(JSON.parse(readFileSync(configFile, 'utf8')));
  return Object.fromEntries(
    [...current].flatMap(([component, folder]) =>
      old.has(component) ? [[folder, manifest[old.get(component)]]] : [],
    ),
  );
}

export function historyFile(root, ref, file) {
  safePath(file);
  const { directory } = history(root);
  const commit = historyCommit(root, ref);
  const stage = path.join(directory, 'trees', commit);
  // A transitive pin has no eager tree. Read by frozen SHA, preserving the
  // component mapping even when the package has since moved.
  const lazy = !existsSync(path.join(stage, 'files'));
  const blobs = path.join(stage, 'blobs');
  if (lazy && !existsSync(path.join(blobs, 'release-please-config.json')))
    snapshotBlobs(root, commit, ['release-please-config.json'], blobs);
  const mapped =
    file === 'release-please-config.json' || file === '.release-please-manifest.json'
      ? file
      : mappedPath(directory, stage, file);
  if (mapped === null) return null;
  const location = path.join(blobs, safePath(mapped));
  if (lazy && !existsSync(location))
    snapshotBlobs(root, commit, [mapped], blobs, { optional: true });
  if (mapped !== file && !existsSync(location))
    throw new Error(`missing historical product file ${mapped} (current path ${file})`);
  return existsSync(location) ? readFileSync(location, 'utf8') : null;
}
export function historyAncestor(root, commit, head) {
  return readFileSync(path.join(atHead(root, head), 'ancestors'), 'utf8')
    .split('\n')
    .includes(commit);
}

function readInventory(file) {
  const data = readFileSync(file, 'utf8');
  if (data && !data.endsWith('\0')) throw new Error('incomplete path inventory ' + file);
  return data.split('\0').filter(Boolean);
}

// Preserve Git's exact blob bytes (including symlink text) without running
// checkout filters, or starting git, dirname and mkdir for every file.
function snapshotBlobs(repo, commit, paths, destination, { optional = false } = {}) {
  const files = paths.map(safePath);
  if (!files.length) return;
  const result = Bun.spawnSync(['git', 'cat-file', '--batch', '-z', '--buffer'], {
    cwd: repo,
    stdin: Buffer.from(files.map((file) => `${commit}:${file}\0`).join('')),
    stdout: 'pipe',
    stderr: 'inherit',
  });
  if (!result.success) throw new Error('could not read historical blobs for ' + commit);
  // -z delimits requests, not responses. Git frames each blob with its
  // byte count and terminates both the header and the content with LF.
  const data = result.stdout;
  let offset = 0;
  for (const file of files) {
    const newline = data.indexOf(10, offset);
    if (newline < 0) throw new Error(`missing Git response for ${commit}:${file}`);
    const header = data.toString('utf8', offset, newline);
    if (optional && header === commit + ':' + file + ' missing') {
      offset = newline + 1;
      continue;
    }
    const blob = /^[0-9a-f]+ blob ([0-9]+)$/u.exec(header);
    if (!blob) throw new Error(`invalid or missing historical blob ${commit}:${file}`);
    const end = newline + 1 + Number(blob[1]);
    if (data[end] !== 10) throw new Error(`truncated Git response for ${commit}:${file}`);
    const target = path.join(destination, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, data.subarray(newline + 1, end));
    offset = end + 1;
  }
  if (offset !== data.length) throw new Error('unexpected trailing Git output');
}

if (import.meta.main) {
  const [mode, repo, ref, inventory, destination, priorFiles] = process.argv.slice(2);
  if (!repo) throw new Error('missing historical source repository');
  if (mode === 'blobs') {
    const prior = priorFiles ? new Set(readInventory(priorFiles)) : null;
    const files = readInventory(inventory).filter((file) => !prior || prior.has(file));
    snapshotBlobs(repo, ref, files, destination);
    process.exit(0);
  }
  const directory = process.env.OLIPHAUNT_PRODUCT_HISTORY;
  if (!directory) throw new Error('missing product history destination');
  if (mode === 'files') {
    const wanted = new Set(readInventory(path.join(directory, 'wanted-files')));
    for (const commit of readdirSync(path.join(directory, 'trees'))) {
      const stage = path.join(directory, 'trees', commit);
      const selected = new Set(
        [...wanted].flatMap((file) => {
          const mapped =
            file === 'release-please-config.json' || file === '.release-please-manifest.json'
              ? file
              : mappedPath(directory, stage, file);
          return mapped === null ? [] : [mapped];
        }),
      );
      const files = readInventory(path.join(stage, 'files')).filter((file) => selected.has(file));
      snapshotBlobs(repo, commit, files, path.join(stage, 'blobs'));
    }
  } else
    throw new Error(
      'usage: release-history.mts files REPO | blobs REPO COMMIT INVENTORY DEST [PRIOR_FILES]',
    );
}
