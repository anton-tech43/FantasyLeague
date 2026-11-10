import SwiftUI

/// The Calendar tab: upcoming fixtures with importance dots, and the last games.

extension TeamPageView {
    // MARK: - Calendar tab

    @ViewBuilder
    func calendarTab(_ cards: TeamPageCards) -> some View {
        // 15 rows is roughly to the end of the next block of the season; the
        // server sends no more, the cap is here so a longer list can never
        // turn the tab into an endless scroll.
        let fixtures = Array((cards.upcomingFixtures ?? []).prefix(25))
        let recent = cards.recentResults ?? []
        return VStack(spacing: Layout.cardSpacing) {
            if fixtures.isEmpty {
                TeamPageEmptyState(
                    icon: "calendar",
                    text: "No upcoming fixtures yet. Check back closer to kickoff."
                )
            } else {
                importanceLegend
                ForEach(fixtures) { calendarRowBody($0) }
            }
            if !recent.isEmpty {
                lastGamesSection(recent)
            }
        }
    }

    /// Collapsible "last games" list (E1): recent finished fixtures with the
    /// result, marked played. Collapsed by default so it doesn't crowd the
    /// upcoming list.
    @ViewBuilder
    private func lastGamesSection(_ recent: [RecentResult]) -> some View {
        VStack(spacing: Layout.cardSpacing) {
            Button {
                withAnimation(.easeInOut(duration: 0.2)) { showLastGames.toggle() }
            } label: {
                HStack(spacing: 6) {
                    Text(showLastGames ? "Hide last games" : "Show last games")
                        .font(.sectionHeader).tracking(1)
                        .foregroundColor(.hotRose)
                    Image(systemName: showLastGames ? "chevron.up" : "chevron.down")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundColor(.hotRose)
                    Spacer()
                }
            }
            .buttonStyle(.plain)

            if showLastGames {
                ForEach(recent) { lastGameRow($0) }
            }
        }
        .padding(.top, 4)
    }

    @ViewBuilder
    private func lastGameRow(_ r: RecentResult) -> some View {
        let parsed = Self.parseISO(r.date)
        HStack(alignment: .center, spacing: 14) {
            Text(r.outcome)
                .font(.feedHeadline)
                .foregroundColor(.warmWhite)
                .frame(width: 28, height: 28)
                .background(Circle().fill(resultColor(r.outcome)))
            VStack(alignment: .leading, spacing: 2) {
                Text(r.opponent)
                    .font(.feedHeadline).foregroundColor(.warmWhite)
                Text("\(parsed.map { Self.dayMonth($0) } ?? r.date) · \(r.venue.capitalized) · \(r.penaltiesText ?? "FT")")
                    .font(.feedTimestamp).foregroundColor(.warmWhite.opacity(0.6))
            }
            Spacer(minLength: 0)
            Text("\(r.teamScore)-\(r.oppScore)")
                .font(.feedHeadline).foregroundColor(.warmWhite)
        }
        .opacity(0.85)
    }

    private func resultColor(_ outcome: String) -> Color {
        switch outcome {
        case "W": return Color.hotRose.opacity(0.7)
        case "L": return Color.red.opacity(0.45)
        default:  return Color.warmWhite.opacity(0.2)
        }
    }

