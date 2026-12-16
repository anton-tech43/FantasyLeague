import SwiftUI

/// One match of the week on the recap page, the expanding-row pattern of the
/// club history page. Closed: crests, names, the score (or the kickoff, for a
/// game still to come). Open: the scorers with minutes, how it went
/// (classifyFinish's reading, written on the server) and, when the routine
/// wrote one that passed its check, a line worth saying.
struct RecapMatchRow: View {
    let match: WeeklyRecap.Match
    let line: String?
    @Binding var isOpen: Bool
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        DisclosureGroup(isExpanded: $isOpen) {
            VStack(alignment: .leading, spacing: 12) {
                if match.finished {
                    if !match.goals.isEmpty { scorers }
                    if let how = match.how {
                        labelled("How it went", how.line)
                    }
                    if let line {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Say this:").font(.jakarta(13, weight: .bold))
                            Text(line)
                                .font(.jakarta(14, weight: .mediumItalic))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .foregroundColor(.warmWhite)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.hotRose)
                        .cornerRadius(12)
                        .accessibilityElement(children: .combine)
                    }
                } else {
                    labelled("Still to come", kickoffText(long: true))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 12)
        } label: {
            closedLabel
        }
        .tint(.hotRose)
        .padding(14)
        .recapCard()
    }

    // MARK: - Closed

    @ViewBuilder private var closedLabel: some View {
        Group {
            if dynamicTypeSize.isAccessibilitySize {
                // Stacked: at the largest sizes the one-line layout truncated names.
                VStack(alignment: .leading, spacing: 6) {
                    sideLine(match.home, goals: match.score?.home)
                    sideLine(match.away, goals: match.score?.away)
                    if !match.finished { Text(kickoffText(long: false)).font(.jakarta(13)).foregroundColor(.mutedText) }
                }
            } else {
                HStack(spacing: 8) {
                    TeamCrestView(url: match.home.team?.crestURL, size: 24)
                    Text(match.home.name).frame(maxWidth: .infinity, alignment: .leading)
                    centre.layoutPriority(1)
                    Text(match.away.name).frame(maxWidth: .infinity, alignment: .trailing).multilineTextAlignment(.trailing)
                    TeamCrestView(url: match.away.team?.crestURL, size: 24)
                }
                .font(.jakarta(15, weight: .bold))
                .foregroundColor(.warmWhite)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(closedAccessibility)
    }

    @ViewBuilder private var centre: some View {
        if let s = match.score {
            Text("\(s.home) - \(s.away)")
                .font(.spartanBlack(20))
                .foregroundColor(.warmWhite)
                .monospacedDigit()
        } else {
            Text(kickoffText(long: false))
                .font(.jakarta(12, weight: .semiBold))
                .foregroundColor(.mutedText)
        }
    }

    private func sideLine(_ side: WeeklyRecap.Side, goals: Int?) -> some View {
        HStack(spacing: 8) {
            TeamCrestView(url: side.team?.crestURL, size: 24)
            Text(side.name).font(.jakarta(15, weight: .bold)).foregroundColor(.warmWhite)
            Spacer(minLength: 4)
            if let goals { Text("\(goals)").font(.spartanBlack(20)).foregroundColor(.warmWhite) }
        }
    }

    private var closedAccessibility: String {
        if let s = match.score { return "\(match.home.name) \(s.home), \(match.away.name) \(s.away)" }
        return "\(match.home.name) against \(match.away.name), \(kickoffText(long: true))"
    }

    // MARK: - Open

    private var scorers: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("GOALS")
                .font(.jakarta(11, weight: .semiBold))
                .tracking(0.5)
                .foregroundColor(.mutedText)
            ForEach(Array(match.goals.enumerated()), id: \.offset) { _, g in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(g.minute)
                        .font(.jakarta(13, weight: .bold))
                        .foregroundColor(.hotRose)
                        .frame(minWidth: 40, alignment: .leading)
                    Text(scorerText(g))
                        .font(.jakarta(14))
                        .foregroundColor(.warmWhite.opacity(0.9))
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func scorerText(_ g: WeeklyRecap.Goal) -> String {
        let team = g.side == "home" ? match.home.name : match.away.name
        let name = g.player?.trimmingCharacters(in: .whitespaces) ?? "Unknown scorer"
        let extra = g.ownGoal ? " (own goal)" : g.penalty ? " (pen)" : ""
        return "\(name)\(extra), \(team)"
    }

    private func labelled(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title.uppercased())
                .font(.jakarta(11, weight: .semiBold))
                .tracking(0.5)
                .foregroundColor(.mutedText)
            Text(text)
                .font(.jakarta(15, weight: .semiBold))
                .foregroundColor(.warmWhite)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    private func kickoffText(long: Bool) -> String {
        guard let d = match.kickoffDate else { return match.status }
        let f = DateFormatter()
        f.dateFormat = long ? "EEEE d MMM, HH:mm" : "EEE HH:mm"
        return f.string(from: d)
    }
}
