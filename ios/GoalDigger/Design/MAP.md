# ios/GoalDigger/Design

Shared look: tokens in `Theme.swift`, reusable views in `Components/`. Screens are in `ios/GoalDigger/Views` (see `ios/GoalDigger/Views/MAP.md`).

## Tokens
- `Theme.swift`: `Color` palette and semantic names (and `Color(hex:)`), `Font.jakarta` / `spartanBlack` and type tokens, `Layout` spacing and radii, `cardStyle()`, `stickerFade()`, `PrimaryButtonStyle`, `FittingScrollView`, `Date.relativeTimestamp`. Used everywhere. The Live Activity widget does not compile it and keeps its own copy of the palette.

## Components
- `Components/AffectedTeamsHeader.swift`: one or two crests above an article headline. Used by `../Views/Detail/ContentDetailView.swift`.
- `Components/BadgeView.swift`: content-type badge. Used by `../Views/Detail/ContentDetailView.swift`.
- `Components/CollapsibleSection.swift`: tap-to-open section; the caller owns the open flag. Used by `../Views/Settings/SettingsView.swift`.
- `Components/ContextSwitcherView.swift`: the dropdown that switches feed context. Used by `../Views/Feed/FeedView.swift`.
- `Components/EmptyStateView.swift`: "Quiet on his end." Used by `../Views/Feed/FeedView.swift`.
- `Components/EveryoneEmptyStateCard.swift`: empty card for the "Everyone's Talking About" feed. Used by `../Views/Feed/FeedView.swift`.
- `Components/GlossaryText.swift`: text with tappable glossary terms, `GlossaryButton`, the term sheet and `glossarySheet`. Used by `../Views/Detail/ContentDetailView.swift`, `../Views/Onboarding/SeasonPrimerView.swift`, `../Views/Team/TeamPageView+People.swift`, `../Views/Team/TeamPageView+Table.swift` and `ImmersiveCard`. Terms: `ios/GoalDigger/Services/GlossaryService.swift`.
- `Components/GoalDiggerWordmark.swift`: the wordmark. Used by `../Views/Onboarding/WelcomeView.swift`.
- `Components/ImmersiveCard.swift`: the full-screen feed card and `TightHeadline`. Used by `../Views/Feed/FeedView.swift`; `matchdayLabel` is self-checked in `ios/GoalDigger/App/AppDelegate.swift`.
- `Components/ImmersiveSkeletonCard.swift`: loading card, plus `SkeletonLine`, `shimmering()` and `loadingSkeleton()`. Used by `../Views/Feed/FeedView.swift`, `../Views/Detail/ContentDetailView.swift`, `../Views/Onboarding/SeasonPrimerView.swift`, `../Views/Onboarding/MeetTeamView.swift`, `../Views/Onboarding/MeetManagerView.swift`, `../Views/Team/TeamPageStates.swift`.
- `Components/InsiderCard.swift`: "Things he doesn't know" card. Used by `../Views/Feed/FeedView.swift`.
- `Components/InsiderHeadlineRow.swift`: its compact row. Used by `../Views/Team/TeamPageView+Info.swift`.
- `Components/LiveMatchCard.swift`: the live card (`LiveMatchCard`) and `LiveStatusLine`. Card used by `../Views/Feed/FeedView.swift` and `../Views/Matchday/MatchdayView.swift`; status line by `../Views/Matchday/LiveMatchSheet.swift`.
- `Components/OnboardingTextField.swift`: UIKit-backed text field. Used by `../Views/Onboarding/HerNameView.swift`, `../Views/Onboarding/HisNameView.swift`.
- `Components/ProgressDotsView.swift`: onboarding progress dots. Used by `../Views/Onboarding/OnboardingFlow.swift`.
- `Components/ShareableCardRenderer.swift`: only `CopyButton` now (copies a talking point; nothing shares an image). Used by `../Views/Detail/ContentDetailView.swift`.
- `Components/TeamCrestView.swift`: crest or flag with fallback, and `CrestLoader` (cache). Used across Detail, Feed, Matchday, Onboarding, Recap, Team, and by `AffectedTeamsHeader` and `ContextSwitcherView`.
- `Components/TeamPickerCard.swift`: club tile. Used by `../Views/Settings/SettingsView.swift`.

## Never change without
- The app forces dark mode, so SwiftUI `TextField` renders wrong: use `OnboardingTextField`.
- `TeamCrestView` keeps loaded images through view rebuilds; do not go back to a bare `AsyncImage`.
- Any change here needs `gd-ui-check` screenshots (CLAUDE.md).

## Tests / checks
No unit-test target: the build and screenshots.
