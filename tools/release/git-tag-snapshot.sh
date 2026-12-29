#!/usr/bin/env bash
# Git hooks and release-intent checks can supply their own repository or
# object directory. Keep those for source reads only. Preserve alternates so
# a temporary object store can still resolve its original parent commits.
tag_git() (
  local state="$1"
  shift
  unset GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_INDEX_FILE
  git --git-dir="$state/tags.git" -c core.hooksPath=/dev/null "$@"
)

# Use Git's own peeling and describe rules against one private ref namespace.
# The caller owns a fresh temporary directory. No refs in the source are written.
snapshot_tags() {
  local repo="$1" state="$2" status shallow
  git -C "$repo" show-ref --tags --dereference > "$state/tag-refs" || {
    status=$?; [[ "$status" == 1 ]] || return "$status"
  }
  tag_git "$state" init --bare --quiet --template= "$state/tags.git"
  git -C "$repo" rev-parse --path-format=absolute --git-path objects > "$state/tags.git/objects/info/alternates"
  shallow="$(git -C "$repo" rev-parse --path-format=absolute --git-path shallow)"
  if [[ -f "$shallow" ]]; then cp "$shallow" "$state/tags.git/shallow"; fi
  # Only original tag objects are refs. Git peels annotated tags itself.
  awk '$2 !~ /\^\{\}$/ {print "create", $2, $1}' "$state/tag-refs" |
    tag_git "$state" update-ref --stdin
}
