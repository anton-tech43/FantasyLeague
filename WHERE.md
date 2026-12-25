# Where do I change it?

One row per thing she sees or that runs by itself, straight to the files. Start here, then read the `MAP.md` in the folder you land in (one line per file, and what must never change there). How it behaves: `ARCHITECTURE.md`. `./scripts/verify-maps.sh` fails when a path on this page no longer exists.

**R** is the separate `goaldigger-routines` repo.

## What she sees

| Thing | App | Server and data | See it without a match |
|---|---|---|---|
| Tab bar, deep links from pushes, launch | `ios/GoalDigger/App/GoalDiggerApp.swift`, `ios/GoalDigger/App/AppDelegate.swift` | push payload `content_id` (`backend/supabase/functions/match-watcher/push.ts`) | `-gdTab 0..3` |
| Feed cards and article page | `ios/GoalDigger/Views/Feed/FeedView.swift`, `ios/GoalDigger/Views/Detail/ContentDetailView.swift` | table `content_items`, written by R `gd-news`, `gd-matchday` | `-gdOpenItem <id>` |
| Live card (Feed and Matchday) | `ios/GoalDigger/Design/Components/LiveMatchCard.swift`, `ios/GoalDigger/Models/LiveMatchBrief.swift` (poll) | `backend/supabase/functions/live-brief-current/index.ts` over `match_status_state` | `-gdLiveMatch` |
| Match page behind the live card | `ios/GoalDigger/Views/Matchday/LiveMatchSheet.swift`, `ios/GoalDigger/Models/LiveMatchDetail.swift` | `backend/supabase/functions/match-watcher/live-detail.ts` writes `live_detail`; `backend/supabase/functions/live-brief-current/detail.ts` serves it | `-gdLiveMatch -gdLiveMatchOpen` |
| Matchday: which sections show | `ios/GoalDigger/Views/Matchday/MatchdayView.swift` (`section`, `playing`, `nextContext`), `ios/GoalDigger/Services/MatchContext+Live.swift` | `team_pages`, key `content.cards` | `-gdMatchdaySection after\|before`, `-gdLingoContext live` |
| After {opponent} | `ios/GoalDigger/Views/Matchday/MatchdayView.swift` (`AfterView`), `ios/GoalDigger/Models/LastMatchCard.swift` | `backend/supabase/functions/_shared/last-match.ts`, `backend/supabase/functions/_shared/say-lines.ts`, written by `backend/supabase/functions/match-watcher/post-match.ts` | `-gdLastMatch late\|crush\|bore\|unlucky\|comeback` |
| Get to know {opponent}: card, lesson, quiz | `ios/GoalDigger/Views/Matchday/OpponentPrepView.swift`, `ios/GoalDigger/Views/Matchday/OpponentLessonView.swift`, `ios/GoalDigger/Services/LiveClubPack.swift` (questions) | the opponent's own `team_pages` row and `players` | `-gdLingoContext napoli`, `-gdPrepOpponentQuiz` |
| Champions League tonight and its bells | `ios/GoalDigger/Views/Matchday/ChampionsNightSection.swift`, `ios/GoalDigger/Services/WatchBells.swift` | `backend/supabase/functions/match-watcher/watch-night.ts`, table `watch_fixtures` | `-gdChampionsNight` |
| Club page (Info, Calendar, Table) | `ios/GoalDigger/Views/Team/TeamPageView.swift` and its `+` files | facts: `backend/supabase/functions/team-page-generator/dynamic-club.ts`; prose: R `gd-team-page` | `-gdTab 2` |
| Club history | `ios/GoalDigger/Views/Team/ClubHistoryView.swift`, `ios/GoalDigger/Models/ClubHistory.swift` | bundled `ios/GoalDigger/Resources/ClubHistory/arsenal.json`, checked by `tools/myturn/validate_club_history.py` | `-gdTab 2` |
| Weekly recap | `ios/GoalDigger/Views/Recap/WeeklyRecapView.swift`, `ios/GoalDigger/Views/Recap/RecapGate.swift` | `backend/supabase/functions/_shared/recap-facts.ts`, R `gd-sunday-brief`, table `weekly_recaps` | `-gdRecap` |
| Study: Quiz, Lingo, Say This | `ios/GoalDigger/Views/MyTurn/MyTurnView.swift` (called My Turn in code), `ios/GoalDigger/Services/MyTurnStore.swift` | source in `tools/myturn/`, never the generated JSON; table `my_turn_content` | `-gdTab 3` |
| Onboarding | `ios/GoalDigger/Views/Onboarding/OnboardingFlow.swift` | `register_device_token` | |
| Settings, tier, Delete My Data | `ios/GoalDigger/Views/Settings/SettingsView.swift`, `ios/GoalDigger/Models/TierGating.swift` | `backend/supabase/functions/delete-my-data/index.ts` | |
| Lock screen score (Live Activity) | `ios/GoalDigger/LiveActivity/` | `backend/supabase/functions/match-watcher/live-activity.ts`, `backend/supabase/functions/_shared/apns-client.ts` | |
| The line under that score | `ios/GoalDigger/LiveActivity/MatchLiveActivity.swift` | the take: `backend/supabase/functions/_shared/match-take.ts`; without one: `backend/supabase/functions/_shared/match-line.ts`, wired in `backend/supabase/functions/match-watcher/match-notes.ts`, facts from `backend/supabase/functions/team-page-generator/pre-say.ts` | |

