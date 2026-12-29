import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { releaseCompatibilityReader } from './check_release_versions.mts';
import { parseTagCommits, parseTagRefs } from './git-tag-state.mts';
import { compatibilityVersionValue, productVersionTransitionStatus } from './release-graph.mts';
import { historyCommit, historyFile, historyManifest } from './release-history.mts';

const [mode, repo] = process.argv.slice(2);
if (mode === 'prepare') {
  const alpha = {
    path: 'red',
    tag_prefix: 'alpha-v',
    version: '1.1.0',
    version_files: ['red/VERSION'],
    compatibility_versions: {
      runtime: { path: 'red/PIN', parser: 'raw', source_product: 'beta' },
      introduced: { path: 'red/NEW_PIN', parser: 'raw', source_product: 'beta' },
    },
  };
  const graph = {
    products: {
      alpha,
      addon: { path: 'addon', tag_prefix: 'addon-v', version: '0.6.0' },
      beta: {
        path: 'blue',
        tag_prefix: 'beta-v',
        version: '8.0.0',
        version_files: ['blue/VERSION'],
      },
    },
  };

  writeFileSync(path.join(repo, 'graph.json'), JSON.stringify(graph));
} else if (mode === 'assert') {
  const root = repo;
  const config = JSON.parse(readFileSync(path.join(repo, 'graph.json'), 'utf8')).products.alpha;
  assert.equal(historyCommit(root, 'beta-v7.0.0'), historyCommit(root, 'refs/tags/beta-v7.0.0'));
  const frozen = parseTagRefs(readFileSync(path.join(repo, 'tag-refs'), 'utf8')).get(
    'refs/tags/beta-v8.0.0',
  );
  for (const ref of ['beta-v8.0.0', 'refs/tags/beta-v8.0.0', frozen]) {
    assert.equal(historyCommit(root, ref), frozen);
    assert.equal(historyFile(root, ref, 'blue/VERSION'), '8.0.0');
  }
  // This annotated tag is reached only through a published consumer.
  assert.equal(historyFile(root, 'addon-v0.5.0', 'blue/VERSION'), '7.0.0');
  assert.deepEqual(historyManifest(root, 'addon-v0.5.0'), { red: '1.0.0', blue: '7.0.0' });
  assert.throws(() => historyFile(root, 'addon-v0.4.0', 'blue/VERSION'), /does not include ref/);
  const tags = {
    refs: parseTagRefs(readFileSync(path.join(repo, 'tag-refs'), 'utf8')),
    commits: parseTagCommits(readFileSync(path.join(repo, 'tag-commits'), 'utf8')),
  };
  const read = releaseCompatibilityReader(tags, (_product, _source, _prefix, { ref }) =>
    ref === null ? 'workspace' : historyFile(root, ref, 'blue/VERSION'),
  );
  const pin = (ref) => read('addon', 'beta', 'fixture', { ref });
  const pinned = historyFile(root, 'alpha-v1.0.0', 'red/PIN');
  assert.equal(pin('addon-v' + pinned), '7.0.0');
  assert.equal(pin('addon-v0.6.0'), '8.0.0');
  assert.equal(pin(null), 'workspace');
  assert.throws(() => pin('addon-v0.4.0'), /missing compatibility commit/);
  assert.equal(historyFile(root, 'beta-v7.0.0', 'blue/VERSION'), '7.0.0');
  assert.equal(historyFile(root, 'alpha-v1.0.0', 'red/VERSION'), '1.0.0');
  assert.deepEqual(historyManifest(root, 'alpha-v1.0.0'), { red: '1.0.0', blue: '8.0.0' });
  assert.equal(
    compatibilityVersionValue(
      { path: 'red/PIN', parser: 'raw' },
      { root, ref: 'alpha-v1.0.0', missingValue: '0.6.0' },
    ),
    '0.5.0',
  );
  productVersionTransitionStatus('alpha', config, 'alpha-v1.0.0', 'HEAD', { root });
  assert.throws(
    () =>
      compatibilityVersionValue(
        { path: 'red/NEW_PIN', parser: 'raw' },
        { root, ref: 'alpha-v1.0.0', missingValue: '0.6.0' },
      ),
    /missing historical product file/,
  );
} else throw Error('expected prepare or assert');
