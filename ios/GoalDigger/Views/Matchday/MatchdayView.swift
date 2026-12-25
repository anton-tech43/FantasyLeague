import SwiftUI

/// The Matchday tab (2026-10-07): "After {opponent}", the game just played,
/// and "Before {next}", which is Pre-game: "Get to know {next}".
///
/// While his game is on the live card comes first, then "Ongoing", which is Get to
/// know the side he is playing, and "Before {next}" (Anton, 2026-12-25). After
/// waits for the whistle.
///
/// It opens on After for a day after the whistle, unless the next game is
/// inside that day too; otherwise on Before. Both sections stay mounted
/// (opacity-switched, as My Turn does) so a round in progress survives a look
/// at the other one.
///
/// After is laid out to Anton's design (mockup "After the whistle", v21): one
/// rounded pink result card, then square rose-outlined boxes. Every line in
/// it comes ready-made on the `last_match` card; this view only lays it out.
struct MatchdayView: View {
    @Environment(AppState.self) private var appState
    @State private var store = MyTurnStore.shared
    @State private var live = LiveClubPackService.shared
    @State private var liveBriefs = LiveBriefPoller.shared
    /// What she picked. Nil means the default for this moment, so a new game
    /// opens on its own default rather than on whatever she last tapped.
    @State private var picked: MatchdaySection?
    /// "link" when a push or "Pre-game ›" asked for a section, else "tab".
    /// Which link it was is read off push_opened in SQL (same second).
    @State private var entry = "tab"
    @State private var lastLogged: (MatchdaySection, Date)?

    var body: some View {
        ZStack {
            Color.appBackground.ignoresSafeArea()

            VStack(spacing: 0) {
                // While his game is on, the score comes first (council
                // MD-01-08). The written commentary stays on the feed.
                if let brief = liveBrief {
                    LiveMatchCard(brief: brief, showsProse: false, isPaused: liveBriefs.isPaused)
                        .padding(.horizontal, MatchdayCard.edge).padding(.top, 8)
                }
                ChampionsNightSection()  // Champions League nights only; nothing otherwise
                if playing != nil ? upNext != nil : lastMatch != nil {
                    segments
                        .padding(.horizontal, Layout.screenPadding)
                        .padding(.top, 8)
                        .padding(.bottom, 8)
                }
                if section == .before, let kickoffLine {
                    HStack(spacing: 8) {
                        Text(kickoffLine)
                            .font(.jakarta(13, weight: .semiBold))
                            .foregroundColor(.softBlush)
                        Spacer(minLength: 0)
                        // The club page's verdict, when it is this game (Anton, 2026-11-10).
                        if let favorite = beforeFavorite { FavoriteChip(label: favorite.label) }
                    }
                        .padding(.horizontal, MatchdayCard.edge + 2)
                        .padding(.top, lastMatch == nil ? 8 : 0)
                        .padding(.bottom, 8)
                }

                ZStack {
                    if let card = lastMatch, let team = appState.contextTeam {
                        AfterView(card: card, team: team, next: live.page?.cards.nextFixture)
                            .opacity(section == .after ? 1 : 0)
                            .allowsHitTesting(section == .after)
                            .accessibilityHidden(section != .after)
                    }
                    OpponentPrepView(store: store, team: appState.contextTeam, page: beforePage, context: nextContext)
                        .id(nextContext.fixtureKey)
                        .opacity(section != .after ? 1 : 0)
                        .allowsHitTesting(section != .after)
                        .accessibilityHidden(section == .after)
                    HypeStreakOverlay(store: store)
                    MatchdayActivityObserver()
                }
                .id(store.resetTick)
            }
        }
        .navigationTitle("Matchday")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color.appBackground, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        // A new game starts from its own default.
        .onChange(of: lastMatch?.fixtureId) { _, _ in picked = nil }
        .onChange(of: playing?.matchId) { _, _ in picked = nil }
        .onAppear { logSection() }
        .onChange(of: section) { _, _ in logSection() }
        .onChange(of: appState.requestedMatchdaySection, initial: true) { _, wanted in
            guard let wanted else { return }
            entry = "link"
            picked = playing == nil ? wanted : nil  // a link during the game is about the game
            appState.requestedMatchdaySection = nil
        }
        #if DEBUG
        .onAppear {
            let args = ProcessInfo.processInfo.arguments
            if let i = args.firstIndex(of: "-gdMatchdaySection"), i + 1 < args.count {
                picked = args[i + 1] == "after" ? .after : .before
            }
        }
        #endif
    }

