import SwiftUI

/// The Table tab: league and European standings, freshness note, competition note.

extension TeamPageView {
    // MARK: - Table tab

    @ViewBuilder
    func tableTab(_ cards: TeamPageCards) -> some View {
        // Two tables when the club is in Europe: the league they live in and
        // the competition they are visiting. Before this the Table tab showed
        // only the league, so a Champions League night had a Coming-up card,
        // a calendar row and no table anywhere.
        let europe = cards.europeStandings.flatMap { $0.entries.isEmpty ? nil : $0 }
        let league = cards.standings.flatMap { $0.entries.isEmpty ? nil : $0 }

        if league != nil || europe != nil {
            VStack(alignment: .leading, spacing: 8) {
                if let europe, let league {
                    standingsSwitcher(league: league, europe: europe)
                } else if let only = league ?? europe {
                    Text(only.competitionLabel.uppercased())
                        .font(.sectionHeader).tracking(1)
                        .foregroundColor(.hotRose.opacity(0.7))
                        .padding(.leading, 14)
                    standingsTable(only.entries)
                    freshnessNote(only)
                    competitionNote(only.competitionLabel)
                }
            }
        } else {
            TeamPageEmptyState(icon: "tablecells", text: "Standings will appear when the data lands.")
        }
    }

    /// League / Europe switcher. Same visual language as the Info / Calendar /
    /// Table control above it, one level down and quieter.
    @ViewBuilder
    private func standingsSwitcher(league: StandingsCard, europe: StandingsCard) -> some View {
        // No explicit choice yet means the league table, which is what the tab
        // shows. Comparing the raw nil highlighted neither half of the switcher.
        let scope = standingsScope ?? league.competitionLabel
        HStack(spacing: 0) {
            ForEach([league, europe], id: \.competitionLabel) { card in
                let selected = scope == card.competitionLabel
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) { standingsScope = card.competitionLabel }
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                } label: {
                    Text(card.competitionLabel)
                        .font(.jakarta(13, weight: .semiBold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity)
                        .frame(height: 34)
                        .background(selected ? Color.hotRose : Color.clear)
                        .foregroundColor(selected ? .warmWhite : .warmWhite.opacity(0.6))
                        .cornerRadius(10)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .padding(.horizontal, 6)

        let shown = scope == europe.competitionLabel ? europe : league
        standingsTable(shown.entries)
        freshnessNote(shown)
        competitionNote(shown.competitionLabel)
    }

    /// "Table as of Sun 8 Nov · 4 clubs have a game in hand", from whichever
    /// parts the card carries. Right after a match the feed's table can lag by
    /// hours; this is how she can tell. Nothing at all on older cards.
    @ViewBuilder
    private func freshnessNote(_ card: StandingsCard) -> some View {
        let parts = Self.freshnessParts(card)
        if !parts.isEmpty {
            Text(parts.joined(separator: " · "))
                .font(.jakarta(12, weight: .regular))
                .foregroundColor(.warmWhite.opacity(0.55))
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 14)
                .accessibilityLabel(parts.joined(separator: ", "))
        }
    }

    private static func freshnessParts(_ card: StandingsCard) -> [String] {
        var parts: [String] = []
        if let raw = card.apiUpdatedAt, let d = parseISO(raw) {
            // API-Football stamps a date (midnight UTC), not a time: print the
            // day in UTC so a phone west of London does not show the day before,
            // and the time only if the feed ever sends one.
            var cal = Calendar(identifier: .gregorian)
            cal.timeZone = TimeZone(identifier: "UTC")!
            let hm = cal.dateComponents([.hour, .minute], from: d)
            let midnight = hm.hour == 0 && hm.minute == 0
            parts.append("Table as of " + (midnight ? tableDayFmt.string(from: d) : kickoffLineFmt.string(from: d)))
        }
        if let n = card.clubsOnFewerGames, n > 0 {
            // Four or more clubs behind is a round still being played, not
            // games in hand: on a Sunday afternoon half the league is on P-1.
            parts.append(n >= 4 ? "\(n) clubs still to play this round"
                         : n == 1 ? "1 club has a game in hand" : "\(n) clubs have a game in hand")
        }
        return parts
    }

    private static let tableDayFmt: DateFormatter = {
        let f = DateFormatter()
        f.locale = copyLocale
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "EEE d MMM"
        return f
    }()

    /// One line under the table saying what the competition is, tappable for
    /// the full glossary entry (Anton 2026-10-27). The label can carry a
    /// sponsor or season ("UEFA Europa League 2026/27"), so match the name in it.
    @ViewBuilder
    private func competitionNote(_ label: String) -> some View {
        if let name = Competition.allCases.map(\.name).first(where: { label.localizedCaseInsensitiveContains($0) }),
           let entry = GlossaryService.shared.lookup(name) {
            GlossaryButton(term: name) {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(entry.explanation.prefix { $0 != "." } + ".")
                        .font(.jakarta(13, weight: .regular))
                        .foregroundColor(.warmWhite.opacity(0.65))
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Image(systemName: "info.circle")
                        .font(.jakarta(12, weight: .regular))
                        .foregroundColor(.hotRose)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .padding(.horizontal, 14)
            .padding(.top, 4)
        }
    }

    private func standingsTable(_ entries: [StandingsEntry]) -> some View {
        TeamStandingsTable(
            entries: entries,
            userApiFootballId: userApiFootballId,
            userName: entityDisplayName
        )
    }

    /// The followed club's API-Football id, to match its standings row.
    private var userApiFootballId: Int? {
        if let team = Team(rawValue: teamId) { return team.apiFootballId }
        if let country = Country(rawValue: teamId) { return country.apiFootballId }
        return nil
    }
}
