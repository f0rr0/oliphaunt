#!/usr/bin/env bash
set -euo pipefail
owner="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[[ "$#" -ge 5 ]] || { echo 'usage: with-product-history.sh REPO HEAD BASE GRAPH COMMAND [ARGS...]' >&2; exit 2; }
repo="$(cd -P "$1" && pwd)"; head_ref="$2"; base_ref="$3"; graph="$4"; shift 4
state="$(mktemp -d "${TMPDIR:-/tmp}/oliphaunt-product-history.XXXXXX")"
trap 'rm -rf "$state"' EXIT
export OLIPHAUNT_PRODUCT_HISTORY="$state"
reader="$owner/release-history.mts"
bash "$owner/../dev/bun.sh" "$owner/release-graph.mts" --history-inputs "$repo" "$graph"
# shellcheck source=tools/release/git-tag-snapshot.sh
source "$owner/git-tag-snapshot.sh"
snapshot_tags "$repo" "$state"
resolve_commit() {
  local ref="$1"
  case "$ref" in
    refs/tags/*) ;;
    HEAD|refs/*) git -C "$repo" rev-parse --verify --quiet --end-of-options "$ref^{commit}"; return ;;
    *)
      if git --git-dir="$state/tags.git" show-ref --verify --quiet "refs/tags/$ref"; then
        ref="refs/tags/$ref"
      else
        git -C "$repo" rev-parse --verify --quiet --end-of-options "$ref^{commit}"
        return
      fi ;;
  esac
  git --git-dir="$state/tags.git" rev-parse --verify --quiet --end-of-options "$ref^{commit}"
}
head="$(resolve_commit "$head_ref")"
empty=4b825dc642cb6eb9a060e54bf8d69288fbee4904
printf '%s\0%s\0%s\0' "$repo" "$head_ref" "$head" > "$state/context"
printf '%s\0%s\0%s\0%s\0%s\0%s\0' "$head_ref" "$head" "$head" "$head" "$empty" "$empty" > "$state/refs"
mkdir -p "$state/changes"
: > "$state/ancestors"
: > "$state/latest"
record_ref() {
  local ref="$1" commit
  commit="$(resolve_commit "$ref" || true)"
  printf '%s\0%s\0' "$ref" "$commit" >> "$state/refs"
  if [[ -n "$commit" ]]; then
    printf '%s\0%s\0' "$commit" "$commit" >> "$state/refs"
    # Multiple product tags commonly resolve to the same release commit.
    # Keep every ref, but compute ancestry only once for each distinct commit.
    if [[ ! -d "$state/trees/$commit" ]]; then
      mkdir -p "$state/trees/$commit"
      if git -C "$repo" merge-base --is-ancestor "$commit" "$head"; then printf '%s\n' "$commit" >> "$state/ancestors"; fi
    fi
  fi
  if [[ "${2:-}" == diff ]]; then
    [[ -n "$commit" ]] || { echo "Cannot resolve diff base: $ref" >&2; exit 1; }
    record_diff "$commit"
  fi
}
record_diff() {
  local commit="$1"
  [[ ! -f "$state/changes/$commit" ]] || return 0
  if [[ "$commit" == "$empty" ]]; then
    git -C "$repo" diff --name-only -z "$empty" "$head" -- > "$state/changes/$commit"
  else
    git -C "$repo" diff --name-only -z "$commit...$head" -- > "$state/changes/$commit"
  fi
}
record_diff "$empty"
if [[ -n "$base_ref" && "$base_ref" != "$empty" ]]; then record_ref "$base_ref" diff; fi
while IFS= read -r -d '' prefix; do
  tag="$(git --git-dir="$state/tags.git" describe --tags --always --abbrev=0 --match "${prefix}[0-9]*" "$head")"
  # --always returns an abbreviated object ID when no tag matches.
  if [[ "$tag" != "$prefix"[0-9]* ]]; then tag=""; fi
  printf '%s\0%s\0' "$prefix" "$tag" >> "$state/latest"
  if [[ -n "$tag" ]]; then record_ref "refs/tags/$tag" diff; fi
done < "$state/prefixes"
while IFS= read -r -d '' ref; do record_ref "$ref"; done < "$state/current-tags"
release="$(git -C "$repo" log -1 --format=%H '--grep=^chore(release): ' "$head" -- .release-please-manifest.json)"
if [[ -n "$release" ]]; then record_ref "$release"; fi
mkdir -p "$state/trees/$head"
for directory in "$state"/trees/*; do
  commit="${directory##*/}"
  git -C "$repo" ls-tree -r -z --name-only "$commit" > "$directory/files"
  if git -C "$repo" cat-file -e "$commit:release-please-config.json" 2>/dev/null; then
    mkdir -p "$directory/blobs"
    git -C "$repo" show "$commit:release-please-config.json" > "$directory/blobs/release-please-config.json"
  fi
done
bash "$owner/../dev/bun.sh" "$reader" files "$repo"
"$@"
