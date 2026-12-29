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
  return Object.values(products[consumer].compatibility_versions ?? {}).find(
    ({ source_product }) => products[source_product]?.exact_extension_runtime === runtime,
  )?.source_product;
}

export function isDefaultExtensionRequirement(products, consumer, producer) {
  if (hostProvider(products, consumer, producer)) return true;
  return (
    products[consumer]?.kind === 'sdk' &&
    (products[consumer].exact_extension_runtime === producer ||
      typeof products[producer]?.exact_extension_runtime === 'string' ||
      (consumer === 'oliphaunt-wasix-ts' && producer === 'oliphaunt-wasix-napi'))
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
  return entries.map((entry) => {
    const compiled =
      selected.has(entry.product) && buildBound.get(entry.product)?.has(entry.sourceProduct);
    const { product, sourceProduct } = entry;
    if (compiled)
      return { ...entry, version: products[sourceProduct].version, binding: 'compiled-input' };

    // A private protocol can change when both packages ship. Use the actual
    // candidate versions, without selecting any additional products.
    if (selected.has(product) && entry.publicSupport === false) {
      const sdk = hostProvider(products, product, sourceProduct);
      if (sdk && selected.has(sdk)) {
        const host = entries.find(
          (link) => link.product === sdk && link.sourceProduct === sourceProduct,
        );
        if (!host) throw new Error('missing exact host requirement for ' + sdk);
        return { ...entry, version: readValue(host), binding: 'sdk-host' };
      }
      if (
        selected.has(sourceProduct) &&
        !isDefaultExtensionRequirement(products, product, sourceProduct)
      )
        return { ...entry, version: products[sourceProduct].version, binding: 'co-released' };
    }
    return { ...entry, version: readValue(entry), binding: 'declared-requirement' };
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
