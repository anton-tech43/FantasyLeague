# MAINTENANCE.md — GoalDigger twice-weekly upkeep routine

**What this is:** the checklist a cloud routine (`gd-maintenance`) follows twice a
week to keep GoalDigger alive and its data honest — autonomously, while nobody is
watching. It runs **Tuesday** (Pass A — drift & health) and **Friday** (Pass B —
freshness & content).

**What this is NOT:** a re-derivation of how the app works. It mostly *invokes*
things that already exist (`db-health-check` skill, `stale-data-audit` skill,
`scripts/*.sh`) and only itself covers the glue. Keep it thin — see §5.

---

## 0. Agent contract — the two hard rules (read every run)

Everything below obeys these. They come from `CLAUDE.md`, `DATA_SOURCES.md` and
`BACKFILL_RULES.md`; if this doc ever contradicts those, those win.

**Rule 1 — Source of truth per field, via `DATA_SOURCES.md`.**
Before changing any user-visible fact, look up where its truth lives.
- **Automatic source** (fixtures, events/scorers, standings, squads, injuries, our
  own `*_verified_at` tables, `raw_fetch_logs`) → **fix it yourself** via SQL,
  reading from that source. Log the before-value.
- **Human source** (manager = `teams.manager_name`, migration 085; a photo when both
  CDNs return only a silhouette; anything `DATA_SOURCES.md` marks human-verified) →
  there is **no correct value to copy from autonomously**. **Detect and push a
  proposal** (see §4). Never overwrite verified data from a feed the doc says lies
  (`/coachs`, `/transfers`, silhouette photos on HTTP 200).

**Rule 2 — Never loop a paid Anthropic API call across teams.**
`team-page-generator` (and any `_shared/claude-client.ts` caller) bills the API
credit balance per token. One team on demand is fine; a loop over teams bottomed
the balance on 2026-05-20 (~$4–5). If a fix needs LLM regeneration for more than one
team, **STOP and push** — do not fire it. See `BACKFILL_RULES.md` for the SQL /
routine alternatives that cost $0.

---

## 1. Environment & access

The routine runs in the cloud (env `m-gd-env`, `env_016ra1L5KJmYjdcBTwXbr6M3`, its own since 2026-11-06; the content routines' `gd-env` holds only the narrow `ROUTINE_INGEST_KEY`), on its own checkout — **no
`backend/.env`** (it is gitignored). Secrets come from the environment.

```bash
# DB (cloud): SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_DB_URL injected by m-gd-env
psql "$SUPABASE_DB_URL" -c 'select 1'
# DB (local, when run by hand): set -a && source backend/.env && set +a && \
#   /opt/homebrew/opt/libpq/bin/psql "$SUPABASE_DB_URL"
```

**If the DB is unreachable** (no secret, auth fail, timeout): that IS the finding.
Report it and push — do not skip the pass silently.

**Known failure mode (first seen 2026-10-06, still true in `m-gd-env` 2026-11-06):** the environment's network egress is HTTPS-to-an-
allowlist only. Raw Postgres on port 5432 (and 6543) to the pooler host times out even
though `SUPABASE_DB_URL` and credentials are fine: this is the environment's network policy,
not the database being down. If `psql` hangs/times out but you haven't confirmed the host
itself is unreachable, check whether PostgREST (`./scripts/db-health.sh` section 1) and the
Supabase Data API (`$SUPABASE_URL/rest/v1/<table>` over HTTPS with `$SUPABASE_SERVICE_KEY`,
same host, not blocked) still work. They cover A1, most of A4, and part of A6/A7 without a
raw SQL session. They do **not** cover anything in `cron.*`, `pg_stat_activity`, `pg_proc`, or
`information_schema` (no `public`-schema REST equivalent): A2, A3, and the rest of A8 have no
fallback. Adding `*.pooler.supabase.com` to the allowlist did not help (2026-11-06): the
proxy carries HTTPS only, so raw Postgres cannot pass whatever the list says.

**`media.api-sports.io` was blocked until 2026-11-06** (it now answers 200 from `m-gd-env`, whose allowlist is `*.supabase.co`, `*.pooler.supabase.com`, `media.api-sports.io`, package managers off). The player/manager
photo CDN used for the placeholder-checksum check (`DATA_SOURCES.md`'s hash table, skill
§3/3a) used to get `CONNECT tunnel failed, response 403` from the agent proxy — not a bad URL,
the allowlist. Run the check again; if it ever gets the 403 back, Pass B reports it as skipped,
not silently passed.

**PostgREST's 1000-row page cap can silently truncate a per-run pull (first seen
2026-10-09).** A `select` with no per-team filter on a table with >1000 rows (e.g.
`players`, 1822 rows across all entities) returns only the first page with no error —
it just looks like several clubs' squads are short, which reads exactly like a real
roster bug. Always filter by `team_id` (or page with `Range`/`offset`) before trusting a
row count or a "missing player" finding pulled over REST.

