#!/usr/bin/env bash
# pre-commit.sh — the git pre-commit hook: secrets first, then file sizes.
# Both look at what is staged, not the working tree, so another session's
# half-finished edit in this checkout cannot block your commit.
#
# Install (a symlink, so the hook can never go stale against this file):
#   ln -sf ../../scripts/pre-commit.sh .git/hooks/pre-commit
set -uo pipefail
dir="$(git rev-parse --show-toplevel)/scripts"

"$dir/pre-commit-secret-scan.sh" || exit 1
# a worktree cut before this check existed has no script to run yet
[ -x "$dir/verify-file-size.sh" ] || exit 0
out=$(VERIFY_FILE_SIZE_STAGED=1 "$dir/verify-file-size.sh") || {
  grep FAIL <<<"$out"
  echo "pre-commit: file size check failed (scripts/verify-file-size.sh)"
  exit 1
}
