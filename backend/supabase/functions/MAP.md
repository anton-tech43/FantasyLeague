# backend/supabase/functions

One folder per Edge Function, plus `_shared/`. Deploy only with `./scripts/deploy-fn.sh <name...>`; a change under `_shared/` needs every function that imports it redeployed (CLAUDE.md). Functions are deployed with `--no-verify-jwt`, so the gate is in the code.

- **Gated**: `requireServiceAuth` (service or cron key), unless the line says otherwise. **Open**: no caller check in the function; the app calls with its public key.
- **Claude** = bills Anthropic API credit (CLAUDE.md hard rule: never loop one over teams). **Feed** = spends API-Football quota. **Push** = sends APNs.
- Cron jobs live in the database (`cron.job`), set up by `backend/supabase/migrations`.

## Folders with their own map
- `_shared/`: code the functions import. See `_shared/MAP.md`.
- `match-watcher/`: live pushes, Live Activities, full-time cards. Cron every minute (and the Live Activity end sweep). Gated, live. Feed, Push, fires paid claude.ai routines. See `match-watcher/MAP.md`.
- `team-page-generator/`: builds `team_pages`. Called by `data-fetcher` (`dynamic_only`, no Claude) or by hand (`full`, one `team_id`). Gated, live. Claude in `full` mode only, which also reads the Feed. See `team-page-generator/MAP.md`.

## Read endpoints for the app (open, live, no spend)
- `live-brief-current/`: live card and match page data for one team, 204 when nothing is live. Called by the app. `live-brief-current/detail.ts` builds the `detail` block, `live-brief-current/detail.test.ts` covers it.
- `live-match-current/`: the match in play for a team or country, for starting a Live Activity in the foreground. Called by the app.
- `quiz-current/`: the latest Saturday quiz for a team. No caller in the current app code.
- `team-season-state/`: the season primer snapshot. No caller in the current app code, which reads the `team_season_state` table directly.

## Other app and routine entry points
- `delete-my-data/`: deletes a phone's `device_tokens` and `live_activity_tokens` rows by token. Called by the app. Open (the token is the proof), live, no spend.
- `routine-ingest/`: the claude.ai routines' only way into the database. Called by the routines repo. Own gate (`ROUTINE_INGEST_KEY` in `x-routine-key`), live; can trigger `notification-sender`. Files: `routine-ingest/index.ts` (env wiring), `routine-ingest/ingest.ts` (allowlisted reads and writes; no delete, no generic RPC), `routine-ingest/recap.ts` (weekly recap facts and upsert; facts are computed server side, never taken from the model). Tests: `routine-ingest/ingest.test.ts`, `routine-ingest/recap.test.ts`.

## Cron and server-side (gated, live)
- `data-fetcher/`: RSS and API-Football into `raw_fetch_logs`, refreshes page data. Called by cron and by `match-watcher` at full time. Feed. Fires `content-generator` only when `CONTENT_GENERATOR_ENABLED=true`.
- `notification-sender/`: pushes approved `content_items` by tier, throttle and quiet hours (`PUSH_RULES.md`). Called by cron, `routine-ingest`, `content-reviewer`. Push. `notification-sender/throttle.ts` holds the throttle, `notification-sender/throttle.test.ts` covers it.
- `matchday-reminder/`: the "his team plays" push, once per fixture (also writes the pre-match build-up card for countries). Called by cron. Feed, Push. `matchday-reminder/dedupe.ts` (one push for a phone following both sides), `matchday-reminder/dedupe.test.ts`. `?dry_run=1` sends nothing.
- `official-squads/`: shirt numbers and squad registration from the Premier League's list into `players`. Called by cron. Free. `?dry_run=1` writes nothing.
- `content-audit/`: checks published cards against the league table, writes only `pipeline_health`. Called by cron. No spend.
- `client-error-alert/`: logs an error to `client_errors` and pushes developer devices (throttled per error type). Called by database heartbeat checks and by `notification-sender`. Push.

## Run by hand only (gated)
- `diagnose-matchday/`: read-only health snapshot of what `match-watcher` depends on. Feed.
- `la-channel-test/`: sends a fake match's Live Activity to one named phone (header comment has the steps). Push.
- `register-dev-device/`: adds a developer's token to `dev_alert_devices`. No caller in the current app code.

## Dormant (do not revive; content comes from the claude.ai routines)
Each refuses unless its flag is `true` and the body names one target (`refuseDormantPaidCall`).
- `content-generator/`: wrote cards with Claude. Would be called by `data-fetcher`, `matchday-scheduler`, `content-reviewer`. Gated, Claude.
- `content-reviewer/`: four review bots on those cards. Would be called by `content-generator`; fires `notification-sender`. Gated, Claude.
- `matchday-scheduler/`: fired `content-generator` for one fixture. No cron calls it. Gated, Claude through the generator, Feed.
- `team-season-state-generator/`: season primer snapshot. Replaced by the gd-season-state routine. Gated, Claude.

## Tests / checks
`deno test -A backend/supabase/functions/`; `./scripts/check.sh` runs that and `deno check` on every function's entry point.
