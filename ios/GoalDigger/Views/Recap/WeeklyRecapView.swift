import SwiftUI

/// The weekly recap page the Monday brief opens (docs/PLAN_2026-12-16.md C,
/// docs/RECAP_DESIGN.md): the week in three lines, the surprises, his club's
/// week (the brief it was opened from), the table movers, then every Premier
/// League match of the week as a row that opens. Facts come from the server;
/// any prose line that is missing is simply not shown.
struct WeeklyRecapView: View {
    let recap: WeeklyRecap
    let brief: ContentItem
    /// "push" or "feed", for `recap_opened`.
    let source: String
    @State private var openMatches: Set<Int> = []
    @State private var logged = false

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    header
                    if !recap.threeLines.isEmpty { threeLines.id("lines") }
                    if !recap.facts.surprises.isEmpty { surprises(proxy).id("surprises") }
                    clubWeek.id("club")
                    if let table = recap.facts.table, !(table.climbers.isEmpty && table.fallers.isEmpty) {
                        movers(table).id("table")
                    }
                    matches.id("matches")
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 40)
            }
            #if DEBUG
            .onAppear { debugLanding(proxy) }
            #endif
        }
        .background(Color.appBackground.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color.appBackground, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .onAppear {
            // Once per open: coming back from "Read the brief" is not a second open.
            guard !logged else { return }
            logged = true
            Analytics.shared.log(.recapOpened, ["source": source, "club": brief.teamId])
        }
    }

    // MARK: - Sections

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("The week")
                .font(.spartanBlack(40))
                .foregroundColor(.warmWhite)
                .accessibilityAddTraits(.isHeader)
            Text("Premier League, week of \(Self.weekLabel(recap.weekOf))")
                .font(.jakarta(13, weight: .semiBold))
                .foregroundColor(.mutedText)
        }
    }

    private var threeLines: some View {
        section("The week in three lines") {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(recap.threeLines.enumerated()), id: \.offset) { _, line in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Circle().fill(Color.hotRose).frame(width: 6, height: 6).accessibilityHidden(true)
                        Text(line)
                            .font(.jakarta(16, weight: .bold))
                            .foregroundColor(.warmWhite)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .recapCard()
        }
    }

    private func surprises(_ proxy: ScrollViewProxy) -> some View {
        section("Out of the ordinary") {
            VStack(spacing: 8) {
                ForEach(recap.facts.surprises) { s in
                    Button {
                        withAnimation(.spring(duration: 0.3)) { _ = openMatches.insert(s.fixtureId) }
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
                            withAnimation { proxy.scrollTo("match-\(s.fixtureId)", anchor: .top) }
                        }
                    } label: {
                        surpriseRow(s)
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityHint(openMatches.contains(s.fixtureId) ? "The match is open below" : "Opens the match below")
                }
            }
        }
    }

    private func surpriseRow(_ s: WeeklyRecap.Surprise) -> some View {
        HStack(alignment: .top, spacing: 12) {
            if let m = recap.match(s.fixtureId) {
                HStack(spacing: -6) {
                    TeamCrestView(url: m.home.team?.crestURL, size: 28)
                    TeamCrestView(url: m.away.team?.crestURL, size: 28)
                }
                .padding(.top, 2)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(s.fact)
                    .font(.jakarta(16, weight: .bold))
                    .foregroundColor(.warmWhite)
                Text(recap.surpriseLine(s.fixtureId) ?? s.why)
                    .font(.jakarta(14))
                    .foregroundColor(.warmWhite.opacity(0.85))
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            Image(systemName: "chevron.down")
                .font(.system(size: 13, weight: .bold))
                .foregroundColor(.hotRose)
                .padding(.top, 4)
                .accessibilityHidden(true)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .recapCard()
        .contentShape(Rectangle())
    }

    private var clubName: String { Team(rawValue: brief.teamId)?.shortName ?? "His club" }

    private var clubWeek: some View {
        section("\(clubName)'s week") {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .top, spacing: 12) {
                    if let team = Team(rawValue: brief.teamId) { TeamCrestView(team: team, size: 32) }
                    Text(brief.headline)
                        .font(.jakarta(17, weight: .bold))
                        .foregroundColor(.warmWhite)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Text(brief.body)
                    .font(.jakarta(15))
                    .foregroundColor(.warmWhite.opacity(0.9))
                    .fixedSize(horizontal: false, vertical: true)
                if let say = brief.regularTalkingPoints.first {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Say this:").font(.jakarta(13, weight: .bold))
                        Text(say)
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
                // Everything the article view had (all three lines to say, the
                // info cards) is one tap away: nothing she had before is lost.
                NavigationLink {
                    ContentDetailView(contentId: brief.id, preloadedItem: brief)
                } label: {
                    HStack(spacing: 6) {
                        Text("Read the brief").font(.jakarta(15, weight: .bold))
                        Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold)).accessibilityHidden(true)
                    }
                    .foregroundColor(.hotRose)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the whole Monday brief")
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .recapCard()
        }
    }

    private func movers(_ table: WeeklyRecap.Table) -> some View {
        section("Table movers") {
            VStack(alignment: .leading, spacing: 0) {
                if !table.climbers.isEmpty { moverGroup("Climbed", table.climbers) }
                if !table.climbers.isEmpty && !table.fallers.isEmpty { Divider().overlay(Color.feedDivider).padding(.vertical, 6) }
                if !table.fallers.isEmpty { moverGroup("Fell", table.fallers) }
                let top = table.rows.filter { $0.rank <= 4 }, bottom = table.rows.filter { $0.rank >= 18 }
                if !top.isEmpty { Divider().overlay(Color.feedDivider).padding(.vertical, 6); moverGroup("Top four", top) }
                if !bottom.isEmpty { Divider().overlay(Color.feedDivider).padding(.vertical, 6); moverGroup("Bottom three", bottom) }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .recapCard()
        }
    }

    private func moverGroup(_ title: String, _ rows: [WeeklyRecap.TableRow]) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.jakarta(12, weight: .bold))
                .foregroundColor(.hotRose)
                .accessibilityAddTraits(.isHeader)
                .padding(.bottom, 2)
            ForEach(rows) { r in TableMoverRow(row: r) }
        }
    }

    private var matches: some View {
        section("Every match") {
            VStack(spacing: 8) {
                ForEach(recap.facts.matches) { m in
                    RecapMatchRow(match: m, line: recap.matchLine(m.fixtureId), isOpen: binding(m.fixtureId))
                        .id("match-\(m.fixtureId)")
                }
            }
        }
    }

    // MARK: - Pieces

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title.uppercased())
                .font(.sectionHeader)
                .tracking(1)
                .foregroundColor(.mutedText)
                .accessibilityAddTraits(.isHeader)
            content()
        }
    }

    private func binding(_ id: Int) -> Binding<Bool> {
        Binding(
            get: { openMatches.contains(id) },
            set: { open in withAnimation(.spring(duration: 0.3)) { if open { openMatches.insert(id) } else { openMatches.remove(id) } } }
        )
    }

    /// "2026-12-14" → "14 Dec".
    static func weekLabel(_ iso: String) -> String {
        let p = iso.split(separator: "-").compactMap { Int($0) }
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        guard p.count == 3, (1...12).contains(p[1]) else { return iso }
        return "\(p[2]) \(months[p[1] - 1])"
    }

    #if DEBUG
    /// Screenshot harness: `-gdRecapOpen <fixture_id,...>` opens match rows,
    /// `-gdRecapScrollTo lines|surprises|club|table|matches|match-<id>` scrolls.
    private func debugLanding(_ proxy: ScrollViewProxy) {
        let args = ProcessInfo.processInfo.arguments
        func value(_ flag: String) -> String? {
            args.firstIndex(of: flag).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
        }
        for id in (value("-gdRecapOpen") ?? "").split(separator: ",") { if let n = Int(id) { openMatches.insert(n) } }
        if let target = value("-gdRecapScrollTo") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { proxy.scrollTo(target, anchor: .top) }
        }
    }
    #endif
}

