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
                                .font(.jakarta(14, weight: .medium))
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
                    labelled(played ? "Played" : "Still to come", kickoffText(long: true))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 12)
        } label: {
            closedLabel
        }
        .disclosureGroupStyle(RecapDisclosureStyle())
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
                    Text(match.home.name).lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity, alignment: .leading)
                    // Fixed and centred, so the scores line up down the list
                    // whatever the length of the names either side.
                    centre.frame(width: 64)
                    Text(match.away.name).lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity, alignment: .trailing)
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

    /// Monday night's game is over by Tuesday, but the recap is written before
    /// it: its score is in next week's.
    private var played: Bool {
        guard !["PST", "CANC", "ABD"].contains(match.status), let d = match.kickoffDate else { return false }
        return d.addingTimeInterval(2.25 * 3600) < Date()
    }

    private func kickoffText(long: Bool) -> String {
        switch match.status {
        case "PST": return "Postponed"
        case "CANC", "ABD": return "Called off"
        default: break
        }
        guard let d = match.kickoffDate else { return match.status }
        if played { return long ? "\(Self.dayFmt.string(from: d)). The score is in next week's recap." : "Played" }
        return (long ? Self.longFmt : Self.shortFmt).string(from: d)
    }

    /// The club page's locale: English names, her own 12/24-hour clock.
    private static func fmt(_ template: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = TeamPageView.copyLocale
        f.setLocalizedDateFormatFromTemplate(template)
        f.amSymbol = "am"; f.pmSymbol = "pm"
        return f
    }
    private static let longFmt = fmt("EEEE d MMM jm")
    private static let shortFmt = fmt("EEE jm")
    private static let dayFmt = fmt("EEEE d MMM")
}

/// The disclosure with a hotRose chevron, as on the surprise rows and the
/// history page (the system one draws it white here), and its state said to
/// VoiceOver.
private struct RecapDisclosureStyle: DisclosureGroupStyle {
    func makeBody(configuration: Configuration) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.spring(duration: 0.3)) { configuration.isExpanded.toggle() }
            } label: {
                HStack(spacing: 8) {
                    configuration.label
                    Image(systemName: "chevron.right")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundColor(.hotRose)
                        .rotationEffect(.degrees(configuration.isExpanded ? 90 : 0))
                        .accessibilityHidden(true)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(configuration.isExpanded ? "Expanded" : "Collapsed")
            .accessibilityHint(configuration.isExpanded ? "Closes the match" : "Opens the scorers")
            if configuration.isExpanded { configuration.content }
        }
    }
}