    // MARK: State

    /// pregame_opened / matchday_after_opened. A link both changes the section
    /// and makes the tab appear, so the second of those is skipped.
    private func logSection() {
        if let (s, at) = lastLogged, s == section, Date().timeIntervalSince(at) < 2 { return }
        lastLogged = (section, Date())
        defer { entry = "tab" }
        switch section {
        case .before, .now:
            var props: [String: Any] = ["entry": entry, "phase": section == .now ? "live" : "before"]
            if let id = nextContext.fixtureId { props["fixture_id"] = id }
            Analytics.shared.log(.pregameOpened, props)
        case .after:
            guard let card = lastMatch else { return }
            var props: [String: Any] = ["entry": entry, "fixture_id": card.fixtureId]
            if let ft = card.finishedDate { props["hours_since_ft"] = Int(Date().timeIntervalSince(ft) / 3600) }
            Analytics.shared.log(.matchdayAfterOpened, props)
        }
    }

    private var lastMatch: LastMatchCard? {
        #if DEBUG
        if let sample = LastMatchCard.debugSample { return sample }
        #endif
        guard let card = live.page?.cards.lastMatch, !card.isExpired else { return nil }
        return card
    }

    /// The club page Before reads, or the harness's.
    private var beforePage: TeamPageContent? { .debugBefore ?? live.page }

    /// The game the prep is about. Never through `section`: that reads this.
    private var nextContext: MatchContext {
        if playing != nil { return (picked == .before ? upNext : nil) ?? nowContext ?? .unknown }
        return MatchContext(page: beforePage, team: appState.contextTeam, now: .gdNow, preferBefore: true)
    }

    /// The match being played; nil once its result is in.
    private var playing: LiveMatchBrief? {
        liveBrief.flatMap { $0.matchId == lastMatch.map { String($0.fixtureId) } ? nil : $0 }
    }
    private var nowContext: MatchContext? {
        playing.flatMap { .playing($0, page: beforePage, team: appState.contextTeam, now: .gdNow) }
    }
    private var upNext: MatchContext? {
        playing.flatMap { .upNext(after: $0, page: beforePage, team: appState.contextTeam, now: .gdNow) }
    }

    /// The club's live brief, when the poll is on this club.
    private var liveBrief: LiveMatchBrief? {
        guard let team = appState.contextTeam, liveBriefs.entityId == team.rawValue else { return nil }
        return liveBriefs.brief
    }

    /// "Kick-off Saturday 15:00" on Before, in her own time zone; the date
    /// instead of the day when it is more than a week off.
    private var kickoffLine: String? {
        guard let kickoff = nextKickoff, kickoff > .gdNow else { return nil }
        let f = DateFormatter()
        f.setLocalizedDateFormatFromTemplate(kickoff.timeIntervalSince(.gdNow) < 6 * 86_400 ? "EEEEjmm" : "EEEdMMMjmm")
        return "Kick-off \(f.string(from: kickoff))"
    }

    private var beforeFavorite: FavoriteVerdict? {
        guard case .before(let opponent, _) = nextContext.phase, let f = beforePage?.cards.nextFixture,
              MatchContext.sameClub(f.opponent, opponent) else { return nil }
        return f.favorite
    }

