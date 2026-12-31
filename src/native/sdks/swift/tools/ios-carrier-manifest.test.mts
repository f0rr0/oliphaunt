#!/usr/bin/env bun
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { archiveDirectory } from '../../../../../tools/packaging/archive-directory.mts';
import {
  releaseNoticeRows,
  stageReleaseNotices,
} from '../../../../../tools/packaging/release-notices.mts';
import {
  currentProductVersionSync,
  extensionMetadata,
  extensionReleaseProduct,
  extensionSqlNames,
} from '../../../../../tools/release/release-artifact-targets.mts';
import { stageExtensionUpstreamLicenses } from '../../../../extensions/tools/extension-upstream-licenses.mts';
import {
  buildIosCarrierManifest,
  buildSwiftExtensionCarrierManifest,
  discoveredExtensionManifests,
  iosBaseLegalMetadata,
  swiftExtensionCarrierAssetName,
} from './ios-carrier-manifest.mts';

const ROOT = path.resolve(import.meta.dir, '../../../../..');

test('discovers flat extensions and nested runtime-owned contrib carriers', () => {
  mkdirSync(path.join(ROOT, 'target'), { recursive: true });
  const root = mkdtempSync(path.join(ROOT, 'target', 'ios-carrier-discovery-test-'));
  try {
    const flat = path.join(root, 'oliphaunt-extension-vector', 'extension-artifacts.json');
    const nested = path.join(
      root,
      'liboliphaunt-native',
      'oliphaunt-extension-contrib-pg18',
      'extension-artifacts.json',
    );
    mkdirSync(path.dirname(flat), { recursive: true });
    mkdirSync(path.dirname(nested), { recursive: true });
    writeFileSync(flat, '{}\n');
    writeFileSync(nested, '{}\n');

    assert.deepEqual(discoveredExtensionManifests(root), [nested, flat].sort());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

async function archive(root, name, member, _format, legal = undefined) {
  const staging = path.join(root, `stage-${name}`);
  const leaf = path.join(staging, member);
  mkdirSync(leaf, { recursive: true });
  writeFileSync(path.join(leaf, 'payload.txt'), `${name}\n`);
  if (legal !== undefined) {
    const noticeRoot = legal.insideMember ? leaf : staging;
    stageReleaseNotices(noticeRoot, { profile: legal.profile });
    if (legal.version !== undefined) {
      for (const row of releaseNoticeRows({ profile: legal.profile })) {
        const relative = path.relative(ROOT, row.source).split(path.sep).join('/');
        writeFileSync(
          path.join(noticeRoot, row.member),
          execFileSync(
            'git',
            [
              '--no-pager',
              'show',
              `refs/tags/liboliphaunt-native-v${legal.version}^{commit}:${relative}`,
            ],
            { cwd: ROOT },
          ),
        );
      }
    }
    if (legal.sqlName !== undefined) {
      stageExtensionUpstreamLicenses(legal.sqlName, path.join(noticeRoot, 'files'));
    }
  }
  const output = path.join(root, name);
  await archiveDirectory(legal?.insideMember === false ? staging : leaf, output, {
    keepParent: legal?.insideMember !== false,
  });
  return output;
}

function assetRow(file, kind, identity = null) {
  return {
    family: 'native',
    target: 'ios-xcframework',
    kind,
    identity,
    name: path.basename(file),
    path: path.relative(ROOT, file).split(path.sep).join('/'),
    bytes: statSync(file).size,
    sha256: sha256(file),
  };
}

function compatibility(
  nativeRuntimeVersion = currentProductVersionSync(
    'liboliphaunt-native',
    'ios-carrier-manifest.test',
  ),
) {
  return {
    ...extensionMetadata('oliphaunt-extension-contrib-pg18').compatibility,
    nativeRuntimeVersion,
  };
}

function nextStableVersion(version) {
  const [major, minor, patch] = version.split('.').map(Number);
  return `${major}.${minor}.${patch + 1}`;
}

function writeManifest(root, product, body) {
  const directory = path.join(root, product);
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'extension-artifacts.json');
  writeFileSync(
    file,
    `${JSON.stringify(
      {
        schema: 'oliphaunt-extension-ci-artifacts-v1',
        product,
        version: currentProductVersionSync(product, 'ios-carrier-manifest.test'),
        compatibility: compatibility(),
        createsExtension: true,
        sqlMembers: [body.sqlName],
        nativeModuleStems: body.nativeModuleStem === null ? [] : [body.nativeModuleStem],
        dataFiles: [],
        dependencies: [],
        extensionSqlFileNames: [],
        extensionSqlFilePrefixes: [],
        nativeDependencies: [],
        sharedPreloadLibraries: [],
        ...body,
      },
      null,
      2,
    )}\n`,
  );
  return file;
}

test('canonical legal metadata retains tagged bytes and fails closed when history is missing', () => {
  mkdirSync(path.join(ROOT, 'target'), { recursive: true });
  const root = mkdtempSync(path.join(ROOT, 'target', 'ios-legal-history-test-'));
  const version = '0.0.0';
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    git('init', '--quiet');
    for (const row of releaseNoticeRows({ profile: 'native-runtime' })) {
      const file = path.join(root, path.relative(ROOT, row.source));
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `tagged ${row.member}\n`);
    }
    git('add', '.');
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.com',
      'commit',
      '--quiet',
      '-m',
      'legal fixture',
    );
    git('tag', `liboliphaunt-native-v${version}`);
    const notice = 'src/native/runtime/THIRD_PARTY_NOTICES.md';
    writeFileSync(path.join(root, notice), 'current producer notice\n');
    const metadata = iosBaseLegalMetadata(version, root);
    const expected = Buffer.from('tagged THIRD_PARTY_NOTICES.liboliphaunt-native.md\n');
    const row = metadata[0].files.find(({ member }) =>
      member.endsWith('THIRD_PARTY_NOTICES.liboliphaunt-native.md'),
    );
    assert.equal(row.bytes, expected.length);
    assert.equal(row.sha256, createHash('sha256').update(expected).digest('hex'));
    assert.throws(() => iosBaseLegalMetadata('0.0.1', root), /cannot read canonical legal file/);
    git('rm', '--force', notice);
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.com',
      'commit',
      '--quiet',
      '-m',
      'missing notice',
    );
    git('tag', 'liboliphaunt-native-v0.0.2');
    assert.throws(() => iosBaseLegalMetadata('0.0.2', root), /cannot read canonical legal file/);
    assert.throws(() => iosBaseLegalMetadata('0.0.0:LICENSE', root), /base runtime version/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an independently pinned base carrier uses the pinned release and rejects current runtime assets', async () => {
  mkdirSync(path.join(ROOT, 'target'), { recursive: true });
  const root = mkdtempSync(path.join(ROOT, 'target', 'ios-pinned-carrier-test-'));
  const version = '0.3.0';
  try {
    await archive(
      root,
      `liboliphaunt-${version}-apple-spm-xcframework.zip`,
      'liboliphaunt.xcframework',
      'zip',
      {
        insideMember: true,
        profile: 'native-runtime',
        version,
      },
    );
    await archive(
      root,
      `liboliphaunt-${version}-runtime-resources-ios-datum64.tar.gz`,
      'oliphaunt',
      'tar.gz',
      {
        insideMember: false,
        profile: 'native-runtime-resources',
        version,
      },
    );
    const carrier = buildIosCarrierManifest({
      baseAssetDir: root,
      baseRuntimeVersion: version,
      extensionManifests: [],
    });
    assert.equal(carrier.base.version, version);
    assert.equal(carrier.base.tag, `liboliphaunt-native-v${version}`);
    for (const row of carrier.base.assets)
      assert.ok(row.url.includes(`/liboliphaunt-native-v${version}/liboliphaunt-${version}-`));
    assert.throws(
      () => buildIosCarrierManifest({ baseAssetDir: root, extensionManifests: [] }),
      /missing|does not exist/,
    );
    const frozen = path.join(root, 'carrier.json');
    writeFileSync(frozen, JSON.stringify(carrier));
    const ambient = path.join(ROOT, 'target/extension-artifacts', path.basename(root));
    mkdirSync(ambient, { recursive: true });
    writeFileSync(path.join(ambient, 'extension-artifacts.json'), '{}');
    try {
      assert.deepEqual(
        buildIosCarrierManifest({ baseCarrierManifest: frozen, baseRuntimeVersion: version }),
        carrier,
      );
      const output = path.join(root, 'cli-carrier.json');
      const result = spawnSync(
        process.execPath,
        [
          path.join(import.meta.dir, 'ios-carrier-manifest.mts'),
          '--base-carrier',
          frozen,
          '--base-runtime-version',
          version,
          '--output',
          output,
        ],
        { encoding: 'utf8' },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), carrier);
    } finally {
      rmSync(ambient, { recursive: true, force: true });
    }
    assert.throws(
      () => buildIosCarrierManifest({ baseCarrierManifest: frozen, extensionManifests: [] }),
      /does not freeze/,
    );
    const oldNotice = path.join(
      root,
      `stage-liboliphaunt-${version}-apple-spm-xcframework.zip`,
      'liboliphaunt.xcframework',
      'THIRD_PARTY_NOTICES.liboliphaunt-native.md',
    );
    writeFileSync(oldNotice, 'tampered historical notice\n');
    await archiveDirectory(
      path.dirname(oldNotice),
      path.join(root, `liboliphaunt-${version}-apple-spm-xcframework.zip`),
      { keepParent: true },
    );
    assert.throws(
      () => buildIosCarrierManifest({ baseAssetDir: root, baseRuntimeVersion: version }),
      /canonical SHA-256/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('produces exact local and GitHub carrier envelopes ', async () => {
  mkdirSync(path.join(ROOT, 'target'), { recursive: true });
  const root = mkdtempSync(path.join(ROOT, 'target', 'ios-carrier-test-'));
  try {
    const version = currentProductVersionSync('liboliphaunt-native', 'ios-carrier-manifest.test');
    const base = path.join(root, 'base');
    mkdirSync(base, { recursive: true });
    await archive(
      base,
      `liboliphaunt-${version}-apple-spm-xcframework.zip`,
      'liboliphaunt.xcframework',
      'zip',
      {
        insideMember: true,
        profile: 'native-runtime',
      },
    );
    await archive(
      base,
      `liboliphaunt-${version}-runtime-resources-ios-datum64.tar.gz`,
      'oliphaunt',
      'tar.gz',
      {
        insideMember: false,
        profile: 'native-runtime-resources',
      },
    );

    const pgtapRuntime = await archive(root, 'pgtap-runtime.tar.gz', 'oliphaunt', 'tar.gz', {
      insideMember: false,
      profile: 'external-native',
      sqlName: 'pgtap',
    });
    const pgtap = writeManifest(root, 'oliphaunt-extension-pgtap', {
      sqlName: 'pgtap',
      extensionSqlFileNames: ['uninstall_pgtap.sql'],
      extensionSqlFilePrefixes: ['pgtap-core', 'pgtap-schema'],
      nativeModuleStem: null,
      iosNativeDependencies: [],
      iosRegistration: null,
      assets: [assetRow(pgtapRuntime, 'runtime')],
    });

    const postgisRuntime = await archive(root, 'postgis-runtime.tar.gz', 'oliphaunt', 'tar.gz', {
      insideMember: false,
      profile: 'external-native',
      sqlName: 'postgis',
    });
    const postgisPrimary = await archive(
      root,
      'postgis-primary.zip',
      'liboliphaunt_extension_postgis-3.xcframework',
      'zip',
    );
    const postgisGeos = await archive(
      root,
      'postgis-geos.zip',
      'liboliphaunt_dependency_geos.xcframework',
      'zip',
    );
    const postgis = writeManifest(root, 'oliphaunt-extension-postgis', {
      sqlName: 'postgis',
      sqlMembers: ['postgis', 'postgis_raster', 'postgis_tiger_geocoder', 'postgis_topology'],
      nativeModuleStems: ['postgis-3', 'postgis_raster-3', 'postgis_topology-3'],
      nativeModuleStem: 'postgis-3',
      iosNativeDependencies: ['geos'],
      iosRegistration: {
        schema: 'oliphaunt-ios-extension-registration-v1',
        sqlName: 'postgis',
        nativeModuleStem: 'postgis-3',
        magicSymbol: 'oliphaunt_static_postgis_3_Pg_magic_func',
        initSymbol: 'oliphaunt_static_postgis_3__PG_init',
        symbols: [],
      },
      assets: [
        assetRow(postgisRuntime, 'runtime'),
        assetRow(postgisPrimary, 'ios-xcframework', 'postgis-3'),
        assetRow(postgisGeos, 'ios-dependency-xcframework', 'geos'),
      ],
    });

    const local = buildIosCarrierManifest({
      baseAssetDir: base,
      extensionManifests: [postgis, pgtap],
      localUrls: true,
    });
    assert.deepEqual(local.extensions.find((row) => row.sqlName === 'postgis').sqlMembers, [
      'postgis',
      'postgis_raster',
      'postgis_tiger_geocoder',
      'postgis_topology',
    ]);
    assert.deepEqual(local.extensions.find((row) => row.sqlName === 'postgis').nativeModuleStems, [
      'postgis-3',
    ]);
    assert.deepEqual(
      local.base.assets.map(({ role }) => role),
      ['base-xcframework', 'runtime-resources'],
    );
    assert.deepEqual(
      local.legal.base.map(({ assetRole }) => assetRole),
      ['base-xcframework', 'runtime-resources'],
    );
    assert.deepEqual(
      local.legal.base.map(({ spdx }) => spdx),
      ['MIT AND PostgreSQL AND Unicode-3.0', 'MIT AND PostgreSQL'],
    );
    assert.deepEqual(
      local.extensions.map(({ sqlName }) => sqlName),
      ['pgtap', 'postgis'],
    );
    assert.deepEqual(
      local.legal.extensions.map(({ sqlName }) => sqlName),
      ['pgtap', 'postgis'],
    );
    assert.ok(
      local.legal.extensions.every(({ files }) =>
        files.every(({ bytes, sha256 }) => bytes > 0 && /^[0-9a-f]{64}$/u.test(sha256)),
      ),
    );
    assert.ok(
      local.legal.extensions
        .find(({ sqlName }) => sqlName === 'postgis')
        .files.some(({ member }) => member === 'files/share/licenses/postgis/COPYING'),
    );
    const sqlOnly = local.extensions[0];
    assert.equal(sqlOnly.nativeModuleStem, null);
    assert.equal(sqlOnly.registration, null);
    assert.deepEqual(sqlOnly.dataFiles, []);
    assert.deepEqual(sqlOnly.extensionSqlFileNames, ['uninstall_pgtap.sql']);
    assert.deepEqual(sqlOnly.extensionSqlFilePrefixes, ['pgtap-core', 'pgtap-schema']);
    assert.deepEqual(
      sqlOnly.assets.map(({ role }) => role),
      ['runtime-resources'],
    );
    const native = local.extensions[1];
    assert.deepEqual(native.nativeDependencies, ['geos']);
    assert.deepEqual(native.assets.map(({ role }) => role).sort(), [
      'dependency-xcframework',
      'extension-xcframework',
      'runtime-resources',
    ]);
    assert.ok(local.base.assets.every(({ url }) => url.startsWith('file:')));

    const publicManifest = buildIosCarrierManifest({
      baseAssetDir: base,
      extensionManifests: [pgtap],
      repository: 'f0rr0/oliphaunt',
    });
    assert.ok(
      publicManifest.base.assets.every(({ url }) =>
        url.startsWith(
          `https://github.com/f0rr0/oliphaunt/releases/download/liboliphaunt-native-v${version}/`,
        ),
      ),
    );

    const baseXcframework = path.join(base, `liboliphaunt-${version}-apple-spm-xcframework.zip`);
    const realBaseXcframework = `${baseXcframework}.real`;
    renameSync(baseXcframework, realBaseXcframework);
    symlinkSync(path.basename(realBaseXcframework), baseXcframework);
    assert.throws(
      () =>
        buildIosCarrierManifest({
          baseAssetDir: base,
          extensionManifests: [pgtap],
          localUrls: true,
        }),
      /base-xcframework asset must be a regular file/u,
    );
    unlinkSync(baseXcframework);
    renameSync(realBaseXcframework, baseXcframework);

    const swiftCarrier = buildSwiftExtensionCarrierManifest({
      extensionManifest: pgtap,
      nativeRuntimeVersion: version,
    });
    const pgtapVersion = currentProductVersionSync(
      'oliphaunt-extension-pgtap',
      'ios-carrier-manifest.test',
    );
    assert.equal(swiftCarrier.schema, 'oliphaunt-swift-extension-carrier-v1');
    assert.deepEqual(swiftCarrier.release, {
      product: 'oliphaunt-extension-pgtap',
      tag: `oliphaunt-extension-pgtap-v${pgtapVersion}`,
      version: pgtapVersion,
    });
    assert.equal(swiftCarrier.entries.length, 1);
    assert.equal(swiftCarrier.entries[0].extension.sqlName, 'pgtap');
    assert.deepEqual(swiftCarrier.entries[0].dependencyCarriers, []);
    assert.equal(
      swiftExtensionCarrierAssetName('oliphaunt-extension-pgtap', pgtapVersion),
      `oliphaunt-extension-pgtap-${pgtapVersion}-swift-extension-carrier.json`,
    );

    const canonicalPgtap = JSON.parse(readFileSync(pgtap, 'utf8'));
    for (const [label, mutate, pattern] of [
      [
        'self dependency',
        (document) => {
          document.dependencies = ['pgtap'];
        },
        /dependencies must not include itself/u,
      ],
      [
        'dot-bearing SQL prefix',
        (document) => {
          document.extensionSqlFilePrefixes = ['pgtap.core'];
        },
        /dot-free portable SQL basename prefix/u,
      ],
      [
        'non-portable SQL name',
        (document) => {
          document.extensionSqlFileNames = ['foreign name.sql'];
        },
        /portable identifier/u,
      ],
      [
        'non-canonical SQL-name order',
        (document) => {
          document.extensionSqlFileNames = ['z.sql', 'a.sql'];
        },
        /sorted in ordinal order/u,
      ],
    ]) {
      const candidate = structuredClone(canonicalPgtap);
      mutate(candidate);
      writeFileSync(pgtap, `${JSON.stringify(candidate, null, 2)}\n`);
      assert.throws(
        () =>
          buildIosCarrierManifest({
            baseAssetDir: base,
            extensionManifests: [pgtap],
            localUrls: true,
          }),
        pattern,
        label,
      );
    }
    writeFileSync(pgtap, `${JSON.stringify(canonicalPgtap, null, 2)}\n`);

    const incompatibleVersion = nextStableVersion(version);
    assert.throws(
      () =>
        buildSwiftExtensionCarrierManifest({
          extensionManifest: pgtap,
          nativeRuntimeVersion: incompatibleVersion,
        }),
      new RegExp(
        `pins liboliphaunt-native ${version.replaceAll('.', '\\.')}, but caller supplied ${incompatibleVersion.replaceAll('.', '\\.')}`,
        'u',
      ),
    );
    const incompatiblePgtap = JSON.parse(readFileSync(pgtap, 'utf8'));
    incompatiblePgtap.compatibility.nativeRuntimeVersion = incompatibleVersion;
    writeFileSync(pgtap, `${JSON.stringify(incompatiblePgtap, null, 2)}\n`);
    assert.throws(
      () =>
        buildIosCarrierManifest({
          baseAssetDir: base,
          extensionManifests: [pgtap],
          localUrls: true,
        }),
      new RegExp(
        `pins liboliphaunt-native ${incompatibleVersion.replaceAll('.', '\\.')}, but the selected base carrier is ${version.replaceAll('.', '\\.')}`,
        'u',
      ),
    );

    const malformed = JSON.parse(readFileSync(postgis, 'utf8'));
    malformed.iosNativeDependencies = ['geos', 'proj'];
    writeFileSync(postgis, `${JSON.stringify(malformed, null, 2)}\n`);
    assert.throws(
      () =>
        buildIosCarrierManifest({
          baseAssetDir: base,
          extensionManifests: [postgis],
          localUrls: true,
        }),
      /dependency assets do not match/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('bundle carriers verify exact nested bytes ', async () => {
  mkdirSync(path.join(ROOT, 'target'), { recursive: true });
  const root = mkdtempSync(path.join(ROOT, 'target', 'ios-bundle-carrier-test-'));
  try {
    const product = 'oliphaunt-extension-contrib-pg18';
    const releaseProduct = extensionReleaseProduct(product, 'native', 'ios-carrier-manifest.test');
    const version = currentProductVersionSync(releaseProduct, 'ios-carrier-manifest.test');
    const sqlNames = extensionSqlNames(product, 'ios-carrier-manifest.test');
    const carrierRoot = `${product}-${version}-native-ios-xcframework-bundle`;
    const carrierName = `${carrierRoot}.tar.gz`;
    const carrierStage = path.join(root, 'carrier-stage', carrierRoot);
    const extensions = [];
    for (const sqlName of sqlNames) {
      const logicalRoot = path.join(root, 'logical', sqlName);
      mkdirSync(logicalRoot, { recursive: true });
      const logicalName = `${product}-${version}-native-ios-runtime.tar.gz`;
      const logicalFile = await archive(logicalRoot, logicalName, 'oliphaunt', 'tar.gz', {
        insideMember: false,
        profile: 'contrib-native',
      });
      const memberPath = `extensions/${sqlName}/${logicalName}`;
      const nested = path.join(carrierStage, ...memberPath.split('/'));
      mkdirSync(path.dirname(nested), { recursive: true });
      writeFileSync(nested, readFileSync(logicalFile));
      extensions.push({
        sqlName,
        createsExtension: true,
        sqlMembers: [sqlName],
        nativeModuleStems: [],
        dataFiles: [],
        dependencies: [],
        extensionSqlFileNames: [],
        extensionSqlFilePrefixes: [],
        nativeDependencies: [],
        nativeModuleStem: null,
        iosNativeDependencies: [],
        iosRegistration: null,
        sharedPreloadLibraries: [],
        assets: [
          {
            family: 'native',
            target: 'ios-xcframework',
            kind: 'runtime',
            identity: null,
            name: logicalName,
            path: path.relative(ROOT, logicalFile).split(path.sep).join('/'),
            bytes: statSync(logicalFile).size,
            sha256: sha256(logicalFile),
            carrierAsset: carrierName,
            carrierRoot,
            memberPath,
          },
        ],
      });
    }
    writeFileSync(path.join(carrierStage, 'bundle-manifest.json'), '{}\n');
    const releaseAssets = path.join(root, 'release-assets');
    mkdirSync(releaseAssets, { recursive: true });
    const carrierFile = path.join(releaseAssets, carrierName);
    await archiveDirectory(carrierStage, carrierFile, { keepParent: true });
    const manifestFile = path.join(root, 'extension-artifacts.json');
    const writeBundle = () =>
      writeFileSync(
        manifestFile,
        `${JSON.stringify(
          {
            schema: 'oliphaunt-extension-ci-artifacts-v2',
            product,
            version,
            compatibility: compatibility(),
            extensions,
            carrierAssets: [
              {
                name: carrierName,
                path: path.relative(ROOT, carrierFile).split(path.sep).join('/'),
                sha256: sha256(carrierFile),
                bytes: statSync(carrierFile).size,
                family: 'native',
                target: 'ios-xcframework',
                kind: 'extension-bundle',
                memberCount: sqlNames.length,
              },
            ],
          },
          null,
          2,
        )}\n`,
      );
    writeBundle();

    const carrier = buildSwiftExtensionCarrierManifest({
      extensionManifest: manifestFile,
      localUrls: true,
    });
    assert.equal(carrier.carriers.length, 1);
    assert.equal(carrier.entries.length, sqlNames.length);
    assert.ok(
      carrier.entries.every(
        ({ extension }) =>
          extension.product === product &&
          extension.releaseProduct === releaseProduct &&
          extension.assets.length === 1 &&
          extension.assets[0].carrier === carrierName &&
          extension.assets[0].path.startsWith(`${carrierRoot}/extensions/${extension.sqlName}/`),
      ),
    );

    const tampered = path.join(
      carrierStage,
      'extensions',
      sqlNames[0],
      extensions[0].assets[0].name,
    );
    writeFileSync(tampered, 'repacked bytes that do not match the logical row\n');
    await archiveDirectory(carrierStage, carrierFile, { keepParent: true });
    writeBundle();
    assert.throws(
      () =>
        buildSwiftExtensionCarrierManifest({ extensionManifest: manifestFile, localUrls: true }),
      /nested payload .* does not match its declared bytes\/SHA-256/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
