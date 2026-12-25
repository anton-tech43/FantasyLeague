import SwiftUI

/// Matchday › Before: "Get to know {opponent}", and nothing else (Anton,
/// 2026-12-25: the seven words and the sayings went). The lesson first, then a
/// quiz on what it showed; once played, the card goes small.
///
/// The quiz exists only against one of the twenty clubs we hold a page for.
/// Against anyone else (Napoli, a League Two side in the cup) the box carries
/// the club page's own pre-match talk instead, with nothing to press.
struct OpponentPrepView: View {
    @Bindable var store: MyTurnStore
    /// The club she follows.
    let team: Team?
    /// Its cached team page, already refreshed by the tab view's task.
    let page: TeamPageContent?
    /// The game Before is about.
    let context: MatchContext
    @State private var live = LiveClubPackService.shared

    /// The opponent quiz, hosted here over the card while a round of it is
    /// going and she has not stepped back.
    @State private var showingQuiz = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var showingLesson = false
    /// The build that has had its chance. Until then a missing quiz may still
    /// be on its way, and the pre-match talk must not flash up in its place.
    @State private var settled: BuildKey?
    #if DEBUG
    /// `onAppear` fires again on every return to the tab; the check must not.
    @State private var checked = false
    #endif

    var body: some View {
        if showingLesson, let pack = live.opponentPack, let opp = opponentTeam {
            let lesson = OpponentLesson.build(
                pack: pack, ours: team, opponent: opp, fixture: opponentFixture, meeting: lastMeeting,
                hisPage: page, theirPage: TeamPageCache.load(teamId: opp.rawValue)?.content, watch: opponentWatch)
            OpponentLessonView(
                lesson: lesson,
                onStart: {
                    // Dealt fresh unless she is part-way through one, and
                    // only from what the lesson showed (a pack too thin for
                    // that falls back to all of it).
                    let r = store.quizRound
                    if r?.packId != pack.id || r?.finished == true || (r?.index == 0 && r?.selected == nil) {
                        let shown = pack.questions.filter { lesson.taught.contains($0.id) }
                        let dealt = shown.count >= 3
                            ? QuizPack(id: pack.id, label: pack.label, questions: shown) : pack
                        store.startRound(pack: dealt, fixtureKey: context.fixtureKey)
                    }
                    withAnimation(.easeInOut(duration: 0.2)) {
                        showingLesson = false
                        showingQuiz = true
                    }
                },
                onExit: { withAnimation(.easeInOut(duration: 0.2)) { showingLesson = false } })
        } else if showingQuiz, let pack = live.opponentPack, store.quizRound?.packId == pack.id {
            QuizView(content: QuizContent(contentVersion: "", packs: []), store: store, clubId: nil,
                     livePack: nil, squadPack: nil, leaguePack: nil, opponentPack: pack,
                     onExit: { withAnimation(.easeInOut(duration: 0.2)) { showingQuiz = false } })
        } else {
            scroller
        }
    }

