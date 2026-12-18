#!/usr/bin/env bun
import { afterAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';

import { createDeterministicTar } from '../../../../../tools/packaging/cargo-source-package.mts';
import {
  canonicalGzipSync,
  extractPortableArchiveTree,
} from '../../../../../tools/packaging/portable-archive.mts';
import {
  currentProductVersionSync,
  extensionRegistryPackageTargetSets,
  extensionReleaseVersion,
} from '../../../../../tools/release/release-artifact-targets.mts';
import { canonicalWasixAotMetadata } from '../../../../wasix/runtime/tools/wasix-aot-manifest.mts';
import {
  extensionNpmPackageForProduct,
  extensionNpmWasixPackageForProduct,
  extensionRegistryPackageEntries,
} from './extension-registry-packages.mts';
import {
  stageExtensionNpmPackagesForTargets,
  stageExtensionWasixNpmPackages,
  writeWasixExtensionAotNpmPackage,
} from './package-extension-release-carriers.mts';

const ROOT = path.resolve(import.meta.dir, '../../../../..');
const directories = [];
const hostFixtures = process.env.OLIPHAUNT_EXTENSION_NODE_FIXTURES;

import { inspectDescriptor } from './testdata/inspect-wasix-descriptor.mts';

afterAll(() => {
  if (hostFixtures) return;
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

function temporaryRoot(name) {
  const root = mkdtempSync(path.join(hostFixtures || os.tmpdir(), name));
  directories.push(root);
  return root;
}

function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function deterministicTar(stage, archiveRoot) {
  return createDeterministicTar(stage, archiveRoot, {
    fail(message) {
      throw new Error(message);
    },
    fixedFileMode: 0o644,
  });
}

function portableExtensionBytes(root, sqlName) {
  const stage = path.join(root, 'portable-members', sqlName);
  const control = path.join(stage, 'postgresql', 'extension', `${sqlName}.control`);
  mkdirSync(path.dirname(control), { recursive: true });
  writeFileSync(control, `comment = '${sqlName} fixture'\ndefault_version = '1.0'\n`);
  return zstdCompressSync(deterministicTar(stage, 'share'));
}

function compatibility() {
  return {
    extensionRuntimeContract: 'src/extensions/contracts/contract.toml',
    nativeRuntimeProduct: 'liboliphaunt-native',
    nativeRuntimeVersion: currentProductVersionSync(
      'liboliphaunt-native',
      'extension-wasix-npm-packages.test',
    ),
    postgresMajor: '18',
    wasixRuntimeProduct: 'liboliphaunt-wasix',
    wasixRuntimeVersion: currentProductVersionSync(
      'liboliphaunt-wasix',
      'extension-wasix-npm-packages.test',
    ),
  };
}

function wasixInstall(sqlName, dependencies = []) {
  return {
    schema: 'oliphaunt-wasix-extension-install-v1',
    name: sqlName,
    nativeModule: null,
    nativeModules: [],
    coreExportsRequired: [],
    dependencies,
    loadOrder: [],
    lifecycle: {
      createExtension: true,
      createSchema: 'pg_catalog',
      loadSql: [],
      postCreateSql: [],
      startupConfig: [],
      preloadRequired: false,
      restartRequired: false,
      sharedMemoryRequired: false,
    },
    installedFiles: [`share/postgresql/extension/${sqlName}.control`],
    unresolvedImports: [],
  };
}

function inventory(sqlName, dependencies = []) {
  return {
    sqlName,
    createsExtension: true,
    nativeModuleStem: null,
    sqlMembers: [sqlName],
    nativeModuleStems: [],
    dependencies,
    dataFiles: [],
    extensionSqlFileNames: [`${sqlName}.control`],
    extensionSqlFilePrefixes: [sqlName],
    sharedPreloadLibraries: [],
  };
}

function singletonFixture(root, { dependencies = ['plpgsql'] } = {}) {
  const product = 'oliphaunt-extension-pgtap';
  const version = '9.8.7';
  const sqlName = 'pgtap';
  const extensionRoot = path.join(root, product);
  const releaseAssets = path.join(extensionRoot, 'release-assets');
  const name = `${product}-${version}-wasix-portable.tar.zst`;
  const archive = path.join(releaseAssets, name);
  const bytes = portableExtensionBytes(root, sqlName);
  mkdirSync(releaseAssets, { recursive: true });
  writeFileSync(archive, bytes);
  const member = inventory(sqlName, dependencies);
  member.wasixInstall = wasixInstall(sqlName, dependencies);
  const asset = {
    name,
    family: 'wasix',
    target: 'wasix-portable',
    kind: 'wasix-runtime',
    identity: null,
    path: archive,
    sha256: sha256Bytes(bytes),
    bytes: bytes.length,
  };
  const frozenCompatibility = compatibility();
  writeFileSync(
    path.join(extensionRoot, 'extension-artifacts.json'),
    `${JSON.stringify(
      {
        schema: 'oliphaunt-extension-ci-artifacts-v1',
        product,
        version,
        compatibility: frozenCompatibility,
        ...member,
        assets: [asset],
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    path.join(releaseAssets, `${product}-${version}-manifest.json`),
    `${JSON.stringify(
      {
        schema: 'oliphaunt-extension-release-manifest-v1',
        product,
        version,
        versioning: 'upstream-bound',
        compatibility: frozenCompatibility,
        ...member,
        assets: [asset],
      },
      null,
      2,
    )}\n`,
  );
  return { extensionRoot, product, sqlName, version };
}

function bundleFixture(root, { cycle = false } = {}) {
  const product = 'oliphaunt-extension-contrib-pg18';
  const version = extensionReleaseVersion(product, 'wasix', 'extension-wasix-npm-packages.test');
  const extensionRoot = path.join(root, product);
  const releaseAssets = path.join(extensionRoot, 'release-assets');
  const archiveRoot = `${product}-${version}-wasix-wasix-portable-bundle`;
  const carrierName = `${archiveRoot}.tar.gz`;
  const aggregateStage = path.join(root, 'aggregate-stage');
  const members = [
    inventory('cube', cycle ? ['earthdistance'] : []),
    inventory('earthdistance', ['cube']),
  ].map((member) => {
    const bytes = portableExtensionBytes(root, member.sqlName);
    const name = `${product}-${version}-wasix-portable.tar.zst`;
    const memberPath = `extensions/${member.sqlName}/${name}`;
    const file = path.join(aggregateStage, ...memberPath.split('/'));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    return {
      ...member,
      wasixInstall: wasixInstall(member.sqlName, member.dependencies),
      assets: [
        {
          name,
          family: 'wasix',
          target: 'wasix-portable',
          kind: 'wasix-runtime',
          identity: null,
          path: file,
          sha256: sha256Bytes(bytes),
          bytes: bytes.length,
          carrierAsset: carrierName,
          carrierRoot: archiveRoot,
          memberPath,
        },
      ],
    };
  });
  mkdirSync(releaseAssets, { recursive: true });
  const carrier = path.join(releaseAssets, carrierName);
  const carrierBytes = canonicalGzipSync(deterministicTar(aggregateStage, archiveRoot));
  writeFileSync(carrier, carrierBytes);
  const carrierRow = {
    name: carrierName,
    family: 'wasix',
    target: 'wasix-portable',
    kind: 'extension-bundle',
    sha256: sha256Bytes(carrierBytes),
    bytes: carrierBytes.length,
    memberCount: members.length,
  };
  const frozenCompatibility = compatibility();
  writeFileSync(
    path.join(extensionRoot, 'extension-artifacts.json'),
    `${JSON.stringify(
      {
        schema: 'oliphaunt-extension-ci-artifacts-v2',
        product,
        version,
        compatibility: frozenCompatibility,
        extensions: members,
        carrierAssets: [carrierRow],
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    path.join(releaseAssets, `${product}-${version}-manifest.json`),
    `${JSON.stringify(
      {
        schema: 'oliphaunt-extension-release-manifest-v2',
        product,
        version,
        versioning: 'runtime-bound',
        compatibility: frozenCompatibility,
        extensions: members,
        assets: [carrierRow],
      },
      null,
      2,
    )}\n`,
  );
  return { extensionRoot, product, version };
}

function packedTarball(result) {
  const tarballs = result.staged.filter((file) => file.endsWith('.tgz'));
  expect(tarballs).toHaveLength(1);
  return path.isAbsolute(tarballs[0]) ? tarballs[0] : path.join(ROOT, tarballs[0]);
}

function extractPackage(tarball, root) {
  extractPortableArchiveTree(tarball, root);
  return path.join(root, 'package');
}
async function inspectPackedDescriptor(entrypoint) {
  if (hostFixtures) appendFileSync(path.join(hostFixtures, 'entrypoints'), entrypoint + '\n');
  return inspectDescriptor(entrypoint);
}
test('derives one explicit WASIX npm identity without renaming the native/default package', async () => {
  const product = 'oliphaunt-extension-pgtap';
  expect(extensionNpmPackageForProduct(product)).toBe('@oliphaunt/extension-pgtap');
  expect(extensionNpmWasixPackageForProduct(product)).toBe('@oliphaunt/extension-pgtap-wasix');
  const identities = extensionRegistryPackageEntries({
    product,
    ...extensionRegistryPackageTargetSets(product, 'extension-wasix-npm-packages.test'),
  })
    .filter(({ kind }) => kind === 'npm')
    .map(({ name }) => name);
  expect(identities).toContain('@oliphaunt/extension-pgtap');
  expect(identities).toContain('@oliphaunt/extension-pgtap-wasix');
  expect(identities).not.toContain('@oliphaunt/extension-pgtap-native');
});

test('external AOT carriers retain independent versions and validate host, owner, and bytes', () => {
  const root = temporaryRoot('oliphaunt-extension-aot-');
  const sourceDir = path.join(root, 'source');
  mkdirSync(sourceDir);
  const bytes = Buffer.from('verified-aot-fixture');
  writeFileSync(path.join(sourceDir, 'vector.bin'), bytes);
  const canonical = canonicalWasixAotMetadata();
  const manifest = {
    'format-version': 1,
    'source-lane': canonical.sourceLane,
    engine: canonical.engine,
    'wasmer-version': canonical.wasmerVersion,
    'wasmer-wasix-version': canonical.wasmerWasixVersion,
    'postgres-version': '18.4',
    'target-triple': 'x86_64-unknown-linux-gnu',
    artifacts: [
      {
        name: 'extension:vector',
        path: 'vector.bin',
        compressed: false,
        sha256: sha256Bytes(bytes),
        'raw-sha256': sha256Bytes(bytes),
        'raw-size': bytes.length,
        'module-sha256': '1'.repeat(64),
      },
    ],
  };
  const options = {
    product: 'oliphaunt-extension-vector',
    version: '9.8.7',
    runtimeVersion: compatibility().wasixRuntimeVersion,
    sqlName: 'vector',
    target: 'linux-x64-gnu',
    sourceDir,
  };
  const generate = () => {
    writeFileSync(path.join(sourceDir, 'manifest.json'), JSON.stringify(manifest));
    writeWasixExtensionAotNpmPackage(path.join(root, 'package'), options);
  };
  generate();
  const packaged = JSON.parse(readFileSync(path.join(root, 'package/package.json'), 'utf8'));
  expect(packaged).toMatchObject({
    name: '@oliphaunt/extension-vector-wasix-linux-x64-gnu',
    version: '9.8.7',
    oliphaunt: { runtimeVersion: options.runtimeVersion },
  });
  expect(packaged.oliphaunt.manifestSha256).toBe(
    sha256Bytes(readFileSync(path.join(root, 'package/aot-manifest.json'))),
  );
  manifest['target-triple'] = 'aarch64-unknown-linux-gnu';
  expect(generate).toThrow(/target-triple/);
  manifest['target-triple'] = 'x86_64-unknown-linux-gnu';
  manifest.artifacts[0].name = 'extension:hstore';
  expect(generate).toThrow(/another extension/);
  manifest.artifacts[0].name = 'extension:vector';
  writeFileSync(path.join(sourceDir, 'vector.bin'), 'tampered');
  expect(generate).toThrow(/SHA-256 mismatch/);
});

test('packs a host-neutral singleton descriptor that Node imports and verifies byte-for-byte', async () => {
  const root = temporaryRoot('oliphaunt-wasix-npm-singleton-');
  const fixture = singletonFixture(root);
  const staging = path.join(root, 'staging');
  const result = { staged: [], skipped: [] };
  expect(stageExtensionWasixNpmPackages([fixture.extensionRoot], staging, result)).not.toBeNull();
  expect(result.skipped).toEqual([]);

  const unpacked = extractPackage(packedTarball(result), path.join(root, 'unpacked'));
  const inspected = await inspectPackedDescriptor(path.join(unpacked, 'index.js'));
  expect(inspected.frozen).toBe(true);
  expect(inspected.descriptor).toMatchObject({
    schema: 'oliphaunt-wasix-extension-v1',
    runtime: 'wasix',
    product: fixture.product,
    version: fixture.version,
    sqlName: fixture.sqlName,
    compatibility: {
      extensionRuntimeContract: 'oliphaunt-extension-runtime-contract-v1',
      postgresMajor: '18',
      wasixRuntimeProduct: 'liboliphaunt-wasix',
    },
  });
  expect(inspected.descriptor.carriers.map(({ sqlName }) => sqlName)).toEqual(['pgtap']);
  expect(inspected.descriptor.carriers[0].source).toMatch(
    /\/extensions\/pgtap\/extension[.]tar[.]zst$/u,
  );
  expect(inspected.descriptor.carriers[0].actualSize).toBeGreaterThan(0);
  expect(inspected.descriptor.carriers[0].install).toMatchObject({
    schema: 'oliphaunt-wasix-extension-install-v1',
    dependencies: ['plpgsql'],
    installedFiles: ['share/postgresql/extension/pgtap.control'],
  });

  const packageJson = JSON.parse(readFileSync(path.join(unpacked, 'package.json'), 'utf8'));
  expect(packageJson.name).toBe('@oliphaunt/extension-pgtap-wasix');
  expect(packageJson.version).toBe(fixture.version);
  expect(packageJson.exports['.'].types).toBe('./index.d.ts');

  const repeated = { staged: [], skipped: [] };
  stageExtensionWasixNpmPackages(
    [fixture.extensionRoot],
    path.join(root, 'staging-repeated'),
    repeated,
  );
  expect(readFileSync(packedTarball(repeated))).toEqual(readFileSync(packedTarball(result)));
});

test('stages one physical WASIX leaf across the complete native target set', async () => {
  const root = temporaryRoot('oliphaunt-wasix-npm-target-set-');
  const fixture = singletonFixture(root);
  const targets = ['linux-arm64-gnu', 'linux-x64-gnu', 'macos-arm64', 'windows-x64-msvc'];
  const result = { staged: [], skipped: [] };
  const staged = stageExtensionNpmPackagesForTargets(
    [fixture.extensionRoot],
    path.join(root, 'staging'),
    targets,
    result,
  );
  expect(Object.keys(staged.nativeRoots)).toEqual(targets);
  expect(Object.values(staged.nativeRoots).every((value) => value === null)).toBe(true);
  expect(staged.wasixRoot).not.toBeNull();
  expect(result.staged.filter((file) => file.endsWith('.tgz'))).toHaveLength(1);

  const unpacked = extractPackage(packedTarball(result), path.join(root, 'unpacked'));
  const packageJson = JSON.parse(readFileSync(path.join(unpacked, 'package.json'), 'utf8'));
  expect(packageJson.name).toBe('@oliphaunt/extension-pgtap-wasix');
});

test('contrib subpath imports carry their exact transitive dependency closure', async () => {
  const root = temporaryRoot('oliphaunt-wasix-npm-bundle-');
  const fixture = bundleFixture(root);
  const staging = path.join(root, 'staging');
  const result = { staged: [], skipped: [] };
  stageExtensionWasixNpmPackages([fixture.extensionRoot], staging, result);
  const unpacked = extractPackage(packedTarball(result), path.join(root, 'unpacked'));

  const earthdistance = (
    await inspectPackedDescriptor(path.join(unpacked, 'descriptors', 'earthdistance.js'))
  ).descriptor;
  expect(earthdistance.sqlName).toBe('earthdistance');
  expect(earthdistance.carriers.map(({ sqlName }) => sqlName)).toEqual(['cube', 'earthdistance']);
  expect(earthdistance.carriers.every(({ actualSha256, sha256 }) => actualSha256 === sha256)).toBe(
    true,
  );

  const cube = (await inspectPackedDescriptor(path.join(unpacked, 'descriptors', 'cube.js')))
    .descriptor;
  expect(cube.carriers.map(({ sqlName }) => sqlName)).toEqual(['cube']);
  const packageJson = JSON.parse(readFileSync(path.join(unpacked, 'package.json'), 'utf8'));
  expect(packageJson.exports['.']).toBeUndefined();
  expect(Object.keys(packageJson.exports).sort()).toEqual([
    './cube',
    './earthdistance',
    './package.json',
  ]);
  expect(packageJson.oliphaunt.memberExports).toEqual({
    cube: './cube',
    earthdistance: './earthdistance',
  });
});

function installFixture(root, fixture) {
  const result = { staged: [], skipped: [] };
  stageExtensionWasixNpmPackages([fixture.extensionRoot], path.join(root, 'staging'), result);
  const unpacked = extractPackage(
    packedTarball(result),
    path.join(root, fixture.product, 'unpacked'),
  );
  const name = extensionNpmWasixPackageForProduct(fixture.product);
  const installed = path.join(root, 'node_modules', name);
  mkdirSync(path.dirname(installed), { recursive: true });
  renameSync(unpacked, installed);
  return installed;
}

test('an external WASIX package imports the exact contrib closure with its original owners', async () => {
  const root = temporaryRoot('oliphaunt-wasix-npm-contrib-');
  const fixture = singletonFixture(root, { dependencies: ['cube', 'earthdistance', 'plpgsql'] });
  const contrib = bundleFixture(root);
  const installed = installFixture(root, fixture);
  const packageJson = JSON.parse(readFileSync(path.join(installed, 'package.json'), 'utf8'));
  expect(packageJson.dependencies).toEqual({
    [extensionNpmWasixPackageForProduct(contrib.product)]: contrib.version,
  });
  const contribDir = installFixture(root, contrib);
  const { descriptor } = await inspectPackedDescriptor(path.join(installed, 'index.js'));
  expect(
    descriptor.carriers.map(({ sqlName, product, version }) => [sqlName, product, version]),
  ).toEqual([
    ['cube', contrib.product, contrib.version],
    ['earthdistance', contrib.product, contrib.version],
    [fixture.sqlName, fixture.product, fixture.version],
  ]);
  expect(fileURLToPath(descriptor.carriers[0].source)).toContain(contribDir);
  expect(fileURLToPath(descriptor.carriers[2].source)).toContain(installed);
});

test('rejects an installed contrib descriptor from another WASIX runtime', async () => {
  const root = temporaryRoot('oliphaunt-wasix-npm-incompatible-');
  const installed = installFixture(root, singletonFixture(root, { dependencies: ['cube'] }));
  const contrib = bundleFixture(root);
  const contribDir = installFixture(root, contrib);
  const file = path.join(contribDir, 'descriptors', 'cube.js');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replaceAll(JSON.stringify(contrib.version), '"99.99.99"'),
  );
  await expect(inspectDescriptor(path.join(installed, 'index.js'))).rejects.toThrow(
    /Incompatible WASIX contrib descriptor/,
  );
});

test('rejects a cyclic descriptor dependency without recursing indefinitely', async () => {
  const root = temporaryRoot('oliphaunt-wasix-npm-cycle-');
  const fixture = bundleFixture(root, { cycle: true });
  expect(() =>
    stageExtensionWasixNpmPackages([fixture.extensionRoot], path.join(root, 'staging'), {
      staged: [],
      skipped: [],
    }),
  ).toThrow(/dependency cycle/u);
});

test('fails closed instead of publishing an incomplete cross-product descriptor', async () => {
  const root = temporaryRoot('oliphaunt-wasix-npm-cross-product-');
  const fixture = singletonFixture(root, { dependencies: ['vector'] });
  expect(() =>
    stageExtensionWasixNpmPackages([fixture.extensionRoot], path.join(root, 'staging'), {
      staged: [],
      skipped: [],
    }),
  ).toThrow(/unsupported cross-product or unavailable WASIX dependency "vector"/u);
});
