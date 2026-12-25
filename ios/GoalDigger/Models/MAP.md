# ios/GoalDigger/Models

Plain value types and the one central store: the decoded shapes of what Supabase returns (feed items, team pages, season state, live briefs), the bundled My Turn content, and `AppState`. No networking and no views live here.

**Entry points**: `AppState.swift` (the `@Observable` store every view reads, `AppState.shared`) and `ContentItem.swift` (the decoders for the feed and the `team_pages.content` JSON).

## Files
- `AppState.swift`: `AppState` (follows, names, tier, flags, `activeContext`, `persistNow()`), plus `AppTab` and `MatchdaySection`. Read by every tab, `ios/GoalDigger/App/AppDelegate.swift` and the notification service.
- `ClubHistory.swift`: `ClubHistory` (story, eras, moments and legends each with story/ask/follow_up/optional image, honours, finishes) and `ClubHistoryStore`, which loads `ios/GoalDigger/Resources/ClubHistory/arsenal.json` (one file per club) from the bundle once per launch. Checked by `tools/myturn/validate_club_history.py`; a later `my_turn_content` module `club_history` overrides it (ponytail in the file).
- `Competition.swift`: `Competition`, the competitions covered, keyed by API-Football league id. Mirrors `backend/supabase/functions/_shared/league-helpers.ts`.
- `ContentItem.swift`: `ContentItem` (feed article), `InfoCard`, `PlayerCard`, `TeamPageContent` and every `TeamPageCards` card struct, `StandingsCard`, `TeamPageCache` (UserDefaults, per team). Decoded in `ios/GoalDigger/Services/APIClient.swift`, rendered in `Views/Team` and `Views/Feed`.
- `Country.swift`: `Country` and the `CountryFollowing` on/off gate (off; countries are inactive).
- `FeedContext.swift`: `FeedContext` (`.team` or `.everyoneTalking`) and its `storageKey`, used by `ios/GoalDigger/Services/UnreadTracker.swift` and `ios/GoalDigger/Views/Feed/FeedView.swift`.
- `GlossaryTerm.swift`: `GlossaryTerm`, loaded from the bundled glossary by `ios/GoalDigger/Services/GlossaryService.swift`.
- `InsiderItem.swift`: `InsiderItem`, the "things he doesn't know" row from `team_insider_items`.
- `LiveMatchBrief.swift`: `LiveMatchBrief` and `LiveBriefPoller` (60 s poll of the live brief during a live window); shown at the top of the club feed for T2+.
- `MockData.swift`: `MockData`, DEBUG-only offline fixtures; every call site is behind `#if DEBUG`.
- `LingoCall.swift`: `LingoCall` (a slip line; optional `lineTemplate` for lines that name the game) and `LingoCallTrigger`, moved out of `MyTurnContent.swift`.
- `LastMatchCard.swift`: `LastMatchCard`, the Matchday After card (with `call_outcomes` for the slip), moved out of `ContentItem.swift`.
- `MyTurnContent.swift`: the strict-decoded bundled My Turn shapes (`QuizContent`, `LingoContent`, `SayThisContent`, `MyTurnModule`). Loaded by `ios/GoalDigger/Services/MyTurnContentService.swift`.
- `Team.swift`: `Team`, the 20 selectable Premier League clubs for the season.
- `TeamSeasonState.swift`: `TeamSeasonState`, the `team_season_state` row behind the Season Primer.
- `TierGating.swift`: `TierGating.isAvailable(_:tier:)`; gated features are absent, never locked.
- `LiveMatchDetail.swift`: what the match page shows (sides, events with the running score, possession, passes, shots on target), the `detail` key of the live brief; an unknown event kind is dropped.
- `WatchFixture.swift`: `WatchFixture`, a `watch_fixtures` row (migration 175, `docs/CL_NIGHT_DESIGN.md`), tolerant decode (unknown status, null goals and line), its phase and the night's window; fetched by `ios/GoalDigger/Services/APIClient+Watch.swift`.
- `WeeklyRecap.swift`: `WeeklyRecap`, the `weekly_recaps` row (facts from `backend/supabase/functions/_shared/recap-facts.ts`, optional prose) and `weekKey(for:)`, the London Monday a brief belongs to; fetched by `ios/GoalDigger/Services/APIClient+Recap.swift`.
- `WeeklyRecap+DebugSample.swift`: DEBUG only, the recap of 12-14 Dec 2026 behind `-gdRecap`.

## Never change without
- Old app builds still decode what is on the server. `ContentItem` and the `TeamPageCards` structs decode tolerantly (`decodeIfPresent`, `try?`, the `Lossy` wrapper). Add fields as optional; never make an existing key required or rename it.
- `TeamPageCache` key `teamPage_<teamId>` (24 h) and the UserDefaults keys in `AppState` (`selectedTeams`, `selectedTier`, `hasCompletedOnboarding`, `hisName`, `herName` and the rest) are read by installed builds. Names are local-only and never sent to the server.
- `MyTurnContent.swift` decodes strictly and is checked by `tools/myturn/CONTENT_PRINCIPLES.md` and the validator in `tools/myturn`; a decode failure is a build bug. A stored `MyTurnModule` this enum no longer has falls back to Say This.
- `Team.swift` is a hand-maintained season roster and `Competition.swift` a league-id list: after a promotion or relegation change run the `stale-data-audit` skill. Team ids are the `teams.id` slugs.
- `CountryFollowing` is a gate, not a deletion: follows stay in `selectedCountries` and the `device_tokens` arrays.
- `MockData.swift` must stay inside `#if DEBUG`.

## Tests / checks
No unit-test target. Cover with the build (`xcodebuild -project ios/GoalDigger.xcodeproj -scheme GoalDigger -destination 'platform=iOS Simulator,name=iPhone 17 Pro' build`) and the `gd-ui-check` before/after screenshots when a change reaches a view. `scripts/file-size-baseline.txt` records the size of the large files here.

## Behaviour
See [ARCHITECTURE.md §6 iOS app structure](../../../ARCHITECTURE.md) and [§9 Data layer](../../../ARCHITECTURE.md).
