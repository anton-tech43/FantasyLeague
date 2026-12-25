# backend/supabase/functions/match-watcher

The every-minute Edge Function behind every live push, Live Activity and full-time card: it polls API-Football for the leagues `poll_leagues()` says are playing, decides per fixture what changed, upserts `match_status_state`, and only then sends. A mistake here silently drops pushes during a match. `index.ts` was split into these modules as a pure move, then two phases were lifted out of the tick.

**Entry point**: `index.ts`, the `serve()` call that runs at import: `requireServiceAuth`, then `handleRequest` (`tick.ts`). `?sweep=la` runs `sweepLiveActivities` instead (pg_cron `la-end-sweep`).

## Files
- `index.ts`: header, imports and the `serve()` wrapper; returns a 500 with the message on an unhandled throw.
- `tick.ts`: `handleRequest`, one tick: tick lease, teams + `poll_leagues()`, the fixtures poll, then per fixture: skips, prior row, matchday retry decision, live-brief detection, `fireMatchday`, the live-brief fire, the Live Activity drive, `queueAlerts`, the state upsert, and the deferred flush; then the full-time page refresh and the `watch` row.
- `context.ts`: `TickCtx` (per-tick inputs, the `firesDispatched` counter) and `FixtureCtx` (per-fixture inputs, the fields the phases write, the deferred queues).
- `matchday-fire.ts`: `fireMatchday`, the billed gd-matchday routine fire per side and the consequence cards. Sets `homeFireOk` / `awayFireOk`.
- `wc-result.ts`: `writeWcResult`, the World Championship result articles and the tournament-feed row; called by `fireMatchday`.
- `alerts.ts`: `queueAlerts`, the kickoff (with the lineup dry run), goal, half-time and extra-time pushes, queued, and the full-time scorer back-fill.
- `var-correction.ts`: a goal ruled out. `stepVar` (the marker trim, `VAR_WAIT`, the two-poll confirmation; called from `tick.ts`), `rulingOut`, `queueVarPush` (called from `alerts.ts`). Test and real-case fixture beside it (`var-correction.test.ts`, `var-correction.fixture.json`).
- `full-time.ts`: `queueFullTimePush`, the full-time push plus the club post_match and "After" cards on the same observed transition; called by `queueAlerts`.
- `push.ts`: `sendPlayingTeamPush` (the APNs alert fan-out to both teams' followers), `sideState`, `cupResult`, `deepTableLines`.
- `post-match.ts`: `writeTeamPostMatch`, `sayContexts`, `writeLastMatch` (team_pages cards).
- `live-activity.ts`: `retireChannel` and `sweepLiveActivities`.
- `match-notes.ts`: `matchNotes`, the match line wherever there is no take.
- `live-take.ts`: `liveTake`, the take at 30', HT, 70' and FT (`LIVE_TAKES_MODE`).
- `live-detail.ts`: `refreshLiveDetails`, cards, missed penalties, ruled-out goals, the shootout and the match numbers for the in-app match page, into `match_status_state.live_detail`; one `/fixtures?ids=` call about every two minutes for every match in play. Called by `index.ts` after the tick. Test beside it (`live-detail.test.ts`).
- `lineup.ts`: `lineupDryRun`, `LINEUP_WINDOW_MIN`, `LINEUP_PUSH_ENABLED` (env read at import).
- `feed.ts`: `ApiFixture`, `parseGoalEvents`, `fetchGoalEvents(OrNull)`, `newestGoal` (never the previous scorer while the feed lags; `feed.test.ts`), `enrichPhotos` (photos and display names), `resolveScorers`, `resolveHt`, `fetchFixtureStats`.
- `observability.ts`: `logFire`, `logLaChannelOp`, `logLaSend`, `logWatchRow` (best-effort `pipeline_health` rows).
- `cup-opponent.ts`: `registerCupOpponent`, a covered cup tie's unknown opponent registered as an inactive `teams` row (moved out of `tick.ts`).
- `watch-night.ts`: `watchNight`, the Champions League night watch list (docs/CL_NIGHT_DESIGN.md): every league-2 fixture's row in `watch_fixtures` (never `match_status_state`), and the bell pushes to the phones in `device_tokens.watch_fixture_ids`, a dry run until `WATCH_PUSH_ENABLED=1`. Called once after the fixture loop, never on `?date=`. Test beside it (`watch-night.test.ts`).
- `watch-line.ts`: the watch list's stat line (league-phase places before kickoff, the neutral take at 30', HT, 70', FT; at most four statistics calls a tick).
- `constants.ts`: status sets, `API_FOOTBALL_BASE`, timeouts, Live Activity constants (`LA_CHANNELS` / `LA_CHANNEL_TOKENS` read at import).
- `secrets.test.ts`: the deno test (see below).

## Never change without
- **Serve at import.** `secrets.test.ts` runs `index.ts` as a subprocess, POSTs to :8000 and expects "teams query failed": `index.ts` stays the entrypoint, calls `serve()` at import, and nothing checks the routine secrets before the teams query.
- **Upsert, then flush.** Alert pushes and tournament rows are queued in `FixtureCtx` (Live Activity starts in `pendingLaStarts`, still a `tick.ts` local) and sent only after the `match_status_state` upsert and marker merge succeed. A failed upsert skips them; that ordering is what makes them at-most-once.
- **Tiers live in code.** Who gets which live push is `backend/supabase/functions/_shared/push-tiers.ts` (`minTierForLiveEvent`), checked against `PUSH_RULES.md` by `./scripts/verify-push-rules.sh`. Read `PUSH_RULES.md` before adding or widening a push.
- **Deploy** only with `./scripts/deploy-fn.sh match-watcher`, outside matches: a mid-match restart loses the full-time push.
- **Feed quota.** No API-Football call beyond the plan in `backend/supabase/functions/_shared/poll-plan.ts` plus the per-event calls already here (events on a goal, statistics at full time and take moments, lineups in the window). `DATA_SOURCES.md` says what the feed gets wrong.
- **Paid routines.** `fireMatchday` and the live-brief fire bill routine quota; first observation never fires, and cup opponents (`is_active=false`) never get a fire.

## Tests / checks
`deno test -A backend/supabase/functions/match-watcher/` (port 8000; rerun alone if it collides). Pure logic is tested where it lives in `backend/supabase/functions/_shared/`. `./scripts/check.sh` for everything.

## Behaviour
See [ARCHITECTURE.md §5 Push & live-match pipeline](../../../../ARCHITECTURE.md).