    private var nextKickoff: Date? {
        // A page still on the game whose result is in has no next kick-off.
        guard case .before(_, let kickoff) = nextContext.phase else { return nil }
        return lastMatch.map { $0.fixtureId == nextContext.fixtureId } == true ? nil : kickoff
    }

    private var opening: MatchdaySection {
        MatchdaySection.opening(lastFinished: lastMatch?.finishedDate, nextKickoff: nextKickoff, now: .gdNow)
    }

    private var section: MatchdaySection {
        if playing != nil { return picked == .before && upNext != nil ? .before : .now }
        return lastMatch == nil ? .before : (picked ?? opening)
    }

    // MARK: Segments

    private var afterLabel: String { "After \(Self.short(lastMatch?.opponent ?? ""))" }

    private var beforeLabel: String {
        if case .before(let opponent, _) = (upNext ?? nextContext).phase { return "Before \(Self.short(opponent))" }
        return "Pre-game"
    }

    /// "Manchester United" → "Man Utd" when it is one of ours; anyone else as
    /// the feed names them.
    static func short(_ name: String) -> String {
        Team.allCases.first { MatchContext.sameClub($0.displayName, name) }?.shortName ?? name
    }

    /// Same language as My Turn's control: the selected half is a rose pill.
    private var segments: some View {
        HStack(spacing: 4) {
            if playing != nil {
                segment(.now, "Ongoing", dot: false)
            } else {
                segment(.after, afterLabel, dot: opening == .after && section != .after)
            }
            segment(.before, beforeLabel, dot: false)
        }
    }

    private func segment(_ s: MatchdaySection, _ label: String, dot: Bool) -> some View {
        Button {
            withAnimation(.spring(duration: 0.25)) { picked = s }
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        } label: {
            Text(label)
                .font(.jakarta(15, weight: .medium))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .frame(maxWidth: .infinity)
                .frame(height: 40)
                .background(section == s ? Color.hotRose : Color.clear)
                .foregroundColor(section == s ? .warmWhite : .warmWhite.opacity(0.6))
                .cornerRadius(12)
                .overlay(alignment: .topTrailing) {
                    if dot {
                        Circle().fill(Color.gold).frame(width: 7, height: 7).padding(.top, 8).padding(.trailing, 14)
                    }
                }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(dot ? "\(label), new" : label)
        .accessibilityAddTraits(section == s ? .isSelected : [])
    }
}

extension MatchdaySection {
    /// After for a day from the whistle, unless the next game is inside that
    /// day as well, when getting ready for it matters more.
    static func opening(lastFinished: Date?, nextKickoff: Date?, now: Date) -> MatchdaySection {
        let day: TimeInterval = 24 * 3600
        guard let finished = lastFinished, now.timeIntervalSince(finished) < day else { return .before }
        if let kickoff = nextKickoff, kickoff.timeIntervalSince(now) < day { return .before }
        return .after
    }

    #if DEBUG
    static func selfCheck() -> Bool {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let h: TimeInterval = 3600
        return opening(lastFinished: now - 2 * h, nextKickoff: now + 72 * h, now: now) == .after
            && opening(lastFinished: now - 30 * h, nextKickoff: now + 72 * h, now: now) == .before
            && opening(lastFinished: now - 2 * h, nextKickoff: now + 20 * h, now: now) == .before
            && opening(lastFinished: now - 2 * h, nextKickoff: nil, now: now) == .after
            && opening(lastFinished: nil, nextKickoff: nil, now: now) == .before
            && goalRowsCheck()
    }