    @ViewBuilder
    private func calendarRowBody(_ f: UpcomingFixture) -> some View {
        Group {
            // Three columns side by side leave the club name a sliver at
            // accessibility text sizes — "Wolverhampton Wanderers" came out as
            // one letter per line. Above the accessibility threshold the row
            // stacks instead and every part gets the full width.
            if dynamicTypeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 10) {
                    calendarDateColumn(f)
                    calendarOpponentColumn(f)
                    calendarImportanceColumn(f)
                }
            } else {
                HStack(alignment: .top, spacing: 14) {
                    calendarDateColumn(f)
                        .frame(width: dateColumnWidth, alignment: .leading)
                    calendarOpponentColumn(f)
                        // Priority 1 so the club name gets the width it needs
                        // before the importance label does.
                        .layoutPriority(1)
                    Spacer(minLength: 0)
                    calendarImportanceColumn(f)
                        // No floor here. A 76pt minimum was tried on
                        // 2026-09-23 to stop "Champions League" breaking as
                        // "Champion s League", and it moved the break onto the
                        // club name instead — "Nottingha m Forest" at default
                        // text size on a 390pt phone, which is worse, because
                        // the club name is the thing she is reading. The
                        // column takes what is left and the label shrinks to
                        // fit it; both Texts below scale rather than split.
                        .frame(maxWidth: importanceColumnWidth, alignment: .trailing)
                }
            }
        }
        .padding(Layout.cardPadding)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(Color.deepMauve)
        .cornerRadius(Layout.cardCornerRadius)
        .overlay(
            RoundedRectangle(cornerRadius: Layout.cardCornerRadius)
                .stroke(Color.hotRose.opacity(0.15), lineWidth: 1)
        )
    }

    private func calendarDateColumn(_ f: UpcomingFixture) -> some View {
        let parsed = Self.parseISO(f.date)
        return VStack(alignment: .leading, spacing: 2) {
            Text(parsed.map { Self.dayOfWeek($0) } ?? "")
                .font(.sectionHeader).tracking(1)
                .foregroundColor(.hotRose)
            Text(parsed.map { Self.dayMonth($0) } ?? f.date)
                .font(.feedHeadline).foregroundColor(.warmWhite)
                // "2 Jan 2027" shrinks rather than wrapping onto two lines.
                .lineLimit(1).minimumScaleFactor(0.7)
            // A postponed game has no kickoff to show, and a TBD one has a
            // placeholder time that would be a lie if we printed it.
            if !f.isPostponed {
                Text(f.isTimeTBC ? "Time TBC" : (parsed.map { Self.kickoffTime($0) } ?? ""))
                    .font(.feedTimestamp).foregroundColor(.warmWhite.opacity(0.6))
            }
        }
    }

    private func calendarOpponentColumn(_ f: UpcomingFixture) -> some View {
        HStack(alignment: .top, spacing: 14) {
            TeamCrestView(url: f.opponentCrestURL, size: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(f.opponent)
                    .font(.feedHeadline).foregroundColor(.warmWhite)
                    // Wrap between words, shrink before splitting one.
                    // "Nottingham" is 99.6pt and the column is narrower than
                    // that on a 390pt phone once the date and the importance
                    // label have taken theirs.
                    .minimumScaleFactor(0.8)
                    .fixedSize(horizontal: false, vertical: true)
                Text(f.venue.capitalized)
                    .font(.feedTimestamp).foregroundColor(.warmWhite.opacity(0.6))
            }
        }
    }

    /// Dots + label (+ chevron hint when the row is tappable).
    /// One line above the list saying what the dots on every row are, so the
    /// rows themselves stay uncluttered (2026-10-03: nothing said).
    private var importanceLegend: some View {
        HStack(spacing: 8) {
            HStack(spacing: 3) {
                ForEach(1...5, id: \.self) { dot in
                    Circle()
                        .fill(dot <= 3 ? Color.hotRose : Color.mutedText.opacity(0.3))
                        .frame(width: 6, height: 6)
                }
            }
            Text("How big the game is: more dots, bigger game")
                .font(.feedTimestamp)
                .foregroundColor(.warmWhite.opacity(0.6))
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 4)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("The dots show how big each game is. More dots, bigger game.")
    }

    /// "Premier League" -> "Premier\nLeague": a competition name always breaks
    /// at its first space, so it wraps the same way on every row. A longer
    /// label is the routine's own prose ("Survival fight at the Emirates") and
    /// wraps where it fits.
    static func twoRowLabel(_ label: String) -> String {
        let words = label.split(separator: " ", maxSplits: 1)
        guard words.count == 2, label.split(separator: " ").count <= 3 else { return label }
        return "\(words[0])\n\(words[1])"
    }

    private func calendarImportanceColumn(_ f: UpcomingFixture) -> some View {
        VStack(alignment: .trailing, spacing: 4) {
            HStack(spacing: 3) {
                // A postponed game gets one dot: it is still on the list,
                // but it is not something to plan the evening around.
                let dots = f.isPostponed ? 1 : f.importanceDots
                ForEach(1...5, id: \.self) { dot in
                    Circle()
                        .fill(dot <= dots ? Color.hotRose : Color.mutedText.opacity(0.3))
                        .frame(width: 6, height: 6)
                }
            }
            Text(f.isPostponed ? "Postponed" : Self.twoRowLabel(f.importanceLabel))
                .font(.feedTimestamp).foregroundColor(.hotRose)
                // Always two rows tall, so "Premier League" and "Premier"
                // never differ in height from row to row (Anton, 2026-11-10).
                .lineLimit(2, reservesSpace: true)
                // Shrink before splitting a word: the label is free text
                // from the server and the next one may be longer than
                // anything the floor above was measured against.
                .minimumScaleFactor(0.6)
                .multilineTextAlignment(.trailing)
        }
    }
}
