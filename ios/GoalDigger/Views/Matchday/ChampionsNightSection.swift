import SwiftUI
import UIKit

/// "Champions League tonight" at the top of Matchday (docs/CL_NIGHT_DESIGN.md):
/// every Champions League match of the night, how each is going in a line from
/// the stats, and a bell that sends this phone every push for that match.
/// With no rows it is nothing at all, so a night without the Champions League
/// leaves Matchday exactly as it was.
struct ChampionsNightSection: View {
    @Environment(AppState.self) private var appState
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var bells = WatchBells.shared
    @State private var fixtures: [WatchFixture] = []
    /// The row whose seventh bell was refused, for its one-line note.
    @State private var refused: Int?
    @State private var loggedShown = false
    @State private var rowsHeight: CGFloat = 0
    /// Pushes allowed. A refusal made later in iOS Settings draws every bell
    /// off; the stored set is kept for when they come back.
    @State private var pushesAllowed = true

    var body: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: 0).accessibilityHidden(true)
            if !fixtures.isEmpty { card }
        }
        .task(id: scenePhase) { await refreshLoop() }
        .onDisappear { loggedShown = false }
    }

    // MARK: Card

    private var card: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Champions League tonight")
                    .font(.jakarta(17, weight: .bold))
                    .foregroundColor(.warmWhite)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if let round = fixtures.lazy.compactMap({ WatchFixture.shownRound($0.round) }).first {
                    Text(round)
                        .font(.jakarta(13, weight: .medium))
                        .foregroundColor(.mutedText)
                }
            }
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(fixtures) { f in
                            if f.id != fixtures.first?.id { Divider().overlay(Color.feedDivider) }
                            row(f).id(f.id)
                        }
                    }
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { rowsHeight = $0 }
                }
                #if DEBUG
                // `-gdChampionsNightEnd`: the list scrolled to its last match, for screenshots.
                .task(id: rowsHeight) {
                    if ProcessInfo.processInfo.arguments.contains("-gdChampionsNightEnd") { proxy.scrollTo(fixtures.last?.id, anchor: .bottom) }
                }
                #endif
            }
            .scrollBounceBehavior(.basedOnSize)
            // A night has up to nine games: the list scrolls inside the card
            // rather than push After and Before off the screen.
            .containerRelativeFrame(.vertical) { length, _ in min(rowsHeight, length * Self.listShare) }
            if bells.saveFailed && !bells.ids.isEmpty {
                Text("Couldn't save that. Trying again when you're online.")
                    .font(.jakarta(13, weight: .medium))
                    .foregroundColor(.mutedText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(ZStack { Color.deepMauve; Color.hotRose.opacity(0.08) })
        .overlay(RoundedRectangle(cornerRadius: Layout.cardCornerRadius).stroke(Color.hotRose.opacity(0.5), lineWidth: 1.5))
        .cornerRadius(Layout.cardCornerRadius)
        // Above After and Before, as the Feed's banner sits above the cards:
        // past the first accessibility size it would leave them no room.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.horizontal, MatchdayCard.edge)
        .padding(.top, 8)
    }

    // MARK: Row

    private func row(_ f: WatchFixture) -> some View {
        HStack(alignment: .center, spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                if typeSize.isAccessibilitySize { stacked(f) } else { oneLine(f) }
                ForEach(notes(f), id: \.self) { note in
                    Text(note)
                        .font(.jakarta(13, weight: .medium))
                        .foregroundColor(.mutedText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if refused == f.id {
                    Text("Six matches is the limit.")
                        .font(.jakarta(13, weight: .semiBold))
                        .foregroundColor(.hotRose)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(rowLabel(f))
            bell(f)
        }
        .padding(.vertical, 8)
    }

    private func oneLine(_ f: WatchFixture) -> some View {
        HStack(spacing: 8) {
            TeamCrestView(url: crest(f.homeApiId), size: 22)
            // Two rows before a cut: "Paris Saint Germain" does not fit in one.
            Text(f.homeName).lineLimit(2).minimumScaleFactor(0.8).frame(maxWidth: .infinity, alignment: .leading)
            centre(f).frame(width: 64)
            Text(f.awayName).lineLimit(2).minimumScaleFactor(0.8).multilineTextAlignment(.trailing)
                .frame(maxWidth: .infinity, alignment: .trailing)
            TeamCrestView(url: crest(f.awayApiId), size: 22)
        }
        .font(.jakarta(15, weight: .bold))
        .foregroundColor(.warmWhite)
    }

    /// The largest sizes: one side per line, so no name is cut.
    private func stacked(_ f: WatchFixture) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            side(f.homeApiId, f.homeName, f.hasScore ? f.homeGoals : nil)
            side(f.awayApiId, f.awayName, f.hasScore ? f.awayGoals : nil)
            Text(state(f)).font(.jakarta(13, weight: .semiBold)).foregroundColor(.mutedText)
        }
    }

    private func side(_ apiId: Int?, _ name: String, _ goals: Int?) -> some View {
        HStack(spacing: 8) {
            TeamCrestView(url: crest(apiId), size: 22)
            Text(name).font(.jakarta(15, weight: .bold)).foregroundColor(.warmWhite)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            if let goals { Text("\(goals)").font(.spartanBlack(20)).foregroundColor(.warmWhite) }
        }
    }

    @ViewBuilder private func centre(_ f: WatchFixture) -> some View {
        if f.hasScore, let h = f.homeGoals, let a = f.awayGoals {
            VStack(spacing: 0) {
                Text("\(h) - \(a)").font(.spartanBlack(20)).monospacedDigit()
                Text(state(f)).font(.jakarta(11, weight: .semiBold))
                    .foregroundColor(f.phase == .live ? .hotRose : .mutedText)
            }
        } else {
            Text(state(f)).font(.jakarta(12, weight: .semiBold)).foregroundColor(.mutedText)
                .lineLimit(1).minimumScaleFactor(0.7)
        }
    }

    @ViewBuilder private func bell(_ f: WatchFixture) -> some View {
        if WatchBells.canBell(f, followed: followed) {
            let on = pushesAllowed && bells.ids.contains(f.id)
            Button { Task { await tapBell(f) } } label: {
                Image(systemName: on ? "bell.fill" : "bell")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundColor(on ? .hotRose : .warmWhite.opacity(0.7))
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Notify me about \(f.title)")
            .accessibilityValue(on ? "On" : "Off")
        } else {
            // The room the bell would take, so the scores stay in one column.
            Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
        }
    }

    // MARK: Words

    /// "20:00" before, "62'" in play, "HT", "FT" (or AET, pens) after.
    private func state(_ f: WatchFixture) -> String {
        switch f.phase {
        case .upcoming: return f.kickoff.map(TeamPageView.kickoffTime) ?? "Tonight"
        case .halfTime: return "HT"
        case .finished: return f.status == "AET" ? "AET" : f.status == "PEN" ? "Pens" : "FT"
        case .off: return f.status == "PST" ? "Postponed" : "Called off"
        case .live:
            switch f.status {
            case "BT": return "Break"
            case "P": return "Pens"
            case "INT", "SUSP": return "Stopped"
            default: return f.elapsed.map { "\($0)'" } ?? "Live"
            }
        }
    }

    /// The stat line, and on her own club's game why it has no bell.
    private func notes(_ f: WatchFixture) -> [String] {
        var out: [String] = []
        if f.phase != .off, let line = f.line { out.append(line) }
        if WatchBells.followsSide(f, followed: followed) && !f.isOver { out.append("You already get this one.") }
        return out
    }

    private func rowLabel(_ f: WatchFixture) -> String {
        var parts: [String]
        if f.hasScore, let h = f.homeGoals, let a = f.awayGoals {
            parts = ["\(f.homeName) \(h), \(f.awayName) \(a)", spoken(state(f))]
        } else {
            parts = ["\(f.homeName) against \(f.awayName)",
                     f.phase == .upcoming ? "kick-off \(state(f))" : state(f)]
        }
        parts += notes(f)
        if refused == f.id { parts.append("Six matches is the limit.") }
        return parts.joined(separator: ", ")
    }

    private func spoken(_ s: String) -> String {
        switch s {
        case "HT": return "half time"
        case "FT": return "full time"
        case "AET": return "after extra time"
        case "Pens": return "penalties"
        default: return s.hasSuffix("'") ? "\(s.dropLast()) minutes" : s
        }
    }

    private func crest(_ apiId: Int?) -> URL? {
        apiId.flatMap { URL(string: "https://media.api-sports.io/football/teams/\($0).png") }
    }

    private var followed: Set<Int> { Set(appState.selectedTeams.map(\.apiFootballId)) }

    // MARK: Bell

    private func tapBell(_ f: WatchFixture) async {
        refused = nil
        if pushesAllowed && bells.ids.contains(f.id) {
            _ = bells.toggle(f.id)
            MatchdayLog.log("cl_bell", "off", ["fixture_id": f.id])
            return
        }
        // No pushes allowed: the Feed banner's flow, and the bell stays off.
        let status = await NotificationService.shared.checkNotificationStatus()
        if !(status == .authorized || status == .provisional || status == .ephemeral) {
            MatchdayLog.log("cl_bell", "permission_needed", ["fixture_id": f.id])
            if status == .notDetermined {
                let granted = await NotificationService.shared.requestPermission()
                appState.notificationPermissionRequested = true
                guard granted else { return }
            } else {
                if let url = URL(string: UIApplication.openSettingsURLString) { await UIApplication.shared.open(url) }
                return
            }
        }
        pushesAllowed = true
        // Kept while pushes were off: allowed again, it is simply on.
        if bells.ids.contains(f.id) { MatchdayLog.log("cl_bell", "on", ["fixture_id": f.id]); bells.upload(); return }
        switch bells.toggle(f.id) {
        case .full:
            refused = f.id
            AccessibilityNotification.Announcement("Six matches is the limit.").post()
        case .on: MatchdayLog.log("cl_bell", "on", ["fixture_id": f.id])
        case .off: break
        }
    }

    // MARK: Refresh

    /// On appear, then every 60 s while a match is on or a bell is waiting to
    /// be saved, else at the next kick-off; it ends when nothing is on or to
    /// come, when the tab goes away or when the app leaves the foreground.
    private func refreshLoop() async {
        guard scenePhase == .active else { return }
        #if DEBUG
        if !Self.checked { Self.checked = true; assert(WatchBells.selfCheck(), "the bell rules or the night's decode are wrong") }
        #endif
        let status = await NotificationService.shared.checkNotificationStatus()
        pushesAllowed = status == .authorized || status == .provisional || status == .ephemeral
        bells.upload()  // a new try on every appear and return to the foreground
        while !Task.isCancelled {
            await load()
            let pending = bells.needsUpload && bells.canSend && !bells.saveFailed
            guard let wait = pending ? 60 : WatchFixture.nextLook(fixtures, now: Date()) else { return }
            try? await Task.sleep(for: .seconds(wait))
        }
    }

    /// Under 700 pt tall (an SE) the list takes less of the screen.
    private static var listShare: CGFloat { UIScreen.main.bounds.height < 700 ? 0.3 : 0.4 }

    /// A day without the Champions League answers "nothing" once per quarter
    /// hour, not on every appear and every return to the app.
    private static var emptyUntil: Date?

    private func load() async {
        var rows: [WatchFixture]
        #if DEBUG
        if let sample = WatchFixture.debugNight {
            rows = sample
            if ProcessInfo.processInfo.arguments.contains("-gdChampionsNightBell"),
               let live = rows.first(where: { $0.phase == .live && WatchBells.canBell($0, followed: followed) }),
               !bells.ids.contains(live.id) { _ = bells.toggle(live.id) }
            show(rows)
            return
        }
        #endif
        guard APIClient.shared.isConfigured, (Self.emptyUntil ?? .distantPast) < Date() else { return }
        do { rows = try await APIClient.shared.fetchWatchFixtures() } catch { return }  // keep what is on screen
        Self.emptyUntil = rows.isEmpty ? Date().addingTimeInterval(15 * 60) : nil
        show(rows)
        bells.prune(fixtures: rows, followed: followed)  // a changed set sends itself
    }

    private func show(_ rows: [WatchFixture]) {
        fixtures = rows
        if !rows.isEmpty && !loggedShown {
            loggedShown = true
            MatchdayLog.log("cl_night", "shown", ["count": rows.count])
        }
    }

    #if DEBUG
    private static var checked = false
    #endif
}

#if DEBUG
extension WatchFixture {
    /// `-gdChampionsNight`: a sample night for screenshots (not started with
    /// a line, live with a line, half time, full time, and one of her own
    /// club's). `-gdChampionsNightBell` puts a bell on the live one.
    static var debugNight: [WatchFixture]? {
        guard ProcessInfo.processInfo.arguments.contains("-gdChampionsNight") else { return nil }
        let now = Date.gdNow
        let own = AppState.shared.selectedTeams.first
        func f(_ id: Int, _ min: Double, _ status: String, _ el: Int?, _ h: (Int, String), _ a: (Int, String),
               _ score: (Int, Int)?, _ line: String?) -> WatchFixture {
            WatchFixture(fixtureId: id, round: "League Stage - 7", kickoff: now.addingTimeInterval(min * 60), status: status,
                         elapsed: el, homeApiId: h.0, awayApiId: a.0, homeName: h.1, awayName: a.1,
                         homeGoals: score?.0, awayGoals: score?.1, line: line)
        }
        return [
            f(9_100_001, -185, "FT", 90, (211, "Benfica"), (496, "Juventus"), (2, 1),
              "Juventus had 64% of the ball and still lost."),
            f(9_100_002, -62, "2H", 62, (157, "Bayern Munich"), (85, "Paris Saint Germain"), (2, 1),
              "PSG have had nine shots to Bayern's four."),
            f(9_100_003, -50, "HT", 45, (529, "Barcelona"), (165, "Borussia Dortmund"), (0, 0), nil),
            f(9_100_004, -40, "1H", 38, (own?.apiFootballId ?? 42, own?.displayName ?? "Arsenal"), (499, "Atalanta"), (1, 0),
              "One shot on target each, and one went in."),
            f(9_100_005, 75, "NS", nil, (505, "Inter"), (541, "Real Madrid"), nil, "5th v 12th"),
        ]
    }
}
#endif
