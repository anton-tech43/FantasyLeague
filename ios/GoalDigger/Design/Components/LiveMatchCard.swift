import SwiftUI

/// Top-of-feed card shown when his team has a live PL match in progress.
/// Polled into existence every 60s by FeedView. Visually distinct from the
/// normal feed cards: hot-rose live indicator that pulses, trigger label
/// (HALF TIME / 75 MIN / etc), then the brief headline + body. No vertical
/// rose accent bar — this is the loudest card on the feed and shouldn't be
/// camouflaged among the others. Every tier sees the score, minute and
/// scorers; the written commentary and the table are Match-fit and up.
struct LiveMatchCard: View {
    let brief: LiveMatchBrief
    var showsProse = true
    /// No successful poll for three minutes: the clock stops and the card
    /// says so, rather than run a frozen score past 100' (24 Oct outage).
    var isPaused = false

    @State private var pulseOn = false
    @Environment(\.dynamicTypeSize) private var typeSize

    private func scorerColumn(_ goals: [LiveMatchBrief.Scorer], alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 4) {
            ForEach(goals) { scorer in
                let name = Text(scorer.player + (scorer.penalty == true ? " (pen)" : ""))
                    .font(.jakarta(13, weight: .regular))
                    .foregroundColor(.warmWhite)
                let minute = Text(scorer.minute)
                    .font(.jakarta(12, weight: .bold))
                    .foregroundColor(.hotRose)
                HStack(spacing: 6) {
                    if alignment == .leading { minute; name } else { name; minute }
                }
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            }
        }
        .frame(maxWidth: .infinity, alignment: alignment == .leading ? .leading : .trailing)
    }

    var body: some View {
        if brief.detail != nil {
            Button { open() } label: { card.contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the match: goals, cards and the numbers.")
                #if DEBUG
                // `-gdLiveMatchOpen` opens it: simctl cannot tap.
                .task { if ProcessInfo.processInfo.arguments.contains("-gdLiveMatchOpen") { open() } }
                #endif
        } else {
            card
        }
    }

    /// Presented by MainTabView, not here: at the whistle the card goes, and a
    /// page it presented would shut in her face.
    private func open() {
        MatchdayLog.log("live_match", "open")
        LiveBriefPoller.shared.openMatch = brief
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 10) {
            // Top row: pulsing dot + LIVE + trigger label + minute
            HStack(spacing: 8) {
                // Pulsing live indicator. Uses opacity + scale animation
                // so it reads as "active" without being annoying.
                Circle()
                    .fill(Color.hotRose)
                    .frame(width: 10, height: 10)
                    .scaleEffect(pulseOn && !isPaused ? 1.4 : 1.0)
                    .opacity(pulseOn && !isPaused ? 0.5 : 1.0)
                    .animation(
                        .easeInOut(duration: 1.0).repeatForever(autoreverses: true),
                        value: pulseOn
                    )

                Text("LIVE")
                    .font(.jakarta(11, weight: .bold))
                    .tracking(1.5)
                    .foregroundColor(.hotRose)

                Text("·")
                    .font(.jakarta(11, weight: .bold))
                    .foregroundColor(.warmWhite.opacity(0.5))

                Text(brief.displayTriggerLabel)
                    .font(.jakarta(11, weight: .semiBold))
                    .tracking(1)
                    .foregroundColor(.warmWhite.opacity(0.8))

                if isPaused {
                    Text("·")
                        .font(.jakarta(11, weight: .bold))
                        .foregroundColor(.warmWhite.opacity(0.5))
                    Text("Score paused, reconnecting")
                        .font(.jakarta(11, weight: .semiBold))
                        .foregroundColor(.warmWhite.opacity(0.8))
                } else if let minute = brief.runningMinute {
                    Text("·")
                        .font(.jakarta(11, weight: .bold))
                        .foregroundColor(.warmWhite.opacity(0.5))
                    RunningMinute(minute: minute)
                        .font(.jakarta(11, weight: .semiBold))
                        .foregroundColor(.warmWhite.opacity(0.8))
                }

                Spacer(minLength: 0)
                if brief.detail != nil {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundColor(.hotRose)
                }
            }
            .lineLimit(1)
            .minimumScaleFactor(0.5)

            // Headline — the hook, bold
            Text(brief.headline)
                .font(.jakarta(17, weight: .bold))
                .foregroundColor(.warmWhite)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)

            // Scorers — home goals on the left, away on the right, each in
            // minute order, under the scoreline the headline carries (Anton
            // 2026-10-27: "goalscorers per side", not one mixed list).
            if let scorers = brief.scorers, !scorers.isEmpty {
                // One above the other at the accessibility sizes: side by side
                // the names were cut to "Bukayo S…".
                let columns = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 4)) : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
                columns {
                    scorerColumn(scorers.filter { $0.side != "away" }, alignment: .leading)
                    scorerColumn(scorers.filter { $0.side == "away" }, alignment: .trailing)
                }
                .padding(.top, 2)
            }

            // Body — the context, regular
            if showsProse {
            Text(brief.body)
                .font(.jakarta(15, weight: .regular))
                .foregroundColor(.warmWhite.opacity(0.85))
                .lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
            }

            // Group standings — the live box doubles as group context during
            // the match. Compact: position, team, played, points.
            if showsProse, let standings = brief.standings, !standings.entries.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    Text(standings.competitionLabel.uppercased())
                        .font(.jakarta(11, weight: .bold))
                        .tracking(1)
                        .foregroundColor(.hotRose)
                        .padding(.top, 6)
                    ForEach(standings.entries) { row in
                        HStack(spacing: 10) {
                            Text("\(row.rank)")
                                .font(.jakarta(12, weight: .semiBold))
                                .foregroundColor(.warmWhite.opacity(0.5))
                                .frame(width: 12, alignment: .leading)
                            Text(row.team)
                                .font(.jakarta(13, weight: .regular))
                                .foregroundColor(.warmWhite)
                                .lineLimit(1)
                            Spacer(minLength: 8)
                            Text("\(row.played)")
                                .font(.jakarta(12, weight: .regular))
                                .foregroundColor(.warmWhite.opacity(0.55))
                            Text("\(row.points)")
                                .font(.jakarta(13, weight: .bold))
                                .foregroundColor(.warmWhite)
                                .frame(width: 22, alignment: .trailing)
                        }
                    }
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(
            // Subtle hot-rose tint over deep mauve. Reads as "alive" without
            // being so loud it overpowers the rest of the feed.
            ZStack {
                Color.deepMauve
                Color.hotRose.opacity(0.08)
            }
        )
        .overlay(
            RoundedRectangle(cornerRadius: Layout.cardCornerRadius)
                .stroke(Color.hotRose.opacity(0.5), lineWidth: 1.5)
        )
        .cornerRadius(Layout.cardCornerRadius)
        .onAppear {
            // Start the pulse on first appear. SwiftUI restores animation
            // state when the view returns from background.
            pulseOn = true
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Live match update for your team: \(brief.headline)." + (isPaused ? " Score paused, reconnecting." : "") + (showsProse ? " \(brief.body)" : ""))
    }
}

/// "2nd half · 71' / 90", the status line of the match page.
struct LiveStatusLine: View {
    let brief: LiveMatchBrief
    let isPaused: Bool

    var body: some View {
        HStack(spacing: 6) {
            Text(isPaused ? "Score paused, reconnecting" : brief.displayTriggerLabel)
            if !isPaused, let minute = brief.runningMinute {
                Text("·")
                RunningMinute(minute: minute)
            }
        }
    }
}

/// The live minute, moving on its own between the 60-second refreshes of the
/// brief. Anchored to when this minute arrived; a fresh minute from the server
/// re-anchors it, so drift never exceeds one refresh.
private struct RunningMinute: View {
    let minute: Int
    @State private var anchor = Date()

    var body: some View {
        TimelineView(.periodic(from: .now, by: 10)) { context in
            let m = minute + max(0, Int(context.date.timeIntervalSince(anchor) / 60))
            Text(m <= 90 ? "\(m)' / 90" : "\(m)'")
                .monospacedDigit()
        }
        .onChange(of: minute) { _, _ in anchor = Date() }
    }
}
