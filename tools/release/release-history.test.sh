#!/usr/bin/env bash
set -euo pipefail
source_root="$(git rev-parse --show-toplevel)"
repo="$(mktemp -d)"
trap 'rm -rf "$repo"' EXIT
cd "$repo"
git init -q
git config user.name Fixture
git config user.email fixture@example.invalid
mkdir blue red
printf '%s' '{"packages":{"blue":{"component":"alpha"},"red":{"component":"beta"}}}' > release-please-config.json
printf '%s' '{"blue":"1.0.0","red":"8.0.0"}' > .release-please-manifest.json
printf 1.0.0 > blue/VERSION
printf 0.5.0 > blue/PIN
printf 8.0.0 > red/VERSION
printf 9.0.0 > red/PIN
printf 7.0.0 > red/VERSION
printf '%s' '{"blue":"1.0.0","red":"7.0.0"}' > .release-please-manifest.json
git add .
git commit -qm fixture
git tag beta-v7.0.0
# The transitive pin must not share a commit with any current or latest tag.
git commit --allow-empty -qm 'publish historical addon'
git tag -a addon-v0.5.0 -m 'addon pinned by historical alpha'
printf 8.0.0 > red/VERSION
printf '%s' '{"blue":"1.0.0","red":"8.0.0"}' > .release-please-manifest.json
git add .
git commit -qm fixture
git tag alpha-v1.0.0
git tag beta-v8.0.0
mv blue temp
mv red blue
mv temp red
printf '%s' '{"packages":{"red":{"component":"alpha"},"blue":{"component":"beta"}}}' > release-please-config.json
printf '%s' '{"red":"1.1.0","blue":"8.0.0"}' > .release-please-manifest.json
printf 1.1.0 > red/VERSION
printf 7.0.0 > red/PIN
printf 0.6.0 > red/NEW_PIN
git add .
git commit -qm fixture
git tag addon-v0.6.0
git show-ref --tags --dereference > tag-refs
git log --no-walk --tags --format='%H %P' > tag-commits
cd "$source_root"
bun tools/release/release-history.test.mts prepare "$repo"
# Move the latest lightweight tag immediately after inventory, before describe.
FIXTURE_GIT="$(command -v git)"
export FIXTURE_GIT
mkdir "$repo/bin"
cat > "$repo/bin/git" <<'SH'
#!/usr/bin/env bash
set -eu
"$FIXTURE_GIT" "$@"
if [[ "$1" == -C && "${3:-}" == show-ref && "${4:-}" == --tags ]]; then
  "$FIXTURE_GIT" -C "$2" tag -f beta-v8.0.0 beta-v7.0.0 >/dev/null
fi
SH
chmod +x "$repo/bin/git"
PATH="$repo/bin:$PATH" bash tools/release/with-product-history.sh "$repo" HEAD '' "$repo/graph.json" \
  bash -ec 'git -C "$1" tag -f addon-v0.5.0 HEAD >/dev/null
    bun tools/release/release-history.test.mts assert "$1"' _ "$repo"
echo 'Release history: actual directory swap preserves tagged component versions and pins'

# Git's batch format is byte-counted, including NUL, non-UTF8 and empty blobs.
printf 'a\0b\n\377' > "$repo/blue/binary file"
: > "$repo/blue/empty"
git -C "$repo" add blue
git -C "$repo" commit -qm 'fixture with binary and empty blobs'
printf '%s\0' 'blue/binary file' blue/empty red/VERSION > "$repo/paths"
bun tools/release/release-history.mts blobs "$repo" HEAD "$repo/paths" "$repo/snapshot"
for file in 'blue/binary file' blue/empty red/VERSION; do
  cmp "$repo/$file" "$repo/snapshot/$file"
done
printf '%s\0' blue/missing >> "$repo/paths"
if bun tools/release/release-history.mts blobs "$repo" HEAD "$repo/paths" "$repo/snapshot" 2>"$repo/error"; then
  echo 'a missing required blob passed release history verification' >&2
  exit 1
fi
grep -q 'missing historical blob HEAD:blue/missing' "$repo/error"
