#!/usr/bin/env bash
set -euo pipefail
source_root="$(git rev-parse --show-toplevel)"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
cd "$scratch"
git init -q
git config user.name Fixture
git config user.email fixture@example.invalid
git commit --allow-empty -qm first
git rev-parse HEAD > first
git tag product-v0.1.0
git tag liboliphaunt-native-v0.1.0
git commit --allow-empty -qm release
git rev-parse HEAD > expected-head
git tag -a inner -m release
git -c advice.nestedTag=false tag -a product-v0.2.0 -m nested inner
git tag oliphaunt-swift-v0.7.0
git commit --allow-empty -qm 'SwiftPM projection'
git tag -a 0.7.0 -m SwiftPM
printf payload > blob
git tag product-v0.3.0 "$(git hash-object -w blob)"
mkdir -p extensions/contrib tools/release tools/dev
printf fixture > extensions/contrib/carriers.toml
git add extensions/contrib/carriers.toml
git commit -qm 'add contrib carrier'
git tag -a liboliphaunt-native-v0.2.0 -m 'with contrib'
mkdir src
git mv extensions src/extensions
git commit -qm 'move source under src'
git tag liboliphaunt-native-v0.3.0
cp "$source_root/tools/release/git-tag-snapshot.sh" tools/release/
cp "$source_root/tools/release/with-release-tags.sh" tools/release/
cp "$source_root/tools/release/with-product-history.sh" tools/release/
cp "$source_root/tools/release/check-release-versions.sh" check.sh
cat > tools/dev/bun.sh <<'SH'
#!/usr/bin/env bash
set -eu
# This tag-only repository has no products or historical product files.
case "$1:${2:-}" in
  */release-graph.mts:--history-inputs)
    : > "$OLIPHAUNT_PRODUCT_HISTORY/prefixes"
    : > "$OLIPHAUNT_PRODUCT_HISTORY/current-tags"
    exit 0 ;;
  */release-history.mts:files)
    for directory in "$OLIPHAUNT_PRODUCT_HISTORY"/trees/*; do : > "$directory/selected"; done
    exit 0 ;;
esac
printf '%s' "$RELEASE_HEAD_COMMIT" > head
cp "$RELEASE_TAG_REFS" refs
cp "$RELEASE_TAG_COMMITS" commits
cp "$RELEASE_TAG_CONTRIB" contrib
SH
RELEASE_HEAD_COMMIT="$(cat first)" bash check.sh --head-ref "$(cat expected-head)"
cd "$source_root"
TEST_TAG_ROOT="$scratch" bash tools/dev/bun.sh test ./tools/release/release-version-tags.test.mts
