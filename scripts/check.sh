#!/usr/bin/env bash
# check.sh — every check that runs on this machine, one command, one verdict.
# CLAUDE.md: work is not "done" until this is green.
#
#   ./scripts/check.sh              offline checks; the iOS build when ios/ changed
#   ./scripts/check.sh --ios        always build iOS
#   ./scripts/check.sh --routines   also the goaldigger-routines guard tests
#   ./scripts/check.sh --live       also the read-only production checks
#                                   (db-health.sh, verify-push-eligible.sh)
#
# Exit = number of failed checks. Logs: $TMPDIR/gd-check/<name>.log
# Nothing here writes to production or calls a paid API.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1
LOGS="${TMPDIR:-/tmp}/gd-check"
mkdir -p "$LOGS"
ios=auto routines=0 live=0
for a in "$@"; do
  case "$a" in
    --ios) ios=1;; --routines) routines=1;; --live) live=1;;
    *) echo "unknown flag: $a"; exit 2;;
  esac
done

fails=0 ran=0
check() { # <name> <command...>
  local name=$1; shift
  local start=$SECONDS
  if "$@" > "$LOGS/$name.log" 2>&1; then
    printf '  \033[32mPASS\033[0m  %-28s %3ss\n' "$name" $((SECONDS-start))
  else
    printf '  \033[31mFAIL\033[0m  %-28s %3ss  (%s)\n' "$name" $((SECONDS-start)) "$LOGS/$name.log"
    tail -15 "$LOGS/$name.log" | sed 's/^/        /'
    fails=$((fails+1))
  fi
  ran=$((ran+1))
}

deno_check() {
  local f rc=0
  for f in backend/supabase/functions/*/index.ts; do deno check "$f" || rc=1; done
  return $rc
}

ios_changed() {
  # uncommitted, or committed since the last commit on the upstream branch
  local base
  base=$(git rev-parse -q --verify '@{upstream}' 2>/dev/null || git rev-parse HEAD~1)
  git status --porcelain -- ios/ | grep -v xcuserdata | grep -q . && return 0
  git diff --name-only "$base" HEAD -- ios/ | grep -v xcuserdata | grep -q .
}

ios_build() {
  xcodebuild -project ios/GoalDigger.xcodeproj -scheme GoalDigger \
    -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
    -derivedDataPath "$LOGS/dd" build
}

echo "check.sh at $(git rev-parse --short HEAD)"
check deno-test         deno test -A backend/supabase/functions/
check deno-check        deno_check
check push-rules        ./scripts/verify-push-rules.sh
check tracking-plan     ./scripts/verify-tracking-plan.sh
check club-history      python3 tools/myturn/validate_club_history.py
check arch-map          ./scripts/verify-arch-map.sh
[ -x scripts/verify-maps.sh ] && check folder-maps ./scripts/verify-maps.sh
check file-size         ./scripts/verify-file-size.sh
check file-size-selftest ./scripts/test-verify-file-size.sh
check secret-scan-selftest ./scripts/test-pre-commit-secret-scan.sh
if [ "$ios" = 1 ] || { [ "$ios" = auto ] && ios_changed; }; then
  check ios-build ios_build
else
  echo "  skip  ios-build                     (nothing under ios/ changed; --ios to force)"
fi
if [ "$routines" = 1 ]; then
  if [ -d ../goaldigger-routines ]; then
    check routines-guards bash -c 'cd ../goaldigger-routines && bash test_guards.sh'
  else
    echo "  FAIL  routines-guards              (../goaldigger-routines not found)"; fails=$((fails+1))
  fi
fi
if [ "$live" = 1 ]; then
  check db-health         ./scripts/db-health.sh
  check push-eligible     ./scripts/verify-push-eligible.sh
fi

if [ "$fails" -eq 0 ]; then echo "check.sh: all $ran checks passed"
else echo "check.sh: $fails of $ran checks FAILED"; fi
exit "$fails"
