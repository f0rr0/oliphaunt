#!/usr/bin/env bash
set -euo pipefail
[[ "$#" -gt 0 ]] || { echo 'usage: with-release-tags.sh COMMAND [ARGS...]' >&2; exit 2; }
scratch="$(mktemp -d "${TMPDIR:-/tmp}/oliphaunt-release-tags.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT
if [[ "$1" == --product-history ]]; then
  shift
  state="${OLIPHAUNT_PRODUCT_HISTORY:?missing product history}"
  { IFS= read -r -d '' repo; IFS= read -r -d '' _; IFS= read -r -d '' RELEASE_HEAD_COMMIT; } < "$state/context"
  [[ "$repo" == "$(pwd -P)" ]] || { echo 'product history belongs to another repository' >&2; exit 1; }
  export RELEASE_HEAD_COMMIT
else
  state="$scratch"
  # shellcheck source=tools/release/git-tag-snapshot.sh
  source "$(dirname "${BASH_SOURCE[0]}")/git-tag-snapshot.sh"
  snapshot_tags "$PWD" "$state"
fi
RELEASE_TAG_REFS="$state/tag-refs"
RELEASE_TAG_COMMITS="$scratch/commits"
RELEASE_TAG_CONTRIB="$scratch/contrib"
export RELEASE_TAG_REFS RELEASE_TAG_COMMITS RELEASE_TAG_CONTRIB
git --git-dir="$state/tags.git" log --no-walk --tags --format='%H %P' > "$RELEASE_TAG_COMMITS"
: > "$RELEASE_TAG_CONTRIB"
while read -r _ ref; do
  case "$ref" in
    *'^{}') continue ;;
    refs/tags/liboliphaunt-native-v*|refs/tags/liboliphaunt-wasix-v*)
      git --git-dir="$state/tags.git" ls-tree --name-only -z "$ref" -- src/extensions/contrib/carriers.toml extensions/contrib/carriers.toml > "$scratch/entry"
      present=false
      [[ ! -s "$scratch/entry" ]] || present=true
      printf '%s\0%s\0' "${ref#refs/tags/}" "$present" >> "$RELEASE_TAG_CONTRIB" ;;
  esac
done < "$RELEASE_TAG_REFS"
"$@"
