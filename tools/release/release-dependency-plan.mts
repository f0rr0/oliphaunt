import {
  compatibilityVersionEntries,
  compatibilityVersionValue,
  declaredSharedSourceImpacts,
} from './release-graph.mts';

// Derive compiled inputs from the same Cargo closure used for release ownership.
export function buildBoundCompatibilityProducts(products) {
  const inputs = new Map(Object.keys(products).map((id) => [id, new Set()]));
  for (const impact of declaredSharedSourceImpacts(products)) {
    for (const owner of impact.products) {
      for (const file of impact.source_paths) inputs.get(owner).add(file);
    }
  }
  return new Map(
    Object.entries(products).map(([id, product]) => [
      id,
      new Set(
        Object.entries(products)
          .filter(
            ([producer, metadata]) =>
              product.embedded_payload_products?.includes(producer) ||
              (product.extension?.class === 'external' &&
                ['liboliphaunt-native', 'liboliphaunt-wasix'].includes(producer)) ||
              inputs.get(id).has(`${metadata.path}/Cargo.toml`),
          )
          .map(([producer]) => producer),
      ),
    ]),
  );
}

// When a wrapper installs both an SDK and its host, the SDK owns the host choice.
function hostProvider(products, consumer, runtime) {
  const providers = new Set(
    Object.values(products[consumer].compatibility_versions ?? {})
      .map(({ source_product }) => source_product)
      .filter((owner) => products[owner]?.exact_extension_runtime === runtime),
  );
  if (providers.size > 1)
    throw new Error(
      'ambiguous host providers for ' +
        consumer +
        ' -> ' +
        runtime +
        ': ' +
        [...providers].sort().join(', '),
    );
  return providers.values().next().value;
}

function sdkDefault(products, consumer, producer) {
  const sdk = products[consumer];
  const dependency = products[producer];
  if (sdk.kind !== 'sdk') return false;
  // A platform adapter embedding this SDK's exact host is part of the
  // extension installation, even when the adapter has its own version.
  return (
    sdk.exact_extension_runtime === producer ||
    typeof dependency?.exact_extension_runtime === 'string' ||
    (typeof sdk.exact_extension_runtime === 'string' &&
      dependency?.embedded_payload_products?.includes(sdk.exact_extension_runtime) === true)
  );
}

export function isDefaultExtensionRequirement(products, consumer, producer) {
  return (
    hostProvider(products, consumer, producer) !== undefined ||
    sdkDefault(products, consumer, producer)
  );
}

export function releaseDependencyPlan(
  products,
  selectedProducts,
  {
    entries = compatibilityVersionEntries(products, { requireSourceProduct: true }),
    buildBound = buildBoundCompatibilityProducts(products),
    readValue = compatibilityVersionValue,
  } = {},
) {
  const selected = new Set(selectedProducts);
  const plan = entries.map((entry) => {
    const { product, sourceProduct } = entry;
    if (selected.has(product) && buildBound.get(product)?.has(sourceProduct))
      return { ...entry, version: products[sourceProduct].version, binding: 'compiled-input' };

    // A private protocol can change when both packages ship. Use the actual
    // candidate versions, without selecting any additional products.
    if (selected.has(product) && entry.publicSupport === false) {
      const sdk = hostProvider(products, product, sourceProduct);
      if (sdk && selected.has(sdk)) return { ...entry, binding: 'sdk-host', sdk };
      if (!sdk && selected.has(sourceProduct) && !sdkDefault(products, product, sourceProduct))
        return { ...entry, version: products[sourceProduct].version, binding: 'co-released' };
    }
    return { ...entry, version: readValue(entry), binding: 'declared-requirement' };
  });

  // Resolve the SDK first, independent of declaration order. Multiple files
  // can represent one requirement, but must agree on its final value.
  return plan.map((edge) => {
    if (edge.binding !== 'sdk-host') return edge;
    const { sdk, ...requirement } = edge;
    const versions = new Set(
      plan
        .filter((link) => link.product === sdk && link.sourceProduct === edge.sourceProduct)
        .map((link) => link.version),
    );
    if (versions.size !== 1 || versions.has(undefined))
      throw new Error('missing or ambiguous exact host requirement for ' + sdk);
    return { ...requirement, version: versions.values().next().value };
  });
}

export function requirePublicSupportTransition({
  product,
  before,
  after,
  previousSupport,
  nextSupport,
}) {
  if (before === '0.0.0' || previousSupport === nextSupport) return;
  const prior = before.split('.').map(Number);
  const next = after.split('.').map(Number);
  const breaking = prior[0] === 0 ? next[0] > 0 || next[1] > prior[1] : next[0] > prior[0];
  if (!breaking)
    throw new Error(
      `${product} removes exact public support ${previousSupport}; ${before} -> ${after} must satisfy the repository's breaking-version policy`,
    );
}