JSONB null trap (from CLAUDE.md): `WHERE x IS NULL` does not match a JSONB literal
`null`; use `WHERE x IS NULL OR jsonb_typeof(x) = 'null'`.

---

## 2. Pass A — Drift & health (Tuesday)

Goal: is the backend actually serving the app, and will it keep serving until Friday?

| # | Check | Command / source | Green looks like | If red |
|---|-------|------------------|------------------|--------|
| A1 | Backend serving | `./scripts/db-health.sh` (or the `db-health-check` skill) | all layers OK | `RUNBOOK.md`, `DB_BASICS.md`; **push** |
| A2 | pg_cron healthy | `cron.job_run_details` failures last 72h; no "job startup timeout" | no failed/looping jobs | see `project_db_maintenance` note; **auto-fix A3 first** |
| A3 | pg_net bloat | row count of `net._http_response` | not growing unbounded | **Superseded 2026-09 by migration `104_cron_and_pgnet_maintenance.sql`**: `pgnet_response_vacuum` (4x/day) + `pgnet_response_vacuum_full` (weekly) do this automatically now. Don't manually TRUNCATE — just confirm those two jobs are still `active` in A2's job list. Only hand-truncate if both are missing/disabled. |
| A4 | Routines producing | latest row per routine — **`content_items` has no `source` column**; check the table each routine actually writes (below) | each within its cadence window | a stale routine → **push** (its own repo is `anton-tech43/goaldigger-routines`; do not fix here) |
| A5 | Push contract | `./scripts/verify-push-eligible.sh` **and** `./scripts/verify-push-rules.sh` | both exit 0 | a push-eligible violation → **push**; a push-rules drift means someone changed a notification without updating `PUSH_RULES.md` — fix the page, it is a one-line edit |
| A6 | API balance sanity | is `team-page-generator` failing with IDLE_TIMEOUT? | function healthy or idle | IDLE_TIMEOUT pattern = **balance depleted, not broken** (`BACKFILL_RULES.md`). Do NOT refire. **Push.** |
| A7 | Secret hygiene | `./scripts/pre-commit-secret-scan.sh`; `ls .claude/worktrees/` | clean; no stray worktrees holding `.env` | remove abandoned worktrees; **push** if a secret leaked |
| A8 | Content still true | section 8 of `./scripts/db-health.sh` (runs with A1) | the featured players clear their minutes bar, no card claiming a league-wide rank, no club's prose older than 8 days, history under 5 MB | **report only, no push, until ~2026-10-14** — see below |
| A9 | Usage digest | `./scripts/tracking-digest.sh` and `./scripts/verify-tracking-plan.sh` | the digest runs; the verify exits 0 | **report only, never a push**: paste the digest into the report. A verify failure means an event was added or renamed without the plan — fix the plan, it is a table row |

