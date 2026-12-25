import SwiftUI

/// The match page: opens when she taps the live card on Feed or Matchday
/// (Anton, 2026-12-25). The score, what has happened so far with the home side
/// on the left and the away side on the right, and three numbers. Keeps itself
/// up to date off the same poll as the card.
struct LiveMatchSheet: View {
    let opened: LiveMatchBrief
    @State private var live = LiveBriefPoller.shared
    /// The last brief about this match: a finished game stops arriving, and
    /// the page she is reading must not empty.
    @State private var last: LiveMatchBrief?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    private var brief: LiveMatchBrief { last ?? opened }
    /// The server says so: silence (`isPaused`) or a look at her other club is not the end.
    private var isOver: Bool {
        live.entityId == opened.teamId && !live.isPaused && live.brief?.matchId != opened.matchId
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                if let detail = brief.detail {
                    VStack(spacing: 28) {
                        header(detail)
                        timeline(detail.rows.filter { !$0.event.isShootout }, title: "So far")
                        let kicks = detail.rows.filter(\.event.isShootout)
                        if !kicks.isEmpty { timeline(kicks, title: "Penalty shoot-out") }
                        numbers(detail)
                    }
                    .padding(.horizontal, Layout.screenPadding)
                    .padding(.top, 8)
                    .padding(.bottom, 40)
                }
            }
            .scrollIndicators(.hidden)
            .background(Color.appBackground.ignoresSafeArea())
            .navigationTitle("The match")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Color.appBackground, for: .navigationBar)
            .toolbarColorScheme(.dark, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }.foregroundColor(.hotRose)
                }
            }
        }
        .preferredColorScheme(.dark)
        .onChange(of: live.brief, initial: true) { _, new in
            if let new, new.matchId == opened.matchId, new.detail != nil { last = new }
        }
    }

    // MARK: Score

    private func header(_ d: LiveMatchDetail) -> some View {
        VStack(spacing: 14) {
            Group {
                if isOver {
                    Text("Not live any more.")
                } else {
                    LiveStatusLine(brief: brief, isPaused: live.isPaused)
                }
            }
            .font(.jakarta(13, weight: .semiBold))
            .foregroundColor(.softBlush)
            .multilineTextAlignment(.center)

            HStack(alignment: .top, spacing: 8) {
                club(d.home)
                Text("\(d.home.goals)-\(d.away.goals)")
                    .font(.spartanBlack(48))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .foregroundColor(.warmWhite)
                    .padding(.top, 10)
                    .layoutPriority(1)
                club(d.away)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(d.home.name) \(d.home.goals), \(d.away.name) \(d.away.goals)"
            + (isOver ? ". Not live any more." : ". \(brief.displayTriggerLabel.lowercased())"))
        .accessibilityAddTraits(.isHeader)
    }

    private func club(_ side: LiveMatchDetail.Side) -> some View {
        VStack(spacing: 8) {
            TeamCrestView(url: side.crestURL, size: 56)
            Text(side.name)
                .font(.jakarta(15, weight: .bold))
                .foregroundColor(.warmWhite)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: What has happened

    private func timeline(_ rows: [LiveMatchDetail.Row], title: String) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            sectionTitle(title)
            if rows.isEmpty {
                Text("No goals or cards yet.")
                    .font(.jakarta(14))
                    .foregroundColor(.softBlush)
            }
            ForEach(rows) { row($0) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func row(_ r: LiveMatchDetail.Row) -> some View {
        let e = r.event
        Group {
            if typeSize.isAccessibilitySize {
                // One column: two halves of a phone cannot hold a name each.
                HStack(alignment: .top, spacing: 10) {
                    EventMark(kind: e.kind)
                    words(r, clubName: true, leading: true)
                }
            } else {
                HStack(alignment: .top, spacing: 6) {
                    half(r, shown: e.isHome, leading: true)
                    Text(e.isShootout ? "" : e.minute)
                        .font(.jakarta(13, weight: .bold))
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .foregroundColor(.hotRose)
                        .frame(width: 48)
                    half(r, shown: !e.isHome, leading: false)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([e.isShootout ? nil : e.minute.replacingOccurrences(of: "'", with: " minutes"),
                             sideName(e), r.title, r.note].compactMap { $0 }.joined(separator: ", "))
    }

    @ViewBuilder
    private func half(_ r: LiveMatchDetail.Row, shown: Bool, leading: Bool) -> some View {
        HStack(alignment: .top, spacing: 8) {
            if shown {
                if leading { EventMark(kind: r.event.kind) }
                words(r, clubName: false, leading: leading)
                if !leading { EventMark(kind: r.event.kind) }
            }
        }
        .frame(maxWidth: .infinity, alignment: leading ? .leading : .trailing)
    }

    private func words(_ r: LiveMatchDetail.Row, clubName: Bool, leading: Bool) -> some View {
        VStack(alignment: leading ? .leading : .trailing, spacing: 2) {
            Text(clubName && !r.event.isShootout ? "\(r.event.minute) \(r.title)" : r.title)
                .font(.jakarta(14, weight: .bold))
                .foregroundColor(.warmWhite)
            let note = [clubName ? sideName(r.event) : nil, r.note].compactMap { $0 }.joined(separator: ", ")
            if !note.isEmpty {
                Text(note)
                    .font(.jakarta(12.5))
                    .foregroundColor(.softBlush.opacity(0.8))
            }
        }
        .multilineTextAlignment(leading ? .leading : .trailing)
        .fixedSize(horizontal: false, vertical: true)
    }

    private func sideName(_ e: LiveMatchDetail.Event) -> String {
        (e.isHome ? brief.detail?.home.name : brief.detail?.away.name) ?? ""
    }

    // MARK: The numbers

    private func numbers(_ d: LiveMatchDetail) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            sectionTitle("The numbers")
            if d.possession == nil, d.passes == nil, d.shotsOnTarget == nil {
                Text("These turn up a few minutes into the match.")
                    .font(.jakarta(14))
                    .foregroundColor(.softBlush)
            }
            if let p = d.possession { bar("Possession", p, unit: "%", d) }
            if let p = d.passes { bar("Passes", p, unit: "", d) }
            if let p = d.shotsOnTarget { bar("Shots on target", p, unit: "", d) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Both sides' number either side of the label, and one bar split between
    /// them. His club is the rose half.
    private func bar(_ label: String, _ p: LiveMatchDetail.Pair, unit: String, _ d: LiveMatchDetail) -> some View {
        let total = p.home + p.away
        let share = total == 0 ? 0.5 : CGFloat(p.home) / CGFloat(total)
        let homeIsHis = brief.teamId != d.away.id
        return VStack(spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("\(p.home)\(unit)").font(.jakarta(16, weight: .bold)).monospacedDigit()
                Spacer(minLength: 8)
                Text(label).font(.jakarta(14)).foregroundColor(.softBlush).multilineTextAlignment(.center)
                Spacer(minLength: 8)
                Text("\(p.away)\(unit)").font(.jakarta(16, weight: .bold)).monospacedDigit()
            }
            .foregroundColor(.warmWhite)
            GeometryReader { geo in
                HStack(spacing: 3) {
                    Capsule().fill(homeIsHis ? Color.hotRose : .softBlush.opacity(0.35))
                        .frame(width: max(0, (geo.size.width - 3) * share))
                    Capsule().fill(homeIsHis ? Color.softBlush.opacity(0.35) : .hotRose)
                }
            }
            .frame(height: 8)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label): \(d.home.name) \(p.home)\(unit), \(d.away.name) \(p.away)\(unit)")
    }

    private func sectionTitle(_ s: String) -> some View {
        Text(s)
            .font(.jakarta(17, weight: .bold))
            .foregroundColor(.warmWhite)
            .accessibilityAddTraits(.isHeader)
    }
}

/// The little sign in front of a line: a ball, a card, a crossed-out ball.
/// The one red in the app is a red card, because that is what it is.
private struct EventMark: View {
    let kind: String

    var body: some View {
        Group {
            switch kind {
            case "yellow": card(.gold)
            case "red": card(.answerWrongInk)
            case "missed_penalty", "goal_cancelled", "shootout_missed":
                Image(systemName: "xmark.circle.fill").foregroundColor(.softBlush.opacity(0.6))
            default:
                Image(systemName: "soccerball").foregroundColor(.warmWhite)
            }
        }
        .font(.system(size: 15, weight: .semibold))
        .frame(width: 18, height: 18)
        .accessibilityHidden(true)
    }

    private func card(_ color: Color) -> some View {
        RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 11, height: 15)
    }
}
