#!/usr/bin/env bash
# Runs scripts/verify-file-size.sh against a throwaway repo: a new big file
# and a baseline file that grew must fail; a file at the limit, a baseline
# file that shrank, tests and migrations must pass; --update only lowers.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/verify-file-size.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q .
mkdir -p scripts backend/supabase/functions/x backend/supabase/migrations
fail=0

lines() { seq "$1" > "$2"; git add -- "$2"; }
run() { VERIFY_FILE_SIZE_ROOT="$tmp" "$script" "$@" >/dev/null 2>&1; }
expect() { # <pass|fail> <label>
  if run; then got=pass; else got=fail; fi
  if [ "$got" = "$1" ]; then echo "  ok    $2"; else echo "  WRONG $2 (wanted $1, got $got)"; fail=1; fi
}

echo "500 backend/supabase/functions/x/big.ts  # test" > scripts/file-size-baseline.txt
lines 500 backend/supabase/functions/x/big.ts
lines 400 backend/supabase/functions/x/at-limit.ts
lines 900 backend/supabase/functions/x/big.test.ts
lines 900 backend/supabase/migrations/001.sql
expect pass "baseline file at its count, new file at the limit, tests and migrations ignored"

lines 501 backend/supabase/functions/x/big.ts
expect fail "baseline file grew"

lines 450 backend/supabase/functions/x/big.ts
lines 401 backend/supabase/functions/x/new.ts
expect fail "new file over the limit"

git rm -q --cached backend/supabase/functions/x/new.ts && rm backend/supabase/functions/x/new.ts
expect pass "baseline file shrank"

seq 600 > backend/supabase/functions/x/big.ts   # grown in the working tree, not staged
expect fail "working-tree growth counts by default"
if VERIFY_FILE_SIZE_STAGED=1 VERIFY_FILE_SIZE_ROOT="$tmp" "$script" >/dev/null 2>&1; then
  echo "  ok    staged mode ignores an unstaged edit"
else echo "  WRONG staged mode read the working tree"; fail=1; fi
lines 450 backend/supabase/functions/x/big.ts

run --update
if grep -q '^450 backend/supabase/functions/x/big.ts  # test$' scripts/file-size-baseline.txt; then
  echo "  ok    --update lowered the count and kept the reason"
else echo "  WRONG --update: $(cat scripts/file-size-baseline.txt)"; fail=1; fi

lines 300 backend/supabase/functions/x/big.ts
run --update
if [ ! -s scripts/file-size-baseline.txt ]; then echo "  ok    --update dropped a file that now fits the limit"
else echo "  WRONG --update kept: $(cat scripts/file-size-baseline.txt)"; fail=1; fi

exit $fail
