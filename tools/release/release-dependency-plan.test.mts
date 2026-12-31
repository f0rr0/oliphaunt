import { expect, test } from 'bun:test';
import {
  releaseDependencyPlan,
  requirePublicSupportTransition,
} from './release-dependency-plan.mts';

test('selected source consumers retain declarations while compiled payloads name their real inputs', () => {
  const products = {
    sdk: { version: '1.2.0' },
    binary: { version: '1.0.1' },
    runtime: { version: '2.0.0' },
  };
  const entries = ['sdk', 'binary'].map((product) => ({
    id: product,
    product,
    sourceProduct: 'runtime',
    publicSupport: false,
  }));
  const plan = releaseDependencyPlan(products, ['sdk', 'binary'], {
    entries,
    buildBound: new Map([['binary', new Set(['runtime'])]]),
    readValue: () => '1.0.0',
  });
  expect(plan.map(({ version, binding }) => ({ version, binding }))).toEqual([
    { version: '1.0.0', binding: 'declared-requirement' },
    { version: '2.0.0', binding: 'compiled-input' },
  ]);
  expect(
    releaseDependencyPlan(products, [], {
      entries,
      buildBound: new Map([['binary', new Set(['runtime'])]]),
      readValue: () => '1.0.0',
    }).every(({ version }) => version === '1.0.0'),
  ).toBe(true);
});

test('private dependencies advance only when both products ship and wrappers follow the SDK host', () => {
  const products = {
    sdk: { kind: 'sdk', version: '0.4.0', exact_extension_runtime: 'host' },
    host: { version: '0.5.0' },
    broker: { version: '0.3.0' },
    wrapper: { version: '0.6.0', compatibility_versions: { sdk: { source_product: 'sdk' } } },
  };
  const entries = [
    ['sdk', 'broker'],
    ['sdk', 'host'],
    ['wrapper', 'sdk'],
    ['wrapper', 'host'],
  ].map(([product, sourceProduct]) => ({ product, sourceProduct, publicSupport: false }));
  const versions = (...selected) =>
    releaseDependencyPlan(products, selected, {
      entries,
      buildBound: new Map(),
      readValue: (entry) =>
        entry.product === 'sdk' && entry.sourceProduct === 'host' ? '0.4.1' : '0.2.0',
    }).map(({ version }) => version);
  expect(versions('sdk')).toEqual(['0.2.0', '0.4.1', '0.2.0', '0.2.0']);
  expect(versions('broker', 'host', 'wrapper')).toEqual(['0.2.0', '0.4.1', '0.2.0', '0.2.0']);
  expect(versions(...Object.keys(products))).toEqual(['0.3.0', '0.4.1', '0.4.0', '0.4.1']);
});

test('host projection is ordered by ownership, including a compiled SDK and its embedded adapter', () => {
  const products = {
    sdk: { kind: 'sdk', exact_extension_runtime: 'host' },
    adapter: { kind: 'runtime', version: '0.2.0', embedded_payload_products: ['host'] },
    wrapper: { compatibility_versions: { sdk: { source_product: 'sdk' } } },
    host: { version: '0.4.0' },
  };
  const entries = [
    ['wrapper', 'host'],
    ['sdk', 'adapter'],
    ['sdk', 'host'],
  ].map(([product, sourceProduct]) => ({ product, sourceProduct, publicSupport: false }));
  const plan = () =>
    releaseDependencyPlan(products, Object.keys(products), {
      entries,
      buildBound: new Map([['sdk', new Set(['host'])]]),
      readValue: () => '0.1.0',
    });
  expect(plan().map(({ version }) => version)).toEqual(['0.4.0', '0.1.0', '0.4.0']);
  products.other = products.sdk;
  products.wrapper.compatibility_versions.other = { source_product: 'other' };
  expect(plan).toThrow('ambiguous host providers');
});

test('support removal requires the configured pre-1.0 or stable breaking boundary', () => {
  const base = {
    product: 'extension',
    previousSupport: 'runtime@1.0.0',
    nextSupport: 'runtime@2.0.0',
  };
  expect(() =>
    requirePublicSupportTransition({ ...base, before: '0.2.3', after: '0.2.4' }),
  ).toThrow('breaking-version policy');
  expect(() =>
    requirePublicSupportTransition({ ...base, before: '0.2.3', after: '0.3.0' }),
  ).not.toThrow();
  expect(() =>
    requirePublicSupportTransition({ ...base, before: '1.2.3', after: '1.3.0' }),
  ).toThrow('breaking-version policy');
  expect(() =>
    requirePublicSupportTransition({ ...base, before: '1.2.3', after: '2.0.0' }),
  ).not.toThrow();
  expect(() =>
    requirePublicSupportTransition({ ...base, before: '0.0.0', after: '0.1.0' }),
  ).not.toThrow();
  expect(() =>
    requirePublicSupportTransition({
      ...base,
      nextSupport: base.previousSupport,
      before: '1.2.3',
      after: '1.2.4',
    }),
  ).not.toThrow();
});
