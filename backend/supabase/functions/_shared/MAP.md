# backend/supabase/functions/_shared

Code imported by several Edge Functions (and by each other): the deterministic push, After-card and stakes logic, the APNs and Claude clients, auth and logging. Most files are pure (no I/O) and have a test beside them. Behaviour: [ARCHITECTURE.md](../../../../ARCHITECTURE.md) section 4 (content pipeline) and section 5 (push and live-match pipeline).

## Start here

- `finish.ts`: how a finished match went; the root of the full-time surfaces.
- `push-tiers.ts`: who may receive which push.
- `goal-push.ts`: live-push helpers and the small formatters everyone reuses.
- `league-helpers.ts`: seasons and competition names.
- `require-service-auth.ts`: the gate every function opens with.

## Files

Match end and After card (match-watcher unless noted)
- `finish.ts`: `classifyFinish`, `trustedGoals`, `swings`, `decidingGoal`; imported by `last-match.ts` (which re-exports it).
- `last-match.ts`: the "After {opponent}" card, stat parsing, `ordinal`; imported by match-watcher and six _shared files.
- `say-lines.ts`: the "Say this now" line under the After card.
- `pre-say-lines.ts`: the "Say this before" line over Matchday > Before (`next_fixture.talking_point`); ranked, deterministic; team-page-generator.
- `match-calls.ts`: "Called it", her pre-kickoff picks matched to the result.
- `call-outcomes.ts`: the finished match as `Outcome`s (every goal, half-time, full time) for the `last_match` card's `call_outcomes`; match-watcher.
- `match-take.ts`: live take per moment (30', HT, 70', FT); dry run only.
- `la-notes.ts`: the take, or the match line, as the note on the Live Activity, per audience.
- `match-line.ts`: the line when there is no take, so the Live Activity always has one (score, scorers, red cards, `next_fixture.say_facts`).
- `match-line-moments.ts`: what just happened, for `match-line.ts`: a goal, a red card, the last ten minutes, extra time.
- `lineup-notable.ts`: is a lineup worth a line to her (dry run).
- `matchup-verdict.ts`: who is favoured and "as expected" or "upset" framing; also matchday-reminder, team-page-generator.
- `page-refresh.ts`: plan a team-page refresh at full time.
- `matchday-retry.ts`: retry policy for the post-FT gd-matchday fire.
- `poll-plan.ts`: which league and date pairs a tick polls.

Pushes and tiers
- `push-tiers.ts`: tier floors per live event; match-watcher.
- `goal-push.ts`: goal detection, `formatMinute`, `formatScorers`, `pick`, full-time situation; also live-brief-current, team-page-generator.
- `goal-push-copy.ts`: copy pools for goal, kickoff-soon, HT and FT pushes; via `goal-push.ts`.
- `var-push.ts`: copy for the goal-ruled-out correction push (`renderVarPush`, `varLine`); match-watcher.
- `watch-push.ts`: neutral copy for the Champions League bell (`renderWatchPush`); match-watcher/watch-night.ts.
- `matchday-reminder-copy.ts`: morning "his team plays" copy; matchday-reminder.
- `cached-fixtures.ts`: upcoming fixtures from our cache; matchday-reminder.
- `concurrency.ts`: bounded-parallel push fan-out; match-watcher, matchday-reminder, notification-sender.

Live Activity
- `la-channels.ts`: which tokens get a broadcast-channel activity; match-watcher.
- `wc-countries.ts`: country names and flags for Live Activity pushes; match-watcher.
- `apns-client.ts`: APNs sender, Live Activity and channel requests; also client-error-alert, la-channel-test, matchday-reminder, notification-sender.

Content and stakes
- `build-content-item.ts`: the one gate for Edge-side `content_items` inserts; match-watcher, matchday-reminder.
- `detect-consequences.ts`: cross-team consequences of a finished match; also live-brief-current, live-match-current, team-page-generator.
- `consequence-templates.ts`: copy for those consequences; match-watcher.
- `stakes-engine.ts`: group-stage stakes; match-watcher, team-page-generator.
- `stakes-templates.ts`: stakes copy, `numberWord`; match-watcher, team-page-generator.
- `group-scenarios.ts`: exact group qualification maths; `best-third.ts`: best-third comparator.
- `matchup-card.ts`: the matchup card, `isFriendly`; data-fetcher, team-page-generator.
- `featured-players.ts`: who goes on "ones to know"; team-page-generator.
- `audit-claims.ts`: deterministic rank-claim auditor; content-audit.
- `recap-facts.ts`: the weekly recap's facts (every PL match of the week, surprises, table before and after); routine-ingest (`backend/supabase/functions/routine-ingest/recap.ts`). Test on the real round of 12-14 Dec 2026, `recap-facts.fixture.json`.

Data and feeds
- `fixture-rollover.ts`: has a fixture been played, `sideResult`; team-page-generator.
- `fetch-scope.ts`: what one data-fetcher run may fetch, standings cache.
- `player-stats.ts`: daily per-player stats paging; data-fetcher.
- `standings-freshness.ts`: "Table as of" caption; team-page-generator.
- `official-squads.ts`: name matching to the Premier League list; official-squads.
- `league-helpers.ts`: `seasonForLeague`, `competitionName`, `pushSubtitle` (the competition line on every match push), `parseRound`; nine functions import it.

Auth, clients and logging
- `require-service-auth.ts`: caller gate; every function but a few public ones.
- `supabase-client.ts`: service client, dead-token handling; most functions.
- `claude-client.ts`: `callClaude`, billed API; content-generator, content-reviewer, matchday-scheduler, team-page-generator, team-season-state-generator.
- `input-sanitizer.ts`: scrub untrusted feed text before a prompt.
- `pipeline-logger.ts`: pipeline_health events; most functions.
- `trigger.ts`: fire-and-forget function-to-function call.
- `types.ts`: shared types (`ContentItem`, `Team`).

## One source per logic

Call these, do not re-derive:
- `classifyFinish` in `finish.ts`: push, After card, say line and Called it all read it.
- `formatMinute`, `formatScorers`, `pick` in `goal-push.ts`.
- `ordinal` in `last-match.ts`; `numberWord` in `stakes-templates.ts`.
- `isFriendly` in `matchup-card.ts`; `sideResult` in `fixture-rollover.ts`.
- Tiers: `push-tiers.ts` only. Competition names: `league-helpers.ts` only.

## Never change without

- `claude-client.ts` bills paid API credit. Never loop its callers across teams (CLAUDE.md, BACKFILL_RULES.md).
- Push tiers are decided in code, never in a prompt; `./scripts/verify-push-rules.sh` checks them against PUSH_RULES.md. Change both together.
- `require-service-auth.ts` is every function's gate: they deploy with --no-verify-jwt.
- Anything feeding a fact she sees follows DATA_SOURCES.md.
- Shapes old app builds decode: ios/GoalDigger/Models/ContentItem.swift (`types.ts`, `build-content-item.ts`).

## Tests

`push-copy.test.ts` checks that no push body repeats its title's score or teams and prints title / subtitle / body for fixed fixtures. The test files beside each module here, run by `deno test -A backend/supabase/functions/` or `./scripts/check.sh`.