**A8 is deliberately quiet until the measurement period ends.** Its three content
checks emit `WARN`, which appears in the report without touching the exit code,
so A1 stays green. That is because nobody yet knows how often they trip, and an
alarm calibrated before you know its frequency is one you learn to ignore. Put
the counts in each report; once there is a fortnight of them, flip the ones that
have earned it from `warn` to `fail` in `db-health.sh` and they start pushing
through A1 like everything else. The fourth check — the size of
`team_page_prose_history` — already `fail`s, because that is a defect in our own
machinery rather than a judgement about content.

Every other check on this page asks whether the machinery ran. A8 exists because
on 2026-09-30 the "ones to know" card spent a month naming players who were not
playing while every job on this page reported green throughout — each one had
genuinely done its job. `content-audit` is the only other correctness check and
its findings go to `pipeline_health`, which nothing reads.

Anything in A1/A2/A3 that is a deterministic, reversible cleanup → auto-fix and log.
Anything that needs a human decision or is outside this repo → push.

**A4 per-routine table mapping** (confirmed working 2026-11-03, 2026-12-01, 2026-12-08):

| Routine | Table / filter |
|---|---|
| gd-news | `content_items` where `type='news'`, order by `created_at` |
| gd-matchday | `content_items` where `type='matchday'` — event-driven (match-watcher fires it), judge against whether a followed club actually played, not a fixed cadence |
| gd-insider | `team_insider_items`, order by `created_at` |
| gd-season-state | `team_season_state`, order by `generated_at` |
| gd-saturday-quiz | `saturday_quiz_items`, order by `published_at` **explicitly** — PostgREST has no default order, an unordered `limit=1` can return any row |

**When the Postgres pooler is blocked (the §1 known failure), work A2/A4/A5/A6 via
the Data API instead of skipping them:**
- **A2**: two RPCs are callable over PostgREST with the service key —
  `rpc/get_cron_startup_health` (`startup_timeouts_1h`, `other_failures_1h`,
  `runs_1h`, slowest job) and `rpc/get_pipeline_diagnostics` (the 4 monitored
  cron jobs' `active` state, a 24h HTTP status summary, recent `net._http_response`
  rows). Both `POST` with an empty `{}` body. Neither replaces a true 72h
  `cron.job_run_details` failure count — treat as reduced-visibility GREEN, not a
  full pass.
- **A5**: `verify-push-eligible.sh` now has a built-in REST fallback (fixed
  2026-12-08) — it tries raw psql first, falls back to PostgREST automatically.
  No manual workaround needed; just run the script.
- **A6**: search `pipeline_health.message`/`error_class` (REST) for
  `IDLE_TIMEOUT`/`WORKER_RESOURCE` and any `stage` naming `team_page`/`*generator*`
  in the last 72h — none found = no sign of a depleted Anthropic API balance.

---

## 3. Pass B — Freshness & content (Friday, before the weekend's matches)

Goal: nothing user-visible states something out of date going into the weekend.

1. **Run the `stale-data-audit` skill** — this is its whole job (clubs, managers,
   squads, player cards, team-page prose, season labels, hardcoded lists, store
   copy). Apply Rule 1 to everything it flags.
2. **Automatic-source fields** (trusted per `DATA_SOURCES.md`): fixtures,
   events/scorers, standings, squads (match on SURNAME), injuries (filter to latest
   fixture + dedupe). Fill nulls / refresh staleness via SQL from
   `raw_fetch_logs`/our tables. **Auto-fix, log before-values.**
3. **Human-source fields** — detect, don't overwrite:
   - **Manager**: age of `teams.manager_name` vs news of a change → **push a
     proposal** (you approve with one tap).
   - **Photos**: checksum vs the known silhouette → if placeholder, **push** (both
     CDNs return HTTP 200, so there is no automatic correct value).
