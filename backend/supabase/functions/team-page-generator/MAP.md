# backend/supabase/functions/team-page-generator

The Edge Function that builds and refreshes the `team_pages.content` JSON behind the club tab. Two modes: `dynamic_only` (deterministic, no model call, run by `data-fetcher`) and `full` (one team, calls Claude). `index.ts` was split into these modules as a pure move.

**Entry points**: `index.ts`, the `serve()` handler: service-key auth, picks teams, then calls `updateDynamicFields` (`dynamic_only`) or `generateFullPage` (`full`) per team.

## Files
- `index.ts`: the `serve()` handler. Gates on `requireServiceAuth`, refuses `full` without a `team_id`, loops teams, logs failures to the pipeline log.
- `types.ts`: `TeamPageRequest` (`mode`, `team_id`) and `RawFetchLog`.
- `full-page.ts`: `generateFullPage`, the only path that calls `callClaude()`; builds the prompt from `raw_fetch_logs`, checks the result and upserts `team_pages`. Called by `index.ts`.
- `prompt.ts`: `TEAM_PAGE_SYSTEM_PROMPT` and `TEAM_PAGE_TOOL` (the tool schema), used by `full-page.ts`.
- `dynamic-club.ts`: `updateDynamicFields`, the no-model refresh for a club: fixtures, results, form, position, matchup, manager card. Called by `index.ts`; hands WC countries to `dynamic-wc.ts`.
- `in-progress.ts`: `latestFixtures`, the newest non-empty fixture list with a match in play put back on the front (the feed drops it at kick-off), so the page stays on it until the whistle; used by `dynamic-club.ts`. Test beside it (`in-progress.test.ts`).
- `dynamic-wc.ts`: `updateWcDynamicFields`, the same refresh for a World Cup country (group table, stakes). Called by `dynamic-club.ts`.
- `parsers.ts`: parsers over API-Football payloads (`parseUpcomingFixtures`, `parseRecentResults`, `extractNextFixture`, `plSeasonLabel`, `WC_LEAGUE_ID`); used by the dynamic modules and `full-page.ts`.
- `standings.ts`: `buildStandingsCard` (mechanical table, no model), `detectEuropeanCompetition`, `recentEuropeanCompetition`; used by `full-page.ts` and `dynamic-wc.ts`.
- `pre-say.ts`: `preMatchSay` / `buildPreSayContext`, the inputs to `next_fixture.talking_point` (table rows, meetings, results, the opponent's leading scorer); the line itself is pre-say-lines.ts in _shared. Called by `dynamic-club.ts`; no model call.
- `cards.ts`: `loadOpponentCardInfo` and `loadMatchupCard`, the opponent's manager, players and style read from our own tables. Used by both dynamic modules.
- `coach-overrides.ts`: `COACH_OVERRIDES`, web-verified national-team coaches applied on every WC refresh; used by `dynamic-wc.ts`.
- `wc-exact.ts`: `computeWcExactInfo`, conservative exact group maths for a WC page; used by `dynamic-wc.ts`.
- `teams-lookup.test.ts`: the deno test (see below).

## Never change without
- **Paid API credit.** `full` mode calls `callClaude()` from `backend/supabase/functions/_shared/claude-client.ts`, which bills the Anthropic API credit balance. Never invoke it, and never loop it across teams (CLAUDE.md hard rule). Read `BACKFILL_RULES.md` first: use SQL or a claude.ai routine. `dynamic_only` makes no model call.
- The guard in `index.ts` that rejects `full` without `team_id`, and `requireServiceAuth`: the app's key ships in the binary and must not reach a paid call.
- Output is the JSON that installed app builds decode (`ios/GoalDigger/Models/ContentItem.swift`, `TeamPageCards`). Keep existing keys and shapes; add fields only as optional. A transient empty fetch must fall back to the existing card (newest-good-wins), never wipe it.
- The manager: `teams.manager_name` (migration 085) always wins over API-Football `/coachs`, which omits sitting managers (`DATA_SOURCES.md`). Do not improve the `/coachs` heuristic in `dynamic-club.ts`.
- Every `teams` query by `api_football_id` must exclude tournament rows: league ids 45, 48, 2 and 3 collide with clubs and countries. `teams-lookup.test.ts` reads every non-test TypeScript file in this folder as text.
- Friendlies stay out of next-up and form: `parsers.ts` filters fixtures through `backend/supabase/functions/_shared/fixture-rollover.ts` (`isCoveredFixture`, `filterFixturesByLeague`). Keep going through it.
- Deploy with `./scripts/deploy-fn.sh team-page-generator` (it refuses while a match is live).

## Tests / checks
`deno test --allow-read backend/supabase/functions/team-page-generator/teams-lookup.test.ts`. Run `./scripts/verify-maps.sh` after adding or removing a file here.

## Behaviour
See [ARCHITECTURE.md §4 Content pipeline](../../../../ARCHITECTURE.md) (data-fetcher triggers `dynamic_only`; the weekly prose comes from the `gd-team-page` routine) and [§9 Data layer](../../../../ARCHITECTURE.md).
