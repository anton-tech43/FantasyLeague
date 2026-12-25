#!/usr/bin/env bash
# verify-maps.sh — does every mapped code folder's MAP.md still match the folder?
#
# A MAP.md is the first thing an agent reads in a folder: one line per file,
# what must never change, which tests cover it. It is only worth reading if it
# is true, so three things must hold for every folder in MAPPED:
#   1. the folder has a MAP.md;
#   2. every code file in it (recursively, tests excluded) is named in the map,
#      in backticks, by its path relative to the folder. Files under a deeper
#      mapped folder are that map's job. scripts/ means .sh, tools/ .py and .sh.
#      backend/supabase/functions only has to name each function folder;
#   3. every backticked path in the map that names a file exists (relative to
#      the folder or the repo root).
# And every path in WHERE.md, the feature index, must exist.
# Behaviour lives in ARCHITECTURE.md; a map links to it rather than repeat it.
#
# Read-only. No network, no database. Exit = number of failures.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1

MAPPED="
backend/supabase/functions
backend/supabase/functions/_shared
backend/supabase/functions/match-watcher
backend/supabase/functions/team-page-generator
ios/GoalDigger
ios/GoalDigger/Design
ios/GoalDigger/Models
ios/GoalDigger/Services
ios/GoalDigger/Views
scripts
tools
"

fails=0

for dir in $MAPPED; do
  map="$dir/MAP.md"
  if [ ! -f "$map" ]; then echo "  FAIL  $map is missing"; continue; fi
  named=$(grep -oE '`[^` ]+`' "$map" | tr -d '`')

  # Deeper mapped folders, whose files this map does not have to name.
  deeper=$(for d in $MAPPED; do case $d in ("$dir"/*) echo -n "$d/ ";; esac; done)

  case $dir in
    backend/supabase/functions)
      git ls-files -- "$dir" | awk -v p="$dir/" '{ sub(p, ""); if (split($0, a, "/") > 1) print a[1] "/" }' | sort -u ;;
    *)
      case $dir in scripts) ext='sh' ;; tools) ext='py|sh' ;; *) ext='ts|swift' ;; esac
      git ls-files -- "$dir" | grep -E "\.($ext)\$" | grep -vE '\.test\.ts$|^tools/portraits/manifest/|^tools/.*/test_' |
        awk -v skip="$deeper" -v p="$dir/" 'BEGIN { n = split(skip, s, " ") }
          { for (i = 1; i <= n; i++) if (s[i] != "" && index($0, s[i]) == 1) next; print substr($0, length(p) + 1) }' ;;
  esac | while IFS= read -r rel; do
    grep -qxF "$rel" <<<"$named" || echo "  FAIL  $map does not name \`$rel\`"
  done

  grep -E '\.(ts|swift|md|sh|sql|json|py)$' <<<"$named" | while IFS= read -r p; do
    [ -e "$dir/$p" ] || [ -e "$p" ] || echo "  FAIL  $map names \`$p\`, which does not exist"
  done
done > "${TMPDIR:-/tmp}/verify-maps.$$"
# WHERE.md (feature -> files): every path with a slash must exist.
grep -oE '`[A-Za-z][^` ]*/[^` ]*`' WHERE.md | tr -d '`' | sort -u | while IFS= read -r p; do
  [ -e "$p" ] || echo "  FAIL  WHERE.md names \`$p\`, which does not exist"
done >> "${TMPDIR:-/tmp}/verify-maps.$$"
fails=$((fails + $(grep -c FAIL "${TMPDIR:-/tmp}/verify-maps.$$")))
cat "${TMPDIR:-/tmp}/verify-maps.$$"; rm -f "${TMPDIR:-/tmp}/verify-maps.$$"

[ "$fails" -eq 0 ] && echo "  OK    every mapped folder's MAP.md names all its files, and nothing that is gone"
exit "$fails"