    private var scroller: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Layout.cardSpacing) {
                content
            }
            // The same edge as After, so the cards on both halves are one width.
            .padding(.horizontal, MatchdayCard.edge)
            .padding(.top, 12)
            .padding(.bottom, 40)
        }
        .task(id: buildKey) { await build() }
        #if DEBUG
        .onAppear {
            guard !checked else { return }
            checked = true
            if let fixture = LingoFixtures.page("matchup", now: Date()) {
                assert(LiveClubPack.opponentSelfCheck(page: fixture),
                       "the opponent quiz spoke as though she follows the other side, or dealt a wrong-shaped question")
            }
        }
        .task(id: live.opponentPack?.id) { applyQuizArguments() }
        // Again whenever a pack lands, after the screen has had a moment: the
        // last write is the full one.
        .task(id: "\(live.opponentPack?.questions.count ?? -1)|\(live.pack?.questions.count ?? -1)|\(live.leaguePack?.questions.count ?? -1)") {
            try? await Task.sleep(for: .seconds(2))
            auditDump(team: team, context: context, opponent: opponentTeam, lastMeeting: lastMeeting)
        }
        #endif
    }

    @ViewBuilder
    private var content: some View {
        if let opponent {
            if let pack = live.opponentPack, let club = opponentTeam?.shortName {
                opponentCard(pack, club: club)
            } else if opponentTeam == nil || settled == buildKey {
                talk(MatchdayView.short(opponent))
            } else {
                // The only thing on the screen: say it is coming.
                ProgressView().tint(.hotRose).frame(maxWidth: .infinity).padding(.top, 60)
            }
        } else if page != nil {
            MyTurnEmptyText(text: LiveBriefPoller.shared.brief == nil ? "No game coming up just yet." : "The match is on.")
        } else if settled == buildKey {
            MyTurnEmptyText(text: "Couldn't load the next game. Check your connection and try again.")
        }
    }

    // MARK: Who they are playing

    /// From the context, never `next_fixture` (see `PlayerSlots.opponent`).
    private var opponent: String? { PlayerSlots.opponent(of: context) }

    /// The club this fixture is against, when it is one we have a page for.
    private var opponentTeam: Team? {
        opponent.flatMap { name in Team.allCases.first { MatchContext.sameClub($0.displayName, name) } }
    }

    /// "Their ones to watch" off his page's Coming-up card, when it is about
    /// this opponent.
    private var opponentWatch: [TopPlayer] { PlayerSlots.opponentCurated(page: page, context: context) }

    /// His page's Coming-up card when it is this fixture, else the calendar's
    /// row for it: during a match Coming-up is the match, not the one after.
    private var opponentFixture: NextFixtureCard? { opponent.flatMap { context.fixtureCard(page?.cards, opponent: $0) } }

    /// The last time the two met, off his page's matchup card for this fixture.
    private var lastMeeting: MatchContext.LastMeeting? {
        opponent.flatMap { MatchContext.lastMeeting(page?.cards.matchup, opponent: $0, fixtureId: context.fixtureId) }
    }

    // MARK: Building the quiz

    /// Everything the opponent quiz is built from.
    private struct BuildKey: Hashable {
        let team: Team?; let meeting: MatchContext.LastMeeting?; let ready: Bool; let watch: [String]
        let competition: Int; let hasPage: Bool
    }

    private var buildKey: BuildKey {
        BuildKey(team: opponentTeam, meeting: lastMeeting, ready: live.hasSources, watch: opponentWatch.map(\.name),
                 competition: opponentFixture?.leagueId ?? 39, hasPage: page != nil)
    }

    private func build() async {
        let key = buildKey
        await live.refreshOpponent(opponentTeam, mine: team, lastMeeting: lastMeeting, watch: opponentWatch,
                                   competition: key.competition)
        // The page or the league sources are still being fetched. Either one
        // landing changes the key and cancels this wait, so running it out
        // means she is offline or the fetch failed.
        if !key.hasPage || (key.team != nil && !key.ready) { try? await Task.sleep(for: .seconds(8)) }
        if !Task.isCancelled { settled = key }
    }

    // MARK: The card

    /// "Get to know Chelsea": blush with the rose arrow (Anton, 2026-10-01).
    /// Opens the lesson in place; a round already going is picked up rather
    /// than dealt again.
    @ViewBuilder
    private func opponentCard(_ pack: QuizPack, club: String) -> some View {
        if let done = store.opponentQuizDone, done.fixtureKey == context.fixtureKey,
           !(store.quizRound?.packId == pack.id && store.quizRound?.finished == false) {
            // Done for this game: small, in its own blush (Anton, 2026-10-02).
            // Pressing it goes again.
            MyTurnPractiseButton(title: "You know \(club)",
                                 subtitle: "\(done.score) of \(done.total) right. Go again?",
                                 systemImage: "checkmark",
                                 fill: .cardBackground, ink: .textPrimaryOnCard,
                                 badge: .hotRose, badgeInk: .warmWhite) {
                store.startRound(pack: pack, fixtureKey: context.fixtureKey)
                withAnimation(.easeInOut(duration: 0.2)) { showingQuiz = true }
            }
            .padding(.vertical, 8)
        } else {
            Button {
                // Teach, then test: the lesson first, its last card starts the
                // quiz (Anton, 2026-10-28). A round already going skips ahead.
                withAnimation(.easeInOut(duration: 0.2)) {
                    if let r = store.quizRound, r.packId == pack.id, !r.finished,
                       r.index > 0 || r.selected != nil {
                        showingQuiz = true
                    } else {
                        showingLesson = true
                    }
                }
            } label: {
                MatchdayCard(title: "Get to know \(club)",
                             text: "Who they are and who to watch, then a quick quiz on it, so their names mean something on the day.",
                             fill: .cardBackground, ink: .textPrimaryOnCard, arrow: true)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .containerRelativeFrame(typeSize.isAccessibilitySize ? [] : .vertical) { h, _ in h * MatchdayCard.beforeHeight }
            .accessibilityLabel("Get to know \(club). Who they are, then a quiz on it.")
        }
    }

    /// No quiz for this opponent: the club page's pre-match talk, when it is
    /// about this game.
    @ViewBuilder
    private func talk(_ club: String) -> some View {
        if let preview = opponentFixture?.preview?.trimmingCharacters(in: .whitespacesAndNewlines), !preview.isEmpty {
            OutlinedBox(label: "Get to know \(club)", compact: true) {
                Text(AppState.shared.personalise(preview))
                    .font(.jakarta(14, weight: .medium))
                    .foregroundColor(.softBlush)
                    .lineSpacing(5)
                    .fixedSize(horizontal: false, vertical: true)
            }
        } else {
            MyTurnEmptyText(text: "Nothing on \(club) yet. Check back closer to the game.")
        }
    }

    #if DEBUG
    /// `-gdPrepOpponentQuiz` opens the opponent quiz and `-gdPrepOpponentDone`
    /// plays it through, once its pack is built: simctl cannot tap.
    private func applyQuizArguments() {
        guard let pack = live.opponentPack else { return }
        if OpponentPrepDebug.startQuiz(pack, store: store, fixtureKey: context.fixtureKey) { showingQuiz = true }
    }
    #endif
}