    /// The After goal list: scores in the title's order, pen marks.
    private static func goalRowsCheck() -> Bool {
        typealias G = LastMatchCard.Goal
        let theirs = G(ours: false, team: "Leeds", player: "Own goal", apiPlayerId: nil, number: nil,
                       minute: "38'", score: "2–0 Leeds", line: "Gabriel put it in his own net.")
        let pen = G(player: "B. Saka", apiPlayerId: nil, number: 7, minute: "56'", score: "1–2 Arsenal",
                    line: "Scored from the penalty spot.")
        return GoalList.runningScore(theirs, awayFirst: false) == "0–2"
            && GoalList.runningScore(theirs, awayFirst: true) == "2–0"
            && GoalList.runningScore(pen, awayFirst: true) == "2–1"
            && GoalList.name(pen) == "Saka (pen)"
            && GoalList.name(theirs) == "Own goal"
    }
    #endif
}

// MARK: - After

private struct AfterView: View {
    let card: LastMatchCard
    let team: Team
    let next: NextFixtureCard?
    @State private var article: ContentItem?

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                // Hugs its content now: score, verdict and every goal on the
                // first screen with the line to say (Anton, 2026-11-08: the
                // 82% card left the first screen too thin).
                ResultCard(card: card, team: team)

                OutlinedBox(label: "Say this now:", compact: true) {
                    Quote(text: card.talkingPoint, size: 13.5)
                }

                OutlinedBox(label: "Goal scorers:") {
                    if card.goals.isEmpty {
                        Text("No goals. Nothing for either side to celebrate.")
                            .font(.jakarta(13.5, weight: .medium))
                            .foregroundColor(.softBlush)
                            .fixedSize(horizontal: false, vertical: true)
                    } else {
                        ScorerPager(goals: card.goals, team: team, opponent: card.opponent)
                    }
                }

                if !card.numbers.isEmpty {
                    OutlinedBox(label: "Three numbers that matter:") {
                        NumbersGrid(numbers: card.numbers)
                    }
                }

                VStack(spacing: 0) {
                    if let article {
                        NavigationLink(value: ContentDetailDestination(
                            contentId: article.id, scrollToTalkingPoints: false, preloadedItem: article)) {
                            row { Text("The full story").font(.jakarta(14, weight: .bold)); Spacer()
                                  Text("›").font(.jakarta(14, weight: .bold)).foregroundColor(.hotRose) }
                        }
                        .buttonStyle(.plain)
                    }
                    if let nextLine {
                        row { Text(nextLine).font(.jakarta(14, weight: .bold)); Spacer() }
                    }
                }
            }
            .padding(.horizontal, MatchdayCard.edge)
            .padding(.top, 2)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .task(id: card.fixtureId) {
            article = try? await APIClient.shared.fetchMatchArticle(fixtureId: card.fixtureId, teamId: team.rawValue)
        }
    }

    private func row<C: View>(@ViewBuilder _ c: () -> C) -> some View {
        HStack { c() }
            .foregroundColor(.warmWhite)
            .padding(.vertical, 14)
            .padding(.horizontal, 4)
            .overlay(alignment: .top) { Rectangle().fill(Color(hex: "#3D2B3E")).frame(height: 1) }
            .contentShape(Rectangle())
    }

    /// "Next: Lille (home), Tuesday", or the date when it is more than a week off.
    private var nextLine: String? {
        guard let next, let date = ISO8601DateFormatter.lenient(next.date), date > .gdNow else { return nil }
        let f = DateFormatter()
        f.dateFormat = date.timeIntervalSince(.gdNow) < 6 * 86_400 ? "EEEE" : "d MMM"
        return "Next: \(MatchdayView.short(next.opponent)) (\(next.venue.lowercased())), \(f.string(from: date))"
    }
}

/// The rounded pink card: the score in League Spartan Black, the verdict in
/// Plus Jakarta Sans Medium on two rows. Pink for a win or a loss, blush (with mauve type) after
/// a draw.
private struct ResultCard: View {
    let card: LastMatchCard
    let team: Team

