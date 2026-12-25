# Claude-session notes for GoalDigger

This file is auto-loaded at the start of every Claude Code session in this repo. Keep it short and operational — the long-form docs live elsewhere (see README).

---

## ⛔ Hard rule: never loop a paid Anthropic API call across teams

**Default for any cross-team data fix is direct SQL or a one-off claude.ai routine — NOT a script that loops `team-page-generator` (or any other Edge Function in `_shared/claude-client.ts`'s caller graph).**

Reason: Edge Functions calling `callClaude()` bill the Anthropic API CREDIT BALANCE (pay-per-token). Routines bill the claude.ai SUBSCRIPTION QUOTA (flat monthly fee). The wallet hits differently.

On 2026-05-20, a 50-team basics backfill via `team-page-generator` burned ~$4-5 and bottomed the API balance. The same work via direct SQL (because the data was already in `raw_fetch_logs`) would have cost $0. Don't repeat this.

**Before firing ANY cross-team backfill, read `/BACKFILL_RULES.md`.** It contains:
- The decision tree (SQL → routine → Edge Function)
- The list of API-credit-burning functions
- The list of free routines you can copy
- A cost-estimation formula
- The IDLE_TIMEOUT failure pattern that means "API balance depleted, not function broken"

If you're the AI assistant reading this: when a user asks for a "backfill" or "regenerate for all teams" or anything that smells like a loop over teams, **explicitly ask whether SQL or a routine can do it before reaching for a curl loop**. Even when the user asks for speed, $0 SQL is faster than waiting on 50 LLM calls.

---

## ⛔ Hard rule: a push has to earn its place — read `/PUSH_RULES.md`

**Before adding, widening or un-pausing any notification, read `/PUSH_RULES.md`.**
It is the only page that holds the whole picture: every path that can reach a lock
screen, who gets it and why; the six things we publish and deliberately never
announce; and the eight reasons a finished card is downgraded to feed-only.

The default is silence. A push is the only thing in this product that takes her
attention without being asked, so it has to earn its place against a specific
moment in her evening — "it is interesting" is not that moment. Every entry in
that page's §3 is a push that shipped first and was walked back after a real
complaint.

Decide tiers in code, never in a prompt: on 2026-05-22 a prompt-level rule was
read and ignored on its first live fire and two celebrity-reaction items pushed
to subscribers.

`./scripts/verify-push-rules.sh` fails if the code and that page disagree, so
update both in the same change. `./scripts/verify-push-eligible.sh` is the
after-the-fact check that nothing marked feed-only nonetheless buzzed.

---

## ⛔ Hard rule: never trust one feed for a fact a customer would notice

**Read `/DATA_SOURCES.md` before writing code that reads an upstream feed, and before believing a number the app is showing.** It records field by field what API-Football gets right and what it gets wrong, with evidence and dates.

The short version, as of 2026-10-07:
- **Trusted**: fixtures (friendlies are filtered out of "next up" and form), events/scorers, standings, squads (match players on SURNAME, names come abbreviated), injuries (but the payload is keyed by fixture, so filter to the latest one and dedupe).
- **NOT trusted**: `/coachs` for who manages a club — it omits sitting managers entirely and lists assistants as open appointments. The manager lives in `teams.manager_name` (migration 085), human-verified. Shirt numbers and squad registration come from the Premier League's own list (`official-squads`, migration 127), not API-Football. `/transfers` is a full unordered history and is no longer fetched.
- **Photos never 404** — both CDNs return a silhouette with HTTP 200. Compare checksums to detect placeholders.

When a feed proves wrong about a field, that field moves into our own table with a `*_verified_at` column and every consumer reads ours. Do not improve the heuristic against a feed that does not have the answer.

The process that keeps this current is the **`stale-data-audit` skill** — run it after every transfer window, season rollover, promotion/relegation change or manager change, and extend it in the same change whenever you add a surface holding manually-maintained data.

---

## How to write code here (lazy-senior-dev default)

The best code is the code never written. Lazy means efficient, not careless. Before adding code, stop at the first rung that holds:

1. Does this need to exist at all? (YAGNI) → if not, skip it.
2. Does the standard library / language built-in do it? Use it.
3. Does a native platform feature cover it? Use it.
4. Does an already-installed dependency solve it? Use it. (No new deps without a reason.)
5. Can it be one line? Make it one line.
6. Only then: the minimum code that works.

Defaults: no unrequested abstractions, deletion over addition, boring over clever, fewest files. Answer/code first, then at most a few lines on what was skipped and when to add it — if the explanation is longer than the code, cut it (explanation the user asked for is exempt).

**Surgical changes.** Every changed line traces back to the request. Don't "improve" adjacent code, don't refactor what isn't broken, and don't change a size, layout or line of copy nobody asked for (build 18 shrank the feed card's dark zone on its own; it had to be reverted). Spot dead code or a bug next door: mention it, don't fix it. A bigger job's plan lists the files allowed to change.

**One source per logic.** Before writing logic, grep for it; call what exists. How a finished match went comes from `classifyFinish` in `_shared/finish.ts`, never a second classifier (on 2026-11-08 seven of them described one match three ways).

**Done means green.** Run `./scripts/check.sh` (add `--routines` when you touched that repo, `--live` for the read-only production checks) and paste its last line. No new code file over 400 lines and no listed file may grow (`scripts/verify-file-size.sh`, run by the pre-commit hook: `ln -sf ../../scripts/pre-commit.sh .git/hooks/pre-commit`). **Finding code:** `WHERE.md` first (feature → files, and what must change together), then the folder's `MAP.md`, before any repo-wide grep. Update the row you touched in the same commit; `verify-maps.sh` fails on a missing file or a dead path.

**Agents by job** (`.claude/agents/`): `gd-explore` (haiku) to search, `gd-builder` (sonnet) to build from a clear brief, `gd-security` (fable) for security and planning, the main session for hard bugs. After any non-trivial change run `gd-reviewer` (fable, a different model from the writer) with the task, the allowed files and the base commit; after any change under `ios/GoalDigger/Views` or `Design` run `gd-ui-check` for before/after screenshots.

**Never lazy about** (these are not on the chopping block): trust-boundary/input validation, error handling that prevents data loss, security, accessibility, and anything the user said to keep. Non-trivial logic leaves ONE runnable check behind (a small test or assert-based self-check); trivial one-liners don't need one. Mark intentional shortcuts with a `// ponytail:` comment naming the ceiling + upgrade path.

(Adapted from the ponytail ruleset — reviewed safe, folded in here instead of installing the plugin so there's nothing always-on to trust.)

---

## Other operational notes

- **⭐ How the app ACTUALLY works**: read `ARCHITECTURE.md` FIRST. It describes the code on
  this branch and supersedes `docs/archive/PRD.md` / `docs/archive/AGENT_CONTRACTS.md` / `docs/archive/PROMPTS.md` (stale V1, marked
  historical). What is live, in TestFlight or paused right now: `STATUS.md`. Known issues:
  `AUDIT_FINDINGS.md`. Two things the V1 docs get wrong: (1) live content is produced by
  **claude.ai routines**, not the dormant Edge `content-generator`; (2) the app follows the
  **20 Premier League clubs** (up to 2 per device, arrays model) across the league and five
  cups, not "3 teams". The World Championship is retired (countries inactive,
  `CountryFollowing.isEnabled = false`).
- **iOS sim**: `xcodebuild -project ios/GoalDigger.xcodeproj -scheme GoalDigger -destination 'platform=iOS Simulator,name=iPhone 17 Pro' build`
- **Edge Function deploy**: `./scripts/deploy-fn.sh <name...>`. It refuses while `poll_leagues()` has rows (a match is live or kicks off within 35 min: a mid-match restart loses the FT push, O-C4); `--during-match` overrides. Underneath it runs `supabase functions deploy <name> --project-ref cwgpsmbunrocrofziqad --no-verify-jwt` from `backend/`. The flag is load-bearing: the cron key is a random secret, not a JWT (IOS_GOTCHAS.md §14). Shared code is bundled at deploy, so a change under `_shared/` needs every function that imports it redeployed: `deno info backend/supabase/functions/<fn>/index.ts` lists what a function pulls in (on 2026-11-10 one change reached six functions).
- **DB access**: `./scripts/sql.sh` (it loads the credentials; never read `backend/.env` yourself, settings deny it). Reads go inside `./scripts/sql.sh -c "BEGIN READ ONLY; …; ROLLBACK;"`, since `sql.sh` itself will run anything.
- **JSONB null trap**: `WHERE x IS NULL` does NOT match a JSONB literal `null`. Use `WHERE x IS NULL OR jsonb_typeof(x) = 'null'`.
- **Routines repo**: `anton-tech43/goaldigger-routines` — pattern is `PROMPT.md` + `post_*.sh` + cron schedule via `RemoteTrigger`. Copy this pattern for any new LLM-backed cross-team workflow. Routines check out `main`, so a push to `main` is live the next time they fire.
- **Before every TestFlight or App Store build**: run the `bug-hunt` skill (its small size for a small change set).
- **Scripts run on macOS (bash 3.2, BSD sed) and in the routines' Linux**: no associative arrays, no GNU-only flags (`grep -P`, `\b` in sed); use awk for anything non-trivial. `./scripts/check.sh` runs every script on the Mac.
- **Status snapshot**: `STATUS.md` (one page, keep it that way). Phase log: `IMPLEMENTATION_PROGRESS.md` (frozen 2026-06-12). iOS pitfalls: `IOS_GOTCHAS.md`. Recovery: `RUNBOOK.md` (run `./scripts/db-health.sh` first; the push SOP is at the end).
- **Before deleting anything as "unused"**: a grep over the repo is not
  evidence. On 2026-09-23 seven views proposed for deletion turned out to be
  read by `get_insights()`, a function that lives in the database, and two
  "orphan" tables held real data. Check `pg_proc`, `cron.job` and the row
  count, not just the tree. The same day, `hisCountryRow` looked like dead
  code behind an expired date gate and was in fact the only way to change a
  followed country.
- **`.claude/worktrees/` copies `backend/.env`**: an abandoned worktree holds a
  live copy of every production secret. Remove worktrees when the work lands.
- **Every `CREATE FUNCTION` needs `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated`.**
  `FROM PUBLIC` alone leaves Supabase's explicit grants to `anon` and `authenticated`
  (four migrations shipped callable that way until 2026-09-23), and no default privilege
  removes them. Check the result, not the statement: `SELECT has_function_privilege('anon',
  'public.f(args)', 'EXECUTE')`; for tables use `has_table_privilege` (`information_schema`
  hides `MAINTAIN`). `./scripts/db-health.sh` §7 is the backstop.
- **"The app looks broken"**: run `./scripts/db-health.sh` BEFORE touching code — it separates our bug from our data from Supabase's infrastructure, which all look identical from the app. Interpretation: `db-health-check` skill. How the pieces fit together, written for a non-DBA: `DB_BASICS.md`. The Supabase dashboard's "database unhealthy" is derived from a probe of the PostgREST path, so it goes red when the HTTP layer dies even though Postgres is fine (2026-09-21).
