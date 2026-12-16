# Champions League night: design

Status: server half built 2026-12-16 (migrations 175 and 176 written, not applied; push dry-run
until `WATCH_PUSH_ENABLED=1`). The iOS half is not built. Plan: `docs/PLAN_2026-12-16.md`
workstream B. Security read: gd-security, 2026-12-16.

## The ask

On a Champions League night the app shows a section listing tonight's Champions League
matches. Each match has a line on how it is going, from the stats (no model), and a bell.

Decided by Anton (2026-12-16): **a bell gives every push for that match** (kickoff,
goals, a goal ruled out, half time, full time) to that phone, whatever its tier.

## 1. Data model

A separate table, `watch_fixtures`. Never watch-only rows in `match_status_state`: that
table has FKs to `teams` and about twenty consumers, and none of them change.

| Column | Who reads it |
|---|---|
| `fixture_id` (PK), `league_id`, `round`, `kickoff_time`, `status`, `elapsed`, `home_api_id`, `away_api_id`, `home_name`, `away_name`, `home_goals`, `away_goals`, `line`, `line_moment`, `updated_at` | public (anon `SELECT`, column grant) |
| `markers` jsonb, `stat_snapshots` jsonb, `goal_events` jsonb | service role only |

It holds every league-2 fixture of the night, English clubs' included (their club rows in
`match_status_state` are untouched). `purge_stale_rows()` deletes watch rows older than
7 days. `claim_watch_marker(int, text)` mirrors `claim_fixture_marker`, service role only.

## 2. Knowing it is a Champions League night

`seed_watch_fixtures()`, pg_cron `10 6-22/2 * * *` (data-fetcher runs at `0 6-22/2`),
inserts the league-2 fixtures kicking off within 48 hours from the newest
`raw_fetch_logs` row with `team_id = 'champions_league'`,
`source = 'api_football_fixtures_next'`. On conflict it updates `kickoff_time` only while
the row is still `NS`. No API calls.

`poll_leagues()` gets a branch E: `SELECT 2, kickoff_time FROM watch_fixtures WHERE status
NOT IN (terminal) AND kickoff_time BETWEEN at - 4 hours AND at + 30 minutes`. Cost: about
285 polls on a night with no English club, about 130 extra when one plays at 20:00.
Branch E ships in its own migration so it can be applied separately.

## 3. The stat line

`match-watcher/watch-night.ts`, called once after the fixture loop in `tick.ts` (never on
a `?date=` replay), fed the league-2 fixtures the tick already fetched. A throw or a slow
call there never delays a club push: the club pushes are flushed inside the loop.

- `takeMomentFor` (`_shared/match-take.ts`) against the watch row's own prior status and
  markers. `fetchFixtureStats` (`match-watcher/feed.ts`) once per moment (at most four per
  match), at most four fixtures per tick, 5 s timeout, the marker claimed before the call.
- Neutral voice: `decideTake` home side first, then away; the first line found is stored.
  The templates carry no we/our/your (checked by a test).
- Before kickoff: league-phase positions from the cached `api_football_standings` for
  `champions_league` ("3rd v 21st"), else nothing. Knockout rounds get nothing.
- Full time: the full-time take, or silence. A silent moment clears the line, and so does
  entering half time or a finished status (FT, AET, PEN) with no take written that tick
  (over the cap of four, e.g. 27 Jan 2027 when every league-phase match kicks off at
  20:00; extra time, which has no take moment).

## 4. The bell

- `device_tokens.watch_fixture_ids integer[] NOT NULL DEFAULT '{}'`.
  `register_device_token` does not name the column, so a re-register keeps it.
- RPC `save_watch_fixtures(p_apns_token text, p_fixture_ids integer[]) RETURNS void`,
  SECURITY DEFINER, `search_path ''`, replaces the whole set. Token regex and "unknown
  device" as `save_match_calls`; at most 6 ids (more, a null or a 2-D array raises); an id
  that is unknown or already over is dropped, not refused, so a stale list on the phone
  never loses the bell she just set (gd-reviewer, 2026-12-16); shares migration 169's `rpc_calls` counter (skip
  identical at 100, refuse at 300). `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated;
  GRANT … TO anon, service_role`. On the db-health §7 allowlist (six RPCs).
