#!/usr/bin/env bash
# verify-file-size.sh — no new big files, and the big ones may only shrink.
#
# An agent reads a whole file to change one line in it; a 3,600-line file is
# where fixes land in one copy and miss the other. So: a code file that is not
# in scripts/file-size-baseline.txt may be at most LIMIT lines, and a file that
# is in it may not grow past its recorded count. Tests, migrations and vendored
# code do not count.
#
#   ./scripts/verify-file-size.sh            check (exit = number of failures);
#                                            VERIFY_FILE_SIZE_STAGED=1 counts
#                                            the staged copy (the hook does)
#   ./scripts/verify-file-size.sh --update   lower baseline counts to the
#                                            current size and drop entries that
#                                            fit the limit; never raises one
#
# Raising a count or adding an entry is a hand edit with a reason after `#`,
# and the reviewer sees it in the diff. Self-test: test-verify-file-size.sh.
# Read-only (apart from --update). No network, no database.
set -uo pipefail

ROOT="${VERIFY_FILE_SIZE_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
BASELINE="$ROOT/scripts/file-size-baseline.txt"
LIMIT=400
cd "$ROOT" || exit 1

files() {
  git ls-files -- 'backend/supabase/functions/*.ts' 'ios/GoalDigger/*.swift' 'scripts/*.sh' 'scripts/*.py' \
    | grep -vE '(\.test\.ts$|/test_[^/]*$|_test\.py$|/test-[^/]*\.sh$|/vendor/)'
}

# baseline: "<lines> <path>  # reason" → "<path> <lines>"
# (the sentinel keeps awk's first-file test true when the baseline is empty)
base() { echo "/dev/null 0"; [ -f "$BASELINE" ] && sed -e 's/#.*//' "$BASELINE" | awk 'NF>=2 {print $2, $1}'; }

if [ "${1:-}" = "--update" ]; then
  tmp=$(mktemp)
  while IFS= read -r line; do
    case "$line" in ''|\#*) echo "$line"; continue;; esac
    n=$(awk '{print $1}' <<<"$line"); p=$(awk '{print $2}' <<<"$line")
    rest=$(sed -E 's/^[[:space:]]*[0-9]+[[:space:]]+[^[:space:]]+//' <<<"$line")
    [ -f "$p" ] || continue
    cur=$(wc -l < "$p" | tr -d ' ')
    [ "$cur" -le "$LIMIT" ] && continue
    [ "$cur" -lt "$n" ] && n=$cur
    echo "$n $p$rest"
  done < "$BASELINE" > "$tmp"
  mv "$tmp" "$BASELINE"
  echo "baseline lowered where files shrank: $BASELINE"
  exit 0
fi

# macOS ships bash 3.2 (no associative arrays), so the join is awk's.
out=$(awk -v limit="$LIMIT" '
  FNR == NR { allowed[$1] = $2; next }
  {
    cur = $1; f = $2
    if (f in allowed) {
      if (cur > allowed[f] + 0) { printf "  FAIL  %s grew to %d lines (baseline %d): move the new code to its own file\n", f, cur, allowed[f]; fails++ }
      else if (cur < allowed[f] + 0) shrunk++
    } else if (cur > limit) { printf "  FAIL  %s is %d lines (limit %d for files not in the baseline): split it\n", f, cur, limit; fails++ }
  }
  END {
    if (shrunk) printf "  note  %d baseline file(s) shrank: run with --update to lock that in\n", shrunk
    if (!fails) printf "  OK    no file over %d lines outside the baseline, none grew\n", limit
    exit fails > 0
  }' <(base) <(files | while IFS= read -r f; do
      if [ -n "${VERIFY_FILE_SIZE_STAGED:-}" ]; then echo "$(git show ":$f" 2>/dev/null | wc -l | tr -d ' ') $f"
      elif [ -f "$f" ]; then echo "$(wc -l < "$f" | tr -d ' ') $f"; fi
    done))
status=$?
echo "$out"
[ "$status" -eq 0 ] && exit 0
exit "$(grep -c '  FAIL  ' <<<"$out")"
