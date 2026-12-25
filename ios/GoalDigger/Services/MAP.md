# ios/GoalDigger/Services

Everything that talks to the backend, the OS or UserDefaults, plus the pure builders for My Turn content (quiz packs, Lingo decks, the "called it" slip). Views call these; these never import a view.

**Entry points**: `APIClient.swift` (all Supabase access, `APIClient.shared`), `MyTurnStore.swift` (all of her My Turn state) and `Analytics.swift` (event log).

## Files
- `APIClient.swift`: `APIClient` (feed, team page, player cards, insider, live brief reads; `register_device_token`, `register_la_token`, `save_match_calls`, `log_events` RPCs) and `APIError`. Credentials come from the build config via Info.plist.
- `APIClient+Recap.swift`: `fetchWeeklyRecap(weekOf:)`, the `weekly_recaps` row for a week (via `rawGET`).
- `APIClient+Watch.swift`: `fetchWatchFixtures()` (tonight's `watch_fixtures`, named columns) and `saveWatchFixtures` (the `save_watch_fixtures` RPC; builds its own POST, ponytail in the file).
- `Analytics.swift`: `AnalyticsEvent` and `Analytics`: queues events in UserDefaults, sends batches to `log_events`, rotates the install id on Delete My Data.
- `AttributionService.swift`: `Attribution`, the ATT prompt and the one Meta custom event, `activated`.
- `AudioPlayerService.swift`: `AudioPlayerService`, system speech for reading news aloud.
- `CacheService.swift`: `CachedContentItem` and `CacheService` (SwiftData cache of feed items).
- `CalendarSyncService.swift`: `CalendarSyncService`, one-way sync of fixtures into per-club iOS calendars.
- `GlossaryService.swift`: `GlossaryService`, loads and indexes the bundled glossary (term or alias lookup).
- `LingoCalls.swift`: `LingoCalls`, the "called it" slip (what is offered, and whether a line came up). Pure.
- `LingoCallOutcomes.swift`: `LingoCalls.WireOutcome` and the outcomes for a played game, from the `last_match` card's `call_outcomes` (goal, half-time, full-time) or the scoreline. Pure.
- `MatchdayActivity.swift`: `MatchdayLog`, the `matchday_action` event (element + action), and `MatchdayActivityObserver`, which logs each answer in the Pre-game quiz from the store.
- `LingoCallTemplates.swift`: `LingoCalls.personalised`, which fills a call's `lineTemplate` (`{opp}`, `{us}`, `{oppStar}`) for the fixture, and `MatchCalls.applying`. Pure.
- `LingoDeck.swift`: `LingoCalendar` (hand-kept transfer-window dates), `MatchContext`, `LingoFixtures`, and the deck's self-check. Reads the fixture's context.
- `MatchContext+Live.swift`: the two games Matchday shows while his match is on: `playing` (the live one, however long it runs) and `upNext`. DEBUG `-gdLingoContext live` with `-gdLiveMatch`.
- `LingoWeekendDeck.swift`: `LingoWeekendDeck` (the seven: which words, in what order, the two options) and `lingoLeadSelfCheck`.
- `LiveClubPack.swift`: `LiveClubPack` (builder for "His club, right now") and `LiveClubPackService` (fetches `team_pages` and caches).
- `LiveSquadPack.swift`: `LiveSquadPack` and `LiveSquadService`: the "His squad" and league big-names packs from the `players` table.
- `MyTurnContentService.swift`: `MyTurnContentService`, bundled My Turn JSON plus newer downloads from `my_turn_content`.
- `MyTurnStoreMatchCalls.swift`: `MyTurnStore.MatchCalls`, the stored slip (ids, and the words each line said when she picked it), and its upload retry. Nothing fills in a slip since 2026-12-25.
- `MyTurnStore.swift`: `MyTurnStore`, one tolerant-decoded JSON blob in UserDefaults (quiz rounds, drill sessions, saved lines, calls).
- `NotificationService.swift`: `NotificationService` (permission, APNs token registration) and `LatestOnlyQueue`.
- `PlayerHooks.swift`: `PlayerHooks`, one dated sentence per player from season columns. Pure.
- `PlayerSlots.swift`: `PlayerSlots`, fills `{slot}` tokens in Lingo cards with real players from the fixture. Pure.
- `SharedAnalytics.swift`: `SharedAnalytics`, App Group keys shared with the Notification Service Extension.
- `WatchBells.swift`: `WatchBells`, the Champions League bells: the local set (`watchBells.v1`, cap 6, pruning, no bell on a followed club's game), sent whole after each change, after every token registration and cleared by Delete My Data; `selfCheck` (DEBUG).
- `UnreadTracker.swift`: `UnreadTracker`, per-context last-viewed timestamps for unread counts.

## Never change without
- The app's key may call exactly six RPCs (ARCHITECTURE.md §9): `register_device_token`, `register_la_token`, `save_match_calls`, `save_watch_fixtures`, `log_events`, `delete_app_events`. A new RPC call needs a grant and `scripts/db-health.sh` section 7 updated.
- `AnalyticsEvent` raw values must equal the allowed list in `log_events` (migration 142); `scripts/verify-tracking-plan.sh` and `docs/TRACKING_PLAN.md` fail on drift.
- `SharedAnalytics.swift` is compiled into the app and the notification extension; the extension cannot see the app's own UserDefaults.
- `MyTurnStore` persists under the key `myTurnState.v1`; saved state must keep decoding (new fields `decodeIfPresent` with a default). No streaks, no daily goals.
- `LingoCalls.swift` follows `tools/myturn/CALLED_IT_CONTRACT.md` and reads `tools/myturn/call_vectors.json`; `backend/supabase/functions/_shared/match-calls.ts` reads the same file. Change them together.
- Static My Turn content may not name a current manager or player (`tools/myturn/CONTENT_PRINCIPLES.md`): the packs build them on the phone from `team_pages` and `players`. Manager comes from `teams.manager_name` (`DATA_SOURCES.md`).
- `LingoCalendar` in `LingoDeck.swift` is hand-maintained; the `stale-data-audit` skill checks it.
- Pure builders stay deterministic (seeded from ids, no clock or network) so a paused round returns with the same questions.

## Tests / checks
No unit-test target. `LingoCalls`, `PlayerHooks`, `PlayerSlots` and `MyTurnStore` carry self-checks (asserts, DEBUG builds); `myTurnTolerantDecodeSelfCheck` in `MyTurnStore.swift` guards old saved state. Otherwise the build and `gd-ui-check` screenshots. `scripts/verify-tracking-plan.sh` covers `Analytics.swift`.

## Behaviour
See [ARCHITECTURE.md §6 iOS app structure](../../../ARCHITECTURE.md) (Study, caching, analytics, attribution), [§5 push and live match](../../../ARCHITECTURE.md) and [§9 data layer](../../../ARCHITECTURE.md).