## Pushes

Read `PUSH_RULES.md` first. The default is silence.

| Push | Who gets it | Copy | Sent from |
|---|---|---|---|
| Kick-off, goal, half-time, full time | `backend/supabase/functions/_shared/push-tiers.ts` | `backend/supabase/functions/_shared/goal-push-copy.ts` | `backend/supabase/functions/match-watcher/alerts.ts`, `backend/supabase/functions/match-watcher/full-time.ts` |
| Goal ruled out | same | `backend/supabase/functions/_shared/var-push.ts` | `backend/supabase/functions/match-watcher/var-correction.ts` |
| Match day morning | every follower, no tier filter | `backend/supabase/functions/_shared/matchday-reminder-copy.ts` | `backend/supabase/functions/matchday-reminder/index.ts` |
| News, Monday brief | `minTierFor` in `backend/supabase/functions/notification-sender/index.ts` | written by the routine | `backend/supabase/functions/notification-sender/index.ts` |
| Champions League bell | the phone's own bells | `backend/supabase/functions/_shared/watch-push.ts` | `backend/supabase/functions/match-watcher/watch-night.ts` |

## Change this, and that must follow

| You change | Also change, or it breaks quietly |
|---|---|
| A Swift file added, moved or deleted | `ios/GoalDigger.xcodeproj/project.pbxproj` with `ruby ios/scripts/sync_project_files.rb` (no synchronized folders) and the folder's `MAP.md` |
| A key the server sends the app | Only add, and optional: 2.2, 2.3 and 2.4 still decode it. `ios/GoalDigger/Models/ContentItem.swift` |
| A file in `backend/supabase/functions/_shared/` | Redeploy every function that imports it (`deno info <function>/index.ts` lists them) |
| A new column a function selects | The migration first, then the deploy |
| An analytics event or property | `docs/TRACKING_PLAN.md`; a new event name also needs `log_events` (a migration) |
| Who gets a push, or when | `PUSH_RULES.md` in the same commit |
| A fact read from a feed | `DATA_SOURCES.md` in the same commit |
| `next_fixture` or `upcoming_fixtures` | `ios/GoalDigger/Services/LingoDeck.swift` (`MatchContext`) and `ios/GoalDigger/Services/MatchContext+Live.swift` decide which game Matchday is about; `ios/GoalDigger/Services/LiveClubPack.swift` (refetch) and `ios/GoalDigger/Models/LiveMatchBrief.swift` (poll pace, result fetch) read its kick-off |
| A saved sayings slip | `tools/myturn/call_vectors.json` is read by both `ios/GoalDigger/Services/LingoCalls.swift` and `backend/supabase/functions/_shared/match-calls.test.ts` |

## Runs by itself

| Job | Where |
|---|---|
| Every minute: live matches | `backend/supabase/functions/match-watcher/tick.ts` |
| Every two hours: feeds, then club pages | `backend/supabase/functions/data-fetcher/index.ts`, then `backend/supabase/functions/team-page-generator/index.ts` (`dynamic_only`) |
| Written content | R, one folder per routine; its README lists the schedules. They post through `backend/supabase/functions/routine-ingest/ingest.ts` |
| The list of cron jobs | the database (`cron.job`), created in `backend/supabase/migrations/` |

## Keeping this true

A page that is wrong is worse than no page, so each kind of fact has one home and a check:

- **Where things live**: this page and the `MAP.md` files, checked by `./scripts/verify-maps.sh`.
- **How it behaves**: `ARCHITECTURE.md`. What is live today: `STATUS.md`. Neither is repeated here.
- **Why it is so**: the comment beside the code, with a date when a person decided it.
- **Plans and dated reports** are history. They are never edited to match new code, and never used as facts.

Finish a change by updating the row it touches, in the same commit. `./scripts/check.sh` runs all the checks.