- On a terminal status the watch path removes that fixture from every device
  (`release_watch_fixture`, service role only), after the full-time push, on every tick
  the row is terminal (idempotent). `purge_stale_rows()` also strips ids of purged
  fixtures from every phone.

Recipients: `device_tokens` whose `watch_fixture_ids` contain the fixture, `is_active`,
paged. **Dedupe**: a device that follows a side and whose tier gets that event from the
club path (`tierReceives(tier, minTierForLiveEvent(event, 2, round))`) is skipped; the
club push wins. A Light follower still gets kickoff and half time from the bell.

Markers (in `watch_fixtures.markers`, never written whole: `merge_watch_markers` adds and
removes, so a claim made since the tick's read survives): `WATCH_KICK`, `WATCH_GOAL:<score>`, `WATCH_HT`,
`WATCH_FT`, `WATCH_VAR:<score>`, each claimed before the send. No push on the first
polled observation (`POLLED` marks a row the watcher has seen). The goal ruled out reuses
`stepVar` (`match-watcher/var-correction.ts`) for the two-poll confirmation. Same APNs
priority as the club live pushes; no quiet hours (the live sends have none).

Copy, home side always first, competition in the subtitle (`pushSubtitle(2, round)`):

| Event | Title | Body |
|---|---|---|
| Kickoff | `Kick-off: Inter v Real Madrid` (only when first seen at 5' or earlier) | `Under way.` |
| Goal | `GOAL: Inter 1-0 Real Madrid` | scorer and minute (`Lautaro Martínez 23'.`), `Own goal 23'.`, only when the feed's list for that side holds as many goals as its score; else `Inter score.` (`Goal.` for two in one poll) |
| Goal ruled out | `No goal: Inter 0-0 Real Madrid` | `varLine` (`Lautaro Martínez's goal was ruled out by VAR.`) |
| Half time | `Inter 1-0 Real Madrid` | `Half time.` |
| Full time | `Inter 1-1 Real Madrid` (`(4-3 on pens)` after a shootout) | `Full time.` |

A body never repeats the title's score or both team names. `content_id`
`watch-<event>-<fixture>`, no `team_id`. `/fixtures/events` is fetched only when the
fixture has at least one bell and a goal to name.

Sends are gated by the secret `WATCH_PUSH_ENABLED`: unset means a dry run logged to
`pipeline_health` (stage `apns_send`, status `skipped`, target `watch_<event>:<fixture>`),
nothing sent.

## 5. Read path (for the app)

PostgREST `GET /rest/v1/watch_fixtures?select=fixture_id,round,kickoff_time,status,elapsed,home_api_id,away_api_id,home_name,away_name,home_goals,away_goals,line,line_moment,updated_at&kickoff_time=gte.<today>&order=kickoff_time`
with the publishable key. RLS `SELECT USING (true)`; column-level `GRANT SELECT` on the
public columns only, so `select=*` is refused: the app must name its columns. No Edge
Function. Crests come from `home_api_id` / `away_api_id`. The bell calls
`rpc/save_watch_fixtures` with the whole set (at most 6, live or upcoming fixtures only).

## 6. PUSH_RULES.md

New §1 row "A match she put a bell on" (`match-watcher/watch-night.ts`, only the phone
that set the bell, every tier). `./scripts/verify-push-rules.sh` checks that
`watch-night.ts` selects on `watch_fixture_ids` and has no `team_ids` fan-out.

## 7. Constraints

`match-watcher/tick.ts` is at its size baseline and may not grow: the cup-opponent
registration moved to `match-watcher/cup-opponent.ts` as a pure move to make room.

## Operational notes

- **League 2 includes the July/August qualifiers** (qualifying rounds and their play-offs).
  The seed takes every league-2 fixture in the cached feed; the cached round names on
  2026-12-16 only showed "League Stage - N", so no round filter was added. If the
  qualifiers should not appear, filter the seed on their round names once seen.
- **Deploys are refused 17:15-23:00 on CL nights once 176 is applied**: `deploy-fn.sh`
  refuses while `poll_leagues()` has rows, and branch E makes every CL evening count.

## Open (not verified)

- Whether `/fixtures/statistics` is populated mid-match for Champions League games without
  an English club. A silent line is the fallback.
- Europa League nights: not in scope (Anton to decide).
