# ios/GoalDigger/Views

Every SwiftUI screen, grouped by subfolder. `ios/GoalDigger/App/GoalDiggerApp.swift` (outside this folder) owns the tab bar and the root; each tab's top view is below. Shared design tokens and components live in `ios/GoalDigger/Design`, not here.

**Entry points**: `Feed/FeedView.swift` (Feed tab), `Matchday/MatchdayView.swift` (Matchday tab), `Team/TeamPageView.swift` (club tab, `.id(teamId)`), `MyTurn/MyTurnView.swift` (Study tab; "My Turn" in code), `Onboarding/OnboardingFlow.swift` (first run), `Settings/SettingsView.swift` (sheet behind the gear).

## Detail
- `Detail/ContentDetailView.swift`: article detail ("Good to know", "Things to say", backstory, post-match, Ones to watch) plus `InfoCardView`, `TalkingPointCard`, `PostMatchCard`. Opened from Feed and from article pushes.
## Feed
- `Feed/FeedView.swift`: immersive full-screen cards, live box, notification banner, `FreshnessCard`; keyed on `appState.activeContext`.
## Matchday
- `Matchday/MatchdayView.swift`: After and Before sections; After reads `cards.last_match`.
- `Matchday/MatchdayCard.swift`: the card shape for the result on After and "Get to know" on Before.
- `Matchday/MatchdayView+Debug.swift`: DEBUG-only `LastMatchCard.debugSample` behind `-gdLastMatch`; no shipping code.
- `Matchday/LiveMatchSheet.swift`: the match page behind the live card (Feed and Matchday; tap `ios/GoalDigger/Design/Components/LiveMatchCard.swift`), presented by `MainTabView` off `LiveBriefPoller.openMatch` so it outlives the card at the whistle. DEBUG `-gdLiveMatch` (sample match), `-gdLiveMatchOpen`.
- `Matchday/ChampionsNightSection.swift`: "Champions League tonight" above After/Before (absent with no rows): each match's score or kick-off, its stat line and a bell (`ios/GoalDigger/Services/WatchBells.swift`); refreshes on appear and every 60 s while a match is on. DEBUG `-gdChampionsNight` (sample night), `-gdChampionsNightBell`, `-gdChampionsNightEnd`.
- `Matchday/OpponentPrepView.swift`: Before: "Get to know {opponent}" (lesson, quiz, the small "You know X" row), or the page's `next_fixture.preview` for a side outside the twenty clubs.
- `Matchday/OpponentPrepView+Debug.swift`: DEBUG-only `-gdLingoContext` page (`napoli`, `napoli-bare`, `none` or a `LingoFixtures` name), `-gdPrepOpponentQuiz`, `-gdPrepOpponentDone`, `-gdAuditDump`.
- `Matchday/OpponentLessonView.swift`: `OpponentLesson` (which pages, and which quiz questions they teach) and its pager.
- `Matchday/OnesToWatchView.swift`: the Ones to Watch block, used by `Detail/ContentDetailView.swift`.
## MyTurn
- `MyTurn/MyTurnView.swift`: three-segment shell (Say This, Lingo, Quiz) and the shared rows, popups and option buttons.
- `MyTurn/MyTurnPopup.swift`: `MyTurnPopup` (scrim, top placement, expand-in, VoiceOver modal), `MyTurnAnswerBox` (the mauve box with the rose frame) and the right/wrong badge; used by the quiz and the Overheard reveal.
- `MyTurn/HypeOverlay.swift`: `HypeCard`, the one-line reply after a round, and `HypeContent`.
- `MyTurn/LingoCallsView.swift`: a slip of sayings an earlier build saved for the next game, on top of Say This's "Your lines"; reads `ios/GoalDigger/Services/LingoCalls.swift`.
- `MyTurn/LingoOverheardView.swift`: the Overheard round and its reveal popup.
- `MyTurn/LingoView.swift`: Lingo: search, the glossary and Practise. DEBUG: runs the deck, slip and store self-checks.
- `MyTurn/MyTurnPractiseButton.swift`: the one primary button at the top of each module.
- `MyTurn/QuizView.swift`: quiz packs and rounds, including the live packs from `ios/GoalDigger/Services/LiveClubPack.swift`.
- `MyTurn/QuizAnswerContent.swift`: what sits inside the quiz's answer box (explanation, line to use, "Who he is"); shared by the popup and the review under the options.
- `MyTurn/SayThisPractiseView.swift`: the ten-situation practice session for Say This.
- `MyTurn/SayThisView.swift`: the situation bank, "Your lines", `SayThisLineRow`.
## Onboarding
- `Onboarding/OnboardingFlow.swift`: the step machine (`OnboardingStep`) that hosts every onboarding screen below.
- `Onboarding/WelcomeView.swift`: first screen.
- `Onboarding/HerNameView.swift`: her name, local-only.
- `Onboarding/HisNameView.swift`: his name and who he is to her.
- `Onboarding/OptionalPLTeamView.swift`: pick up to two Premier League clubs (the name is historical; the step is mandatory).
- `Onboarding/CountrySelectionView.swift`: country picker, not offered while `CountryFollowing` is off.
- `Onboarding/TierSelectionView.swift`: tier choice.
- `Onboarding/NotificationPromptView.swift`: the push permission ask.
- `Onboarding/MeetTeamView.swift`: first look at his team, from the cached team page.
- `Onboarding/MeetManagerView.swift`: the manager card; skipped when the page has none.
- `Onboarding/HowItWorksView.swift`: three explainer cards.
- `Onboarding/CalendarOptInView.swift`: asks to sync fixtures to her calendar via `ios/GoalDigger/Services/CalendarSyncService.swift`.
- `Onboarding/SeasonPrimerView.swift`: one-beat primer from `team_season_state`; only after a Delete-My-Data re-onboard.
## Player
- `Player/PlayerCardView.swift`: `PlayerCardModal`, the player sheet opened from the club page, quiz and detail view.
## Recap
- `Recap/RecapGate.swift`: the Feed tab's destination for an article: a Monday brief with a `weekly_recaps` row opens `WeeklyRecapView`, anything else (or any error) `Detail/ContentDetailView.swift` as before. DEBUG `-gdRecap` (with `-gdOpenItem <uuid>`) loads the sample in `ios/GoalDigger/Models/WeeklyRecap+DebugSample.swift`.
- `Recap/WeeklyRecapView.swift`: the recap page (three lines, surprises, his club's week from the brief, table movers, every match); logs `recap_opened`. DEBUG `-gdRecapOpen <fixture_id,...>`, `-gdRecapScrollTo lines|surprises|club|table|matches|match-<id>`.
- `Recap/RecapMatchRow.swift`: one match as a row that opens (scorers, how it went, a line to say).
## Settings
- `Settings/SettingsView.swift`: settings plus `TeamPickerSheet`, `CountryPickerSheet`, `TierPickerSheet` and the `SettingsButton` modifier used by Feed and the club page.
## Team
- `Team/TeamPageView.swift`: page shell, tabs (Info, Calendar, Table), cache-first load; the other `TeamPageView+*` files extend it.
- `Team/TeamPageView+Info.swift`: Info tab card list and the link to the last game.
- `Team/ClubHistoryView.swift`: `ClubHistoryBox` ("The history" box under The basics, hidden without a file) and `ClubHistoryView`, the history page; reads `ios/GoalDigger/Models/ClubHistory.swift`. Open rows show the story and an "Ask him / Then ask" box; stickers (`image`, or the squad portrait for a legend without one) show only once the asset is in Assets.xcassets. DEBUG `-gdClubHistory`, `-gdClubHistoryOpen`, `-gdClubHistoryScrollTo`.
- `Team/TeamPageView+ComingUp.swift`: "Coming up" card and the opponent block.
- `Team/TeamPageView+People.swift`: manager feature and the ones-to-know carousel.
- `Team/TeamPageView+Calendar.swift`: Calendar tab.
- `Team/TeamPageView+Table.swift`: Table tab (League and Europe).
- `Team/TeamPageView+Dates.swift`: cached date formatters for the three tabs.
- `Team/TeamPageCard.swift`: `TeamPageCard`, the expandable card, and `PlayerPortrait`.
- `Team/TeamPageCountdown.swift`: kickoff countdown.
- `Team/TeamPageFormDots.swift`: last five results as lettered dots, newest first.
- `Team/FavoriteChip.swift`: the "Likely loss" / "Likely win" capsule from `next_fixture.favorite`, on Matchday › Before.
- `Team/TeamPagePlayerViews.swift`: `TeamPlayerAvatar`, `TeamPlayerPortrait`, `TeamCarouselArrow`.
- `Team/TeamPageStates.swift`: loading, error, warm placeholder and empty-tab views.
- `Team/TeamStandingsTable.swift`: the league table card; takes values only.

## Never change without
- The views read `Models` types that old and new server payloads share; render absent optional fields as nothing, never as a gap or crash. Gated features (`ios/GoalDigger/Models/TierGating.swift`) are absent, never padlocked.
- `TeamPageView` is keyed `.id(teamId)` and loads from `TeamPageCache` first; the `TeamPageView+*` split is a pure move, so state lives in `Team/TeamPageView.swift`.
- My Turn and Matchday modules stay mounted and switch by opacity, so a round in progress survives a segment switch. Pre-game always uses the first followed club.
- Debug launch args used by the screenshot harness (for example `-gdOnboardingStep` in `Onboarding/OnboardingFlow.swift`) stay behind `#if DEBUG`.
- Copy and brand voice: no streaks, dailies or padlocks; the manager card shows what the server wrote (from `teams.manager_name`, not API-Football `/coachs`; `DATA_SOURCES.md`).
- Several files are over the size baseline in `scripts/file-size-baseline.txt`; do not grow them, split instead.

## Tests / checks
No unit-test target. The build, and `gd-ui-check` before/after screenshots after any change under `Views` or `Design` (CLAUDE.md). Layout traps are in `IOS_GOTCHAS.md`.

## Behaviour
See [ARCHITECTURE.md §6 iOS app structure](../../../ARCHITECTURE.md) (tabs, Feed, Team page, Matchday, Study, tiers) and [§7 Onboarding flow](../../../ARCHITECTURE.md).