/// One club in the movers card: place, crest, name, the places it moved, points.
private struct TableMoverRow: View {
    let row: WeeklyRecap.TableRow

    var body: some View {
        HStack(spacing: 10) {
            Text("\(row.rank)")
                .font(.jakarta(15, weight: .bold))
                .foregroundColor(.warmWhite)
                .frame(minWidth: 24, alignment: .leading)
            TeamCrestView(url: Team(rawValue: row.id)?.crestURL, size: 22)
            Text(row.name)
                .font(.jakarta(15, weight: .semiBold))
                .foregroundColor(.warmWhite)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 6)
            if row.moved != 0 {
                Label("\(abs(row.moved))", systemImage: row.moved > 0 ? "arrow.up" : "arrow.down")
                    .font(.jakarta(13, weight: .bold))
                    .foregroundColor(row.moved > 0 ? .hotRose : .mutedText)
                    .labelStyle(.titleAndIcon)
            }
            Text("\(row.points) pts")
                .font(.jakarta(13))
                .foregroundColor(.warmWhite.opacity(0.7))
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
    }

    private var accessibilityText: String {
        let move = row.moved > 0 ? ", up \(row.moved) from \(row.rankBefore)"
            : row.moved < 0 ? ", down \(-row.moved) from \(row.rankBefore)" : ", no change"
        return "\(row.rank), \(row.name)\(move), \(row.points) points"
    }
}

extension View {
    /// The dark card of the club page: mauve, rounded, a soft rose frame.
    func recapCard() -> some View {
        background(Color.deepMauve)
            .cornerRadius(16)
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.hotRose.opacity(0.5), lineWidth: 2).padding(1))
    }
}