    private var fill: Color {
        switch card.state {
        case .win: return .hotRose
        // Pink for a loss too (Anton, 2026-10-07): the brand has no red, and
        // the score and the verdict already say they lost.
        case .loss: return .hotRose
        case .draw: return .softBlush
        }
    }
    private var ink: Color { card.state == .draw ? .deepMauve : .white }

    private var scoreLine: String {
        let us = team.shortName, them = MatchdayView.short(card.opponent)
        return card.venue == "away"
            ? "\(them) \(card.oppScore)-\(card.teamScore) \(us)"
            : "\(us) \(card.teamScore)-\(card.oppScore) \(them)"
    }

    @State private var width: CGFloat = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            MatchdayCard.Words(title: scoreLine, text: card.verdict, width: width - 36, arrow: false)
            if !card.goals.isEmpty {
                Rectangle().fill(ink.opacity(0.35)).frame(height: 1).accessibilityHidden(true)
                GoalList(goals: card.goals, awayFirst: card.venue == "away", ink: ink, team: team, opponent: card.opponent)
            }
        }
        .foregroundColor(ink)
        .padding(.horizontal, 18)
        .padding(.vertical, 26)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(fill)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .accessibilityElement(children: .combine)
    }
}

/// Every goal under the verdict, in the order they went in: minute, scorer,
/// and the score it made, read the way the title reads (home side first).
/// The scoring side's crest on every row (Anton, 2026-11-10), all names the
/// same weight. The pager further down keeps the stickers and the line about
/// each goal.
private struct GoalList: View {
    let goals: [LastMatchCard.Goal]
    let awayFirst: Bool
    let ink: Color
    let team: Team
    let opponent: String
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 6) {
            ForEach(Array(goals.enumerated()), id: \.offset) { _, g in
                let score = Self.runningScore(g, awayFirst: awayFirst)
                let side = ScoringSide(g, team: team, opponent: opponent)
                GridRow {
                    Text(g.minute)
                        .font(.jakarta(13, weight: .semiBold))
                        .monospacedDigit()
                    SideMark(side: side, size: 18).alignmentGuide(.firstTextBaseline) { $0.height - 4 } // centred on the name's x-height
                    Text(Self.name(g))
                        .font(.jakarta(14, weight: .regular))
                        .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text(score ?? "")
                        .font(.jakarta(13, weight: .semiBold))
                        .monospacedDigit()
                        .gridColumnAlignment(.trailing)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(Self.name(g)), \(side.name), \(Self.minutes(g.minute))\(score.map { ", \($0)" } ?? "")")
            }
        }
        .foregroundColor(ink)
    }

    /// "1'" → "1 minute", "90+2'" → "90+2 minutes".
    static func minutes(_ minute: String) -> String {
        let m = minute.replacingOccurrences(of: "'", with: "")
        return m == "1" ? "1 minute" : "\(m) minutes"
    }

    /// "Saka (pen)", "Own goal". The card has no penalty flag, only the line
    /// last-match.ts writes for one ("... from the penalty spot").
    static func name(_ g: LastMatchCard.Goal) -> String {
        // ponytail: string match on generated copy. Upgrade: a `penalty` bool
        // on LastMatchGoal in _shared/last-match.ts, read here.
        let name = ScorerPager.shortName(g.player)
        return g.line.localizedCaseInsensitiveContains("penalty spot") ? "\(name) (pen)" : name
    }

    /// The goal's own score ("2–1 Leeds": the scoring side first) turned into
    /// the title's order. Read per goal rather than counted, so a goal the
    /// decoder dropped cannot shift every score after it.
    static func runningScore(_ g: LastMatchCard.Goal, awayFirst: Bool) -> String? {
        let nums = g.score.split(whereSeparator: { !$0.isNumber }).prefix(2).compactMap { Int($0) }
        guard nums.count == 2 else { return nil }
        let (us, them) = g.ours ? (nums[0], nums[1]) : (nums[1], nums[0])
        return awayFirst ? "\(them)–\(us)" : "\(us)–\(them)"
    }
}

