import SwiftUI

/// The Info tab: the scroll of cards, and the one-line link to the game just played.

extension TeamPageView {
    // MARK: - Cards section

    @ViewBuilder
    func cardsSection(_ cards: TeamPageCards) -> some View {
        // Card 1: the next game. It is the reason she opened the page, so it
        // sits above everything else, after the whistle too: the game just
        // played is one line under it that opens Matchday › After, its one
        // home (council TEAM-01-15; the After card here hid Sunday's preview).
        if let fixture = cards.nextFixture {
            comingUpCard(fixture).id(TeamCardType.comingUp)
        }
        if let last = cards.lastMatch, !last.isExpired, Team(rawValue: teamId) != nil {
            afterLink(last, recent: cards.recentResults ?? [])
        }

        // Card 1: The basics
        if let basics = cards.basics {
            TeamPageCard(
                title: "The basics",
                primaryText: basics.nickname,
                zone2Label: "",
                talkingPoint: nil,
                isStatic: true,
                isExpanded: expandedCard == .basics,
                onTap: { toggleCard(.basics) },
                zone1Collapsed: {
                    // The glance line: last season's finish when we have it
                    // (the fact she is most likely to need first), otherwise
                    // the stadium, otherwise the nickname — the collapsed card
                    // always has a visible second line.
                    Text(basics.lastSeason.map { "Last season: \($0)" } ?? basics.stadium ?? basics.nickname)
                        .font(.jakarta(13, weight: .regular))
                        .foregroundColor(.warmWhite.opacity(0.7))
                        .lineLimit(1)
                },
                zone1Expanded: {
                    VStack(alignment: .leading, spacing: 6) {
                        infoLine(label: "Known as", value: basics.nickname)
                        if let stadium = basics.stadium {
                            infoLine(label: "Home ground", value: stadium)
                        }
                        // The three facts that place a club: how long in the
                        // top flight, last season, last league title.
                        if let since = basics.plSince {
                            infoLine(label: "Top flight", value: since)
                        }
                        if let last = basics.lastSeason {
                            infoLine(label: "Last season", value: last)
                        }
                        if let title = basics.lastTitle {
                            infoLine(label: "Last league title", value: title)
                        }
                        Text(appState.personalise(basics.funFact))
                            .font(.jakarta(13, weight: .regular))
                            .foregroundColor(.warmWhite.opacity(0.7))
                            .padding(.top, 4)
                    }
                }
            )
        }

        // The history: its own page, opened from a box under The basics
        // (docs/PLAN_2026-12-16.md D). No file for the club, no box.
        if let history = ClubHistoryStore.history(for: teamId) {
            ClubHistoryBox(history: history)
        }

        // Card 2: The manager. Skip when the backend's "<UNKNOWN>" placeholder
        // landed in the data (team-page-generator's fallback for missing
        // API-Football coach data). Otherwise the card would render the
        // literal string to users.
        if let manager = cards.manager, manager.name != "<UNKNOWN>",
           let portrait = PlayerPortrait.asset(club: teamId, name: manager.name) {
            managerFeature(manager, portrait: portrait).id(TeamCardType.manager)
        } else if let manager = cards.manager, manager.name != "<UNKNOWN>" {
            TeamPageCard(
                title: "The manager",
                primaryText: manager.name,
                zone2Label: "Ask \(appState.pObject):",
                talkingPoint: manager.question.map { appState.personalise($0) },
                isStatic: true,
                isExpanded: expandedCard == .manager,
                onTap: { toggleCard(.manager) },
                leadingImageURL: manager.photoURL.flatMap(URL.init),
                zone1Collapsed: { EmptyView() },
                zone1Expanded: {
                    Text(appState.personalise(manager.summary))
                        .font(.jakarta(14, weight: .regular))
                        .foregroundColor(.warmWhite.opacity(0.9))
                        .padding(.top, 2)
                }
            )
        }

        // Card 3: Ones to know — one man at a time, big, and the next one a
        // swipe or a tap away (Anton, 2026-10-01: three in a list was too
        // small closed and too much open).
        if let onesToKnow = cards.onesToKnow, !onesToKnow.players.isEmpty {
            onesToKnowCarousel(onesToKnow).id(TeamCardType.onesToKnow)
        }

        // Card 4: The rivalry
        if let rivalry = cards.rivalry {
            TeamPageCard(
                title: "The rivalry",
                primaryText: rivalry.rival ?? rivalsHeadline(appState.personalise(rivalry.text)),
                zone2Label: "",
                talkingPoint: nil,
                isStatic: true,
                isExpanded: expandedCard == .rivalry,
                onTap: { toggleCard(.rivalry) },
                hidePrimaryWhenExpanded: true,
                leadingImageURL: rivalry.rivalCrestURL,
                zone1Collapsed: { EmptyView() },
                zone1Expanded: {
                    Text(appState.personalise(rivalry.text))
                        .font(.jakarta(14, weight: .regular))
                        .foregroundColor(.warmWhite.opacity(0.9))
                }
            )
            .id(TeamCardType.rivalry)
        }

        // Card 5: How they're doing. The season sentence lives in here when
        // it is opened: "The season so far" was its own card and said the
        // position a third time (council TEAM-01-60).
        if let form = cards.form {
            TeamPageCard(
                title: "How they're doing",
                primaryText: form.leaguePositionLabel,
                zone2Label: "",
                talkingPoint: nil,
                isExpanded: expandedCard == .form,
                onTap: { toggleCard(.form) },
                zone1Collapsed: {
                    TeamPageFormDots(recentForm: form.recentForm)
                },
                zone1Expanded: {
                    VStack(alignment: .leading, spacing: 6) {
                        TeamPageFormDots(recentForm: form.recentForm)

                        Text(appState.personalise(form.formSummary))
                            .font(.jakarta(14, weight: .regular))
                            .foregroundColor(.warmWhite.opacity(0.9))
                        if let season = cards.season {
                            Text(appState.personalise(season.summary))
                                .font(.jakarta(14, weight: .regular))
                                .foregroundColor(.warmWhite.opacity(0.9))
                                .padding(.top, 2)
                        }
                    }
                }
            )
            .id(TeamCardType.form)
        }

        // Card 8 (T2+ only): "Things he doesn't know" — 4 niche items
        // (latest of each type: stat / history / oddity / anecdote)
        // refreshed by the gd-insider cloud routine. Headlines only,
        // no body text — InsiderHeadlineRow keeps it compact. Gating:
        // TierGating.isAvailable(.insiderCard, tier:) returns true for
        // tier 2 and 3 — T1 users never see it. Section also hides if
        // the team has no items yet (brand-new entity the routine hasn't
        // populated, or a backfill skip).
        if TierGating.isAvailable(.insiderCard, tier: appState.selectedTier),
           !insiderSet.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("Things \(appState.pSubject) \(appState.usesHeVoice ? "doesn't" : "don't") know".uppercased())
                    .font(.sectionHeader)
                    .tracking(1)
                    .foregroundColor(.mutedText)
                    // Align with the row's inner padding (14pt around the
                    // rose bar + content) so the tracker label sits flush
                    // with each row's content edge.
                    .padding(.leading, 14)
                VStack(spacing: 8) {
                    ForEach(insiderSet) { item in
                        InsiderHeadlineRow(item: item)
                    }
                }
            }
            .padding(.top, 8)
        }
    }

    /// "After Chelsea: lost on pens ›": opens Matchday on After for this club,
    /// which the switcher is already on (the club page follows it).
    private func afterLink(_ last: LastMatchCard, recent: [RecentResult]) -> some View {
        Button {
            appState.pendingOpenAfter = true
        } label: {
            HStack {
                Text(last.afterLine(recent: recent))
                    .font(.jakarta(14, weight: .bold))
                    .foregroundColor(.warmWhite)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                Text("›")
                    .font(.jakarta(16, weight: .bold))
                    .foregroundColor(.hotRose)
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .background(Color.deepMauve)
            .cornerRadius(12)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens Matchday on the game just played")
    }

    // MARK: - Helpers

    func toggleCard(_ type: TeamCardType) {
        withAnimation(.spring(duration: 0.3)) {
            expandedCard = (expandedCard == type) ? nil : type
        }
    }

    /// Rivalry blurbs from team-page-generator are shaped `"<rivals> — <context>..."`.
    /// Split on the dash to surface just the rival names as a headline.
    private func rivalsHeadline(_ text: String) -> String {
        // "<Rival> — the X derby..." or "<Rival>, the X derby..." → the rival.
        let separators: [Character] = ["—", "–", ",", "."]
        if let idx = text.firstIndex(where: { separators.contains($0) }) {
            let head = text[..<idx].trimmingCharacters(in: .whitespaces)
            if !head.isEmpty && head.count <= 40 && head.split(separator: " ").count <= 4 { return head }
        }
        // "X's fiercest rivalry is with <Rival>, ..." → the rival.
        if let range = text.range(of: " with ") {
            let tail = text[range.upperBound...]
            if let end = tail.firstIndex(where: { separators.contains($0) }) {
                let name = tail[..<end].trimmingCharacters(in: .whitespaces)
                if !name.isEmpty && name.count <= 40 { return name }
            }
        }
        return "The rivalry"
    }

    @ViewBuilder
    private func infoLine(label: String, value: String) -> some View {
        HStack(spacing: 8) {
            Text(label)
                .font(.jakarta(12, weight: .regular))
                .foregroundColor(.warmWhite.opacity(0.5))
            Text(value)
                .font(.jakarta(14, weight: .bold))
                .foregroundColor(.warmWhite)
        }
    }
}
