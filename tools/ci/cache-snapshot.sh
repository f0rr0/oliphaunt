#!/usr/bin/env bash
# Capture before and after a comparable main run. The optional run ID adds
# job and step timing, including failed and skipped gates. No log scraping.
set -euo pipefail
if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [[ ! "$1" =~ ^[0-9]+$ ]]; }; then
  echo 'usage: bash tools/ci/cache-snapshot.sh [RUN_ID]' >&2
  exit 2
fi
snapshot="$(mktemp -d)"
trap 'rm -rf "$snapshot"' EXIT
gh api --paginate --slurp 'repos/{owner}/{repo}/actions/caches?per_page=100' > "$snapshot/pages"
if [ "$#" -eq 1 ]; then
  gh run view "$1" --json databaseId,headSha,event,attempt,startedAt,conclusion,jobs > "$snapshot/run"
else
  echo null > "$snapshot/run"
fi
jq -n --slurpfile pages "$snapshot/pages" --slurpfile run "$snapshot/run" '
  [$pages[0][].actions_caches[]] | unique_by(.id) | sort_by(.size_in_bytes) | reverse |
  {
    observed_at: (now | todate),
    retained_bytes: (map(.size_in_bytes) | add // 0),
    entries: map({id, key, ref, version, size_in_bytes, created_at, last_accessed_at}),
    run: $run[0]
  }
'