/// Matchday's one card shape (Anton's design, 2026-10-07): rounded, a share of
/// the screen so the next card shows below it, a title in League Spartan Black and
/// one or two Jakarta lines under it. The result card on After, and "Get to
/// know" on Before, with a thin arrow when it is something to press.
struct MatchdayCard: View {
    /// Before's cards: 90% of the screen (Anton, 2026-10-08). After's result
    /// card hugs its content instead (ResultCard).
    static let beforeHeight: CGFloat = 0.9
    /// Matchday's edge: the cards on both halves are the same width.
    static let edge: CGFloat = 16

    let title: String
    let text: String
    let fill: Color
    let ink: Color
    var arrow = false

    /// The title in League Spartan Black and the Jakarta verdict under it.
    struct Words: View {
        let title: String
        let text: String
        /// The verdict's measure, for sizing it onto two rows.
        let width: CGFloat
        let arrow: Bool
        @Environment(\.dynamicTypeSize) private var typeSize

        var body: some View {
            VStack(alignment: .leading, spacing: 10) {
                Text(title)
                    .font(.spartanBlack(30))
                    .tracking(-0.045 * 30)
                    // A second row at the accessibility sizes: on one, the
                    // score read "Arsenal 2-1…" and hid who it was against
                    // (bug hunt 2026-11-03 U-C9).
                    .lineLimit(arrow || typeSize.isAccessibilitySize ? 2 : 1)
                    .minimumScaleFactor(0.7)
                    .fixedSize(horizontal: false, vertical: true)
                if !text.isEmpty {
                    Text(MatchdayCard.verdict(text, size: width > 0 ? MatchdayCard.verdictSize(text, width: width) : 18))
                        .lineSpacing(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    var body: some View {
        GeometryReader { geo in
            Words(title: title, text: text, width: geo.size.width - 36, arrow: arrow)
            .foregroundColor(ink)
            .padding(.horizontal, 18)
            .frame(width: geo.size.width, height: geo.size.height, alignment: .leading)
            .overlay(alignment: .bottomTrailing) {
                if arrow {
                    Image(systemName: "arrow.right")
                        .font(.system(size: 28, weight: .light))
                        .foregroundColor(ink)
                        .padding(22)
                        .accessibilityHidden(true)
                }
            }
        }
        .background(fill)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .accessibilityElement(children: .combine)
    }

    /// 18pt, stepped down half a point at a time until the verdict sits on
    /// two rows (Anton, 2026-10-07), the way the feed sizes its headline.
    static func verdictSize(_ text: String, width: CGFloat) -> CGFloat {
        for size in stride(from: 18.0, through: 12.0, by: -0.5) {
            guard let font = UIFont(name: "PlusJakartaSans-Medium", size: size) else { return 16 }
            let h = (text as NSString).boundingRect(with: CGSize(width: width, height: .greatestFiniteMagnitude),
                                                     options: [.usesLineFragmentOrigin], attributes: [.font: font], context: nil).height
            if h <= font.lineHeight * 2 + 1 { return size }
        }
        return 12
    }

    /// "88th" with its suffix raised, as in the design.
    static func verdict(_ text: String, size: CGFloat) -> AttributedString {
        var out = AttributedString(text)
        out.font = .jakarta(size, weight: .medium)
        if let r = text.range(of: #"\d+(st|nd|rd|th)\b"#, options: .regularExpression),
           let found = out.range(of: String(text[r])) {
            let suffix = out.index(found.upperBound, offsetByCharacters: -2)..<found.upperBound
            out[suffix].font = .jakarta(size * 0.6, weight: .medium)
            out[suffix].baselineOffset = size * 0.35
        }
        return out
    }
}

/// A square box with a 4pt rose outline and a bold-italic label. Tall and
/// centred, so each box is one thing on the screen; "Say this now" is the
/// compact one.
struct OutlinedBox<Content: View>: View {
    let label: String
    var compact = false
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.jakarta(15, weight: .bold))
                .foregroundColor(.softBlush)
                .padding(.bottom, 2)
                .accessibilityAddTraits(.isHeader)
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, compact ? 22 : 30)
        .padding(.horizontal, compact ? 18 : 20)
        .frame(minHeight: compact ? nil : 230)
        .overlay(Rectangle().strokeBorder(Color.hotRose, lineWidth: 4))
    }
}

struct Quote: View {
    let text: String
    let size: CGFloat
    var body: some View {
        Text("\u{201C}\(text.hasSuffix(".") ? String(text.dropLast()) : text)\u{201D}")
            .font(.jakarta(size, weight: .medium))
            .foregroundColor(.softBlush)
            .lineSpacing(size * 0.35)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// Who scored a goal: his club, or the opponent (a crest when it is one of the
/// twenty, a text tag when it is anyone else).
private struct ScoringSide {
    let team: Team?
    /// Short club name: VoiceOver's "Aston Villa", and the tag's first word.
    let name: String

    init(_ g: LastMatchCard.Goal, team mine: Team, opponent: String) {
        if g.ours { team = mine; name = mine.shortName; return }
        team = Team.allCases.first { MatchContext.sameClub($0.displayName, opponent) }
        name = MatchdayView.short(opponent)
    }
}

/// The scoring side's crest, or its first word in small type, never a gap.
private struct SideMark: View {
    let side: ScoringSide
    let size: CGFloat

    var body: some View {
        if let team = side.team {
            TeamCrestView(team: team, size: size)
        } else {
            Text(side.name.split(separator: " ").first.map(String.init) ?? side.name)
                .font(.jakarta(11, weight: .semiBold))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .frame(maxWidth: 48, minHeight: size)
        }
    }
}

/// Every goal, both sides, one at a time: the sticker when we have one, "7.
/// Bukayo Saka", the score it made and one line. A goal with no sticker (the
/// other side's, or anyone not yet imported) keeps the name and the line.
/// The rose chevron (or a swipe) goes to the next.
private struct ScorerPager: View {
    let goals: [LastMatchCard.Goal]
    let team: Team
    let opponent: String
    @State private var index = 0

    /// The club whose portraits to look in: his, or the opponent's when it is
    /// one of the twenty. Nil for anyone else, and the name stands alone.
    private func club(_ g: LastMatchCard.Goal) -> String? {
        ScoringSide(g, team: team, opponent: opponent).team?.rawValue
    }

    var body: some View {
        let i = min(index, goals.count - 1)
        let goal = goals[i]
        let asset = goal.player == "Own goal" ? nil : PlayerPortrait.asset(club: club(goal), name: goal.player)
        VStack(spacing: 2) {
            if let asset {
                GeometryReader { geo in
                    ZStack {
                        Image(asset)
                            .resizable()
                            .scaledToFit().stickerFade()
                            .frame(width: geo.size.width * 0.96)
                            .accessibilityHidden(true)
                        chevrons(i)
                    }
                    .frame(width: geo.size.width, height: geo.size.height)
                }
                .aspectRatio(1.05, contentMode: .fit)
                .padding(.top, 8)
            } else {
                // No sticker: the name carries the slide, with the chevrons
                // either side of it.
                ZStack { chevrons(i) }
                    .frame(height: 44)
                    .padding(.top, 8)
            }

            Text(nameLine(goal))
                .font(.spartanBlack(30))
                .tracking(-0.045 * 30)
                .foregroundColor(.white)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .minimumScaleFactor(0.7)
                .padding(.top, 6)

            VStack(alignment: .leading, spacing: 2) {
                let side = ScoringSide(goal, team: team, opponent: opponent)
                HStack(spacing: 6) {
                    SideMark(side: side, size: 16)
                    Text("\(goal.score), \(goal.minute)")
                        .font(.jakarta(13, weight: .bold))
                        .foregroundColor(.softBlush)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(side.name), \(GoalList.minutes(goal.minute)), \(goal.score)")
                Quote(text: goal.line, size: 12)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 8)

            if goals.count > 1 {
                HStack(spacing: 5) {
                    ForEach(goals.indices, id: \.self) { k in
                        Circle().fill(k == i ? Color.hotRose : Color.softBlush.opacity(0.3)).frame(width: 6, height: 6)
                    }
                }
                .padding(.top, 8)
                .accessibilityHidden(true)
            }
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .simultaneousGesture(DragGesture(minimumDistance: 20).onEnded { v in
            if v.translation.width < -40, i < goals.count - 1 { withAnimation { index = i + 1 }; MatchdayLog.log("scorers", "next", ["index": i + 1]) }
            if v.translation.width > 40, i > 0 { withAnimation { index = i - 1 }; MatchdayLog.log("scorers", "previous", ["index": i - 1]) }
        })
        .accessibilityElement(children: .contain)
        .accessibilityAdjustableAction { dir in
            if dir == .increment, i < goals.count - 1 { index = i + 1 }
            if dir == .decrement, i > 0 { index = i - 1 }
        }
        .onChange(of: goals) { _, _ in index = 0 }
    }

    @ViewBuilder
    private func chevrons(_ i: Int) -> some View {
        if i < goals.count - 1 { chevron(right: true) { index = i + 1 } }
        if i > 0 { chevron(right: false) { index = i - 1 } }
    }

    private func chevron(right: Bool, action: @escaping () -> Void) -> some View {
        Button(action: { withAnimation(.easeInOut(duration: 0.2)) { action() }; MatchdayLog.log("scorers", right ? "next" : "previous", ["index": index]) }) {
            Image(systemName: right ? "chevron.right" : "chevron.left")
                .font(.system(size: 24, weight: .bold))
                .foregroundColor(.hotRose)
                .frame(width: 28, height: 40)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: right ? .trailing : .leading)
        .offset(x: right ? 12 : -12)
        .accessibilityLabel(right ? "Next scorer" : "Previous scorer")
    }

    /// "7. Bukayo Saka". The feed abbreviates some first names ("B. Saka"),
    /// and "7. B. Saka" reads like a list, so an initial is dropped.
    private func nameLine(_ g: LastMatchCard.Goal) -> String {
        let name = Self.shortName(g.player)
        return g.number.map { "\($0). \(name)" } ?? name
    }

    static func shortName(_ player: String) -> String {
        player.replacingOccurrences(of: #"^\p{Lu}\.\s+"#, with: "", options: .regularExpression)
    }
}

/// One column for the numbers, so every number and every caption starts on
/// the same line (the mockup's numbers drifted, 2026-10-07).
private struct NumbersGrid: View {
    let numbers: [LastMatchCard.Number]
    var body: some View {
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 16, verticalSpacing: 18) {
            ForEach(numbers, id: \.self) { n in
                GridRow {
                    Text(n.value)
                        .font(.custom("LeagueSpartan-Black", size: 24))
                        .monospacedDigit()
                        .foregroundColor(.warmWhite)
                    Text(n.caption)
                        .font(.jakarta(13))
                        .foregroundColor(.softBlush)
                        .lineSpacing(4)
                        .fixedSize(horizontal: false, vertical: true)
                        // Centre the first line on the number rather than
                        // sitting it on the number's baseline, where a small
                        // line beside a 24pt figure read as dropped (Anton,
                        // 2026-10-07): the figure's cap height is ~17pt, the
                        // caption's x-height ~7pt: their middles meet with the
                        // caption's baseline 5pt above the figure's.
                        .alignmentGuide(.firstTextBaseline) { d in d[.firstTextBaseline] + 5 }
                }
            }
        }
        .padding(.top, 8)
    }
}