4. **Store / hardcoded copy**: price is **free** (never £4.99 — it was never restored
   after the World Cup); season strings current. Fix copy that has a known-correct
   value; push anything ambiguous.
5. **The World Championship is retired** (merged in d1e43e9; the countries have been
   inactive since migration 079). A World Championship surface that still shows is a
   bug to report, not data to refresh.

---

## 4. Reporting & push

Every run, regardless of outcome:

- **Write** `reports/maintenance/YYYY-MM-DD-pass{A,B}.md`: what was checked, green/red
  per item, every auto-fix with its before-value, and every push sent.
- **Commit** it to the repo so the history is readable on return
  (`git add reports/ && git commit`). Commit any doc self-revision (§5) too.

**Push to the phone (`PushNotification`) ONLY when** — so vacation isn't spammed:
- something is **RED** (backend down / broken), or
- a **human-source** finding needs a decision (manager, photo, ambiguous copy), or
- the **cost ceiling** (Rule 2) was hit and a fix was deferred, or
- the **DB was unreachable** (§1) **in a way that's new or changed**. The pooler's
  egress-allowlist block itself has been unchanged since 2026-10-06 and PostgREST
  has covered A1/A4/A5/A6 every run since (precedent: 2026-10-13, 2026-12-01 both
  ran green under the same block and stayed silent) — re-pushing the identical,
  already-acknowledged limitation every Tue/Fri is the vacation spam this section
  exists to prevent. Push it again only if PostgREST *also* goes down (a whole-
  project outage, not just the pooler), or a NEW host joins the blocklist, or
- a **standing process problem that nobody has fixed** needs a decision (see the
  branch-sprawl note below) — don't re-push an identical instance of one you or a
  prior run already pushed, but do push if it's gotten materially worse.

**Green = silent.** No push when everything is fine and all fixes were in the
automatic-source class.

**"Committed" is not "merged" — check this every run.** Every `gd-maintenance`
session works on its own fresh throwaway branch and this task's own rules forbid
opening a PR unless asked and forbid pushing anywhere else. Nothing merges those
branches automatically, so by default this report and any doc edits below are
**invisible to the next run** unless a human copies them across by hand. Audited
2026-11-03 (11 of 12 prior run-branches unmerged) and again 2026-12-08 (now
**22+** `claude/gallant-mendel-*`/`claude/magical-ritchie-*` branches since
2026-09-24, only a handful of individual facts ever hand-copied into this file —
the Data API appendix above, the A3 fix, and this very warning were independently
rediscovered or re-added across at least 4 separate dead branches before finally
landing here). **Until a human changes how this routine is wired** (bind the
trigger to one persistent session/branch, or let it open a standing PR each run —
`list_triggers`/`update_trigger` on the `gd-maintenance` trigger id is where that
gets set), **each run should start by running
`git log --oneline --all | grep -i maintenance` (or listing
`claude/gallant-mendel-*`/`claude/magical-ritchie-*` branches on the remote) and
skim anything not yet reflected in this branch before redoing work from scratch.**

Keep each push to one line: what + which report file to read.

---

## 5. Keep this doc alive (meta-rule)

This checklist rots the moment the app changes. Two mechanisms keep it honest:

- **Definition of done:** any PR that adds a surface holding rot-prone data, or a new
  cron job / routine, **must update `DATA_SOURCES.md` AND this file in the same PR.**
  Same habit `stale-data-audit` already requires.
- **Self-revision (last step of every run):** does this checklist still match the app?
  Delete dead rows (e.g. WC once retired), add new surfaces, fix any drift between
  this doc, `DATA_SOURCES.md` and reality. Commit the change with the report.

A doc that audits itself twice a week does not go stale.

---

_Routine: `gd-maintenance` (cloud, `m-gd-env`), cron `0 6 * * 2,5` (Tue+Fri 08:00
Europe/Stockholm in summer / 07:00 winter). Model: claude-sonnet-5. Created 2026-09-23._
