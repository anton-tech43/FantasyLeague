#!/usr/bin/env bash
# verify-maps.sh — does every mapped code folder's MAP.md still match the folder?
#
# A MAP.md is the first thing an agent reads in a folder: one line per file,
# what must never change, which tests cover it. It is only worth reading if it
# is true, so three things must hold for every folder in MAPPED:
#   1. the folder has a MAP.md;
#   2. every code file in it (recursively, tests excluded) is named in the map,
#      in backticks, by its path relative to the folder;
#   3. every backticked path in the map that names a file exists (relative to
#      the folder or the repo root).
# Behaviour lives in ARCHITECTURE.md; a map links to it rather than repeat it.
#
# Read-only. No network, no database. Exit = number of failures.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1

MAPPED="
backend/supabase/functions/_shared
backend/supabase/functions/match-watcher
backend/supabase/functions/team-page-generator
ios/GoalDigger/Models
ios/GoalDigger/Services
ios/GoalDigger/Views
"

fails=0

for dir in $MAPPED; do
  map="$dir/MAP.md"
  if [ ! -f "$map" ]; then echo "  FAIL  $map is missing"; continue; fi
  named=$(grep -oE '`[^` ]+`' "$map" | tr -d '`')

  git ls-files -- "$dir" | grep -E '\.(ts|swift)$' | grep -vE '\.test\.ts$' | while IFS= read -r f; do
    rel=${f#"$dir"/}
    grep -qxF "$rel" <<<"$named" || echo "  FAIL  $map does not name \`$rel\`"
  done

  grep -E '\.(ts|swift|md|sh|sql|json)$' <<<"$named" | while IFS= read -r p; do
    [ -e "$dir/$p" ] || [ -e "$p" ] || echo "  FAIL  $map names \`$p\`, which does not exist"
  done
done > "${TMPDIR:-/tmp}/verify-maps.$$"
fails=$((fails + $(grep -c FAIL "${TMPDIR:-/tmp}/verify-maps.$$")))
cat "${TMPDIR:-/tmp}/verify-maps.$$"; rm -f "${TMPDIR:-/tmp}/verify-maps.$$"

[ "$fails" -eq 0 ] && echo "  OK    every mapped folder's MAP.md names all its files, and nothing that is gone"
exit "$fails"
