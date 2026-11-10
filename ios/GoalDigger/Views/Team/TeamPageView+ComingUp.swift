import SwiftUI

/// The "Coming up" card on the Info tab and the opponent block inside it.

extension TeamPageView {
    // MARK: - Coming up card

    @ViewBuilder
    func comingUpCard(_ fixture: NextFixtureCard) -> some View {
        // The opponent's own API id when the fixture carries one, else the
        // matching Calendar row's, else a PL club resolved by name.
        let crest = fixture.opponentApiId.flatMap { URL(string: "https://media.api-sports.io/football/teams/\($0).png") }
            ?? content?.cards.upcomingFixtures?.first { String($0.date.prefix(10)) == String(fixture.date.prefix(10)) }?.opponentCrestURL
            ?? Team.allCases.first {
                $0.displayName.caseInsensitiveCompare(fixture.opponent) == .orderedSame
                    || $0.shortName.caseInsensitiveCompare(fixture.opponent) == .orderedSame
            }?.crestURL
        TeamPageCard(
            title: "Coming up",
            primaryText: "\(fixture.opponent) (\(fixture.venue.uppercased()))",
            zone2Label: comingUpLabel(for: fixture.date),
            talkingPoint: fixture.talkingPoint.map { appState.personalise($0) },
            isExpanded: expandedCard == .comingUp,
            onTap: { toggleCard(.comingUp) },
            leadingImageURL: crest,
            // The strip opens the preview in place — kickoff, the preview, his
            // ones to watch, a line to say — on every club's page. From
            // 2026-10-07 it left the page for My Turn on the first club's,
            // and Anton wants it back: the useful part was not having to
            // leave (2026-10-27).
            footerLabel: "The preview ›",
            onFooterTap: nil,
            zone1Collapsed: {
                // The date and time on a line of their own, the chips on the
                // next: sharing one, a match-day kickoff was cut to "at 1…"
                // and the cup to "League Cu…" (council TEAM-01-23/24).
                VStack(alignment: .leading, spacing: 6) {
                    Text(formattedFixtureDate(fixture.date))
                        .font(.jakarta(13, weight: .regular))
                        .foregroundColor(.warmWhite.opacity(0.7))
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                    if fixture.competitionShort != nil || fixture.favorite != nil {
                        HStack(spacing: 8) {
                            // Which competition. "Hull City, home" on a League
                            // Cup night was indistinguishable from a league Saturday.
                            if let competition = fixture.competitionShort {
                                Text(competition)
                                    .font(.jakarta(11, weight: .bold))
                                    .foregroundColor(.warmWhite.opacity(0.85))
                                    .fixedSize()
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 3)
                                    .background(Capsule().fill(Color.warmWhite.opacity(0.12)))
                            }
                            if let favorite = fixture.favorite {
                                Text(favorite.label)
                                    .font(.jakarta(11, weight: .bold))
                                    .foregroundColor(.hotRose)
                                    .lineLimit(1)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 3)
                                    .background(Capsule().fill(Color.hotRose.opacity(0.12)))
                            }
                        }
                    }
                }
            },
            zone1Expanded: {
                VStack(alignment: .leading, spacing: 8) {
                    // The favourite chip stays in the collapsed part above,
                    // which is still on screen (council TEAM-02-03).
                    Text(kickoffLine(fixture))
                        .font(.jakarta(13, weight: .bold))
                        .foregroundColor(.warmWhite.opacity(0.7))

                    // The preview is the deterministic paragraph, then
                    // optionally a blank line and one sentence of colour from
                    // the Monday routine. Older WC previews run to many
                    // paragraphs and carry the opponent detail inline, so they
                    // keep today's rule: whole text unless the opponent block
                    // below is going to say it structurally.
                    let opponent = content?.cards.onesToKnow?.opponent
                    let hasStructuredOpponent = !(opponent?.players.isEmpty ?? true)
                    let preview = fixture.preview ?? ""
                    let paragraphs = preview.components(separatedBy: "\n\n")
                    let colour = paragraphs.count == 2 ? paragraphs[1] : nil
                    let previewText = (hasStructuredOpponent || colour != nil)
                        ? (paragraphs.first ?? preview)
                        : preview
                    if !previewText.isEmpty {
                        Text(appState.personalise(previewText))
                            .font(.jakarta(14, weight: .regular))
                            .foregroundColor(.warmWhite.opacity(0.9))
                    }
                    if let colour, !colour.isEmpty {
                        Text(appState.personalise(colour))
                            .font(.jakarta(13, weight: .regular))
                            .foregroundColor(.warmWhite.opacity(0.6))
                    }
                    if let opponent, !opponent.players.isEmpty {
                        opponentSection(opponent)
                    }
                }
            }
        )
    }

    /// "Tue 16 Sep, 8pm · Europa League · home". The competition chip on the
    /// collapsed card already strips the sponsor parenthetical; a league game
    /// has no competition recorded, and saying "Premier League" is friendlier
    /// than leaving a gap.
    private func kickoffLine(_ fixture: NextFixtureCard) -> String {
        var parts: [String] = []
        if let date = Self.parseISO(fixture.date) {
            // "8pm" reads better than "8:00pm"; a 19:45 kickoff keeps both. On a
            // 24-hour device the same trim would make "21:00" read "21", so it
            // only applies when the clock actually printed am/pm.
            let s = Self.kickoffLineFmt.string(from: date)
            let is12Hour = s.localizedCaseInsensitiveContains(Self.kickoffLineFmt.pmSymbol)
                || s.localizedCaseInsensitiveContains(Self.kickoffLineFmt.amSymbol)
            parts.append(is12Hour ? s.replacingOccurrences(of: ":00", with: "") : s)
        }
        // A cup competition already carries its round ("League Cup, last 32");
        // a league round is "Regular Season - 4", which says nothing.
        let round = fixture.round.flatMap { $0.hasPrefix("Regular Season") ? nil : $0 }
        parts.append(fixture.competitionShort ?? round ?? "Premier League")
        parts.append(fixture.venue.lowercased())
        return parts.joined(separator: " · ")
    }

    private func comingUpLabel(for dateString: String) -> String {
        guard let date = Self.parseISO(dateString) else { return "Coming up:" }

        if Calendar.current.isDateInToday(date) {
            let hour = Calendar.current.component(.hour, from: date)
            return hour >= 17 ? "Tonight:" : "This afternoon:"
        }

        let daysUntil = Calendar.current.dateComponents([.day], from: Date(), to: date).day ?? 0
        if daysUntil <= 7 {
            let weekday = Calendar.current.component(.weekday, from: date)
            let isWeekend = weekday == 1 || weekday == 7 // Sun or Sat
            return isWeekend ? "This weekend:" : "This week:"
        }
        return "Coming up:"
    }

    /// "Tue 8 Sep, 8:45pm" for the collapsed Coming-up row. The weekday was
    /// spelled out until a competition chip joined it on the same line and the
    /// time started truncating; the Calendar tab abbreviates it too.
    private func formattedFixtureDate(_ isoDate: String) -> String {
        guard let date = Self.parseISO(isoDate) else { return isoDate }
        return Self.kickoffLineFmt.string(from: date)
    }

    /// The upcoming opponent's key players, rendered inside the "Coming up"
    /// card (which already names the opponent) under a bold hot-rose header.
    /// Bold names + positions + photos, with a row gap between players for
    /// breathing room. Rows are non-tappable (no dossier lookup for the away
    /// side). This is the structured counterpart to the plain-text opponent
    /// detail in next_fixture.preview.
    @ViewBuilder
    private func opponentSection(_ opp: OpponentSide) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Their ones to watch")
                .font(.jakarta(13, weight: .bold))
                .foregroundColor(.hotRose)
                .padding(.top, 6)
            ForEach(Array(opp.players.prefix(3))) { player in
                playerRow(player: player, tappable: false)
            }
        }
    }
}
