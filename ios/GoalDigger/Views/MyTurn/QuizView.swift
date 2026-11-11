import SwiftUI

/// Module 3 — Quiz. Packs of ten-question rounds with instant feedback; the
/// explanation is where the learning happens, the score is not. No streaks,
/// no daily goals, no reminders. A round in progress is paused, never lost.
struct QuizView: View {
    @Environment(AppState.self) private var appState
    let content: QuizContent
    @Bindable var store: MyTurnStore
    /// His Team's selected club (Team.rawValue, snake_case). Nil hides the
    /// "His Club" pack entirely rather than showing an empty one.
    let clubId: String?
    /// "His club, right now", built on the device from the team page
    /// (LiveClubPack). Nil until the page has loaded or when no club is picked.
    let livePack: QuizPack?
    /// "His squad" and "The league's big names", built on the device from the
    /// `players` table and the league-wide team-page slices. Either may be nil.
    let squadPack: QuizPack?
    let leaguePack: QuizPack?
    /// "Get to know Chelsea", built for the fixture the prep is about. Only
    /// the prep passes it, when it hosts this view: Pre-game is the opponent
    /// quiz's one home, and the Quiz tab never lists it (Anton, 2026-10-07).
    var opponentPack: QuizPack? = nil
    /// Set when the prep section hosts this view for its one pack: the back
    /// button says where it goes and returns there, and finishing the round
    /// returns there too, instead of to the pack list.
    var onExit: (() -> Void)? = nil

    /// A round in progress that she has stepped away from to look at the pack
    /// list. Deliberately not persisted: the round itself is (in MyTurnStore),
    /// and a relaunch should drop her back into the question, not the list.
    @State private var paused = false
    @State private var sheetPlayer: QuizPlayer?
    /// An earlier question she has stepped back to (Previous / Next).
    @State private var reviewIndex: Int?
    /// `reviewIndex`, if it still points at an answered question before the
    /// current one: a new round or a retry leaves the raw value stale.
    private var reviewing: Int? {
        guard let r = reviewIndex, let round, r < round.index, round.picks[safe: r] != nil else { return nil }
        return r
    }
    /// "More packs" opened. Session-only: the list opens on the three again.
    @State private var showMore = false

    private var livePacks: [QuizPack] { [livePack, squadPack, leaguePack, opponentPack].compactMap { $0 } }
    /// Personalised here, once, so every line on screen (question, options,
    /// answer, the line to use, the missed-ones list) has its name filled.
    private var allPacks: [QuizPack] { (content.packs + livePacks).map { $0.personalised(appState.personalise) } }

    /// The basics first: it is the only pack that assumes nothing. Then his
    /// squad, his club now, his club's history, the league, then the rest.
    private var visiblePacks: [QuizPack] { shownPacks.shown + shownPacks.more }

    private var shownPacks: (shown: [QuizPack], more: [QuizPack]) {
        Self.packs(content: content, clubId: clubId, squad: squadPack, live: livePack, league: leaguePack)
    }

    /// Three packs on the list for every tier, everything else behind "More
    /// packs" (council MY-02-00/19: eight packs read as a syllabus).
    static func packs(content: QuizContent, clubId: String?, squad: QuizPack?, live: QuizPack?,
                      league: QuizPack?) -> (shown: [QuizPack], more: [QuizPack]) {
        let general = content.packs.filter { !$0.isClubPack }
        let basics = general.first { $0.id == "the-basics" }
        let rest = general.filter { $0.id != "the-basics" }
        let history = clubId.flatMap { id in
            content.packs.first { $0.id == "club-" + id.replacingOccurrences(of: "_", with: "-") }
        }
        guard clubId != nil else { return ([basics].compactMap { $0 }, [league].compactMap { $0 } + rest) }
        return ([basics, squad, live].compactMap { $0 }, [history, league].compactMap { $0 } + rest)
    }

    #if DEBUG
    static func selfCheck() -> Bool {
        func pack(_ id: String) -> QuizPack { QuizPack(id: id, label: id, questions: []) }
        let content = QuizContent(contentVersion: "t", packs: [pack("legends"), pack("the-basics"), pack("club-man-utd")])
        let split = packs(content: content, clubId: "man_utd", squad: pack(LiveSquadPack.packId),
                          live: pack(LiveClubPack.packId), league: pack(LiveSquadPack.leaguePackId))
        let none = packs(content: content, clubId: nil, squad: nil, live: nil, league: pack(LiveSquadPack.leaguePackId))
        return split.shown.map(\.id) == ["the-basics", LiveSquadPack.packId, LiveClubPack.packId]
            && split.more.map(\.id) == ["club-man-utd", LiveSquadPack.leaguePackId, "legends"]
            && none.shown.map(\.id) == ["the-basics"] && none.more.map(\.id) == [LiveSquadPack.leaguePackId, "legends"]
    }
    #endif

    /// What the big button starts. The basics until she has a score on them,
    /// his squad after that.
    private var defaultPack: QuizPack? {
        let basics = visiblePacks.first { $0.id == "the-basics" }
        if let basics, store.progress(for: basics.id).played == 0 { return basics }
        return squadPack ?? basics ?? visiblePacks.first
    }

    /// The round this view shows. The store has one round slot, shared with
    /// the prep's opponent quiz: the Quiz tab treats an opponent round as no
    /// round at all (no Continue, no "Loading" while it waits for a pack it
    /// will never be given), and the prep's copy shows only that one.
    private var round: MyTurnStore.QuizRound? {
        guard let r = store.quizRound else { return nil }
        return (r.packId == LiveClubPack.opponentPackId) == (opponentPack != nil) ? r : nil
    }
    private var roundPack: QuizPack? { round.flatMap { r in allPacks.first { $0.id == r.packId } } }
    private var currentQuestion: MyTurnQuestion? {
        guard let round, !round.finished else { return nil }
        return question(at: round.index)
    }
    private func question(at i: Int) -> MyTurnQuestion? {
        guard let round, let pack = roundPack, let qid = round.questionIds[safe: i] else { return nil }
        let q = pack.questions.first { $0.id == qid }
        #if DEBUG
        if let q {
            assert(!([q.question, q.explanation, q.use ?? ""] + q.options).contains(where: hasNamePlaceholder),
                   "quiz \(q.id) shows a name placeholder unfilled")
        }
        #endif
        return q
    }

    var body: some View {
        ZStack {
        ScrollView {
            VStack(alignment: .leading, spacing: Layout.cardSpacing) {
                if let round, let pack = roundPack, !paused {
                    if round.finished {
                        resultView(round, pack: pack)
                    } else if currentQuestion != nil {
                        questionView(round, pack: pack)
                    } else {
                        staleRound
                    }
                } else if let round, roundPack == nil, Self.liveIds.contains(round.packId) {
                    // The pack she is mid-round on is still building; keep it,
                    // with the way out under it: a pack that never builds
                    // (offline, too few questions) must not trap her here.
                    MyTurnEmptyText(text: "Loading his club…")
                    backToPacks
                } else if round != nil, roundPack == nil {
                    staleRound
                } else {
                    practiseButton
                    packList
                }
            }
            .padding(.horizontal, Layout.screenPadding)
            .padding(.top, 12)
            .padding(.bottom, 40)
        }
        .animation(.easeInOut(duration: 0.2), value: round?.index)
        .animation(.easeInOut(duration: 0.2), value: round?.finished)
            answerPopup
        }
        .animation(.easeInOut(duration: 0.2), value: round?.selected)
        .onChange(of: round?.packId) { _, _ in reviewIndex = nil }
        .onChange(of: paused) { _, _ in reviewIndex = nil }
        .onChange(of: reviewIndex) { _, i in if onExit != nil, let i { MatchdayLog.log("opponent_quiz", "review", ["index": i]) } }
        .sheet(item: $sheetPlayer) { person in
            PlayerCardModal(
                player: PlayerCard(teamId: clubId, playerName: person.name, position: person.position,
                                   age: person.age, summary: person.summary ?? "",
                                   vibe: person.vibe, form: nil),
                number: person.number, photoURL: person.photoURL,
                stats: person.statsLine, hook: person.hook, gated: false
            )
        }
        #if DEBUG
        // `-gdQuizPause` lands on the pack list with the round still going, for
        // the screenshot simctl cannot tap its way to. `-gdQuizMorePacks`
        // opens "More packs" for the same reason.
        .onAppear {
            if ProcessInfo.processInfo.arguments.contains("-gdQuizPause") { paused = true }
            if ProcessInfo.processInfo.arguments.contains("-gdQuizMorePacks") { showMore = true }
        }
        // `-gdQuizPlayer` opens the "Who he is" sheet as soon as a question has
        // been answered, for the screenshot harness.
        .task(id: round?.selected) {
            if round?.selected != nil, ProcessInfo.processInfo.arguments.contains("-gdQuizPlayer") {
                sheetPlayer = currentQuestion?.player
            }
        }
        #endif
    }

    // MARK: The one thing to press

    /// Continue where she left off, or start on his squad. Never a score, never
    /// a streak: just the next ten questions.
    @ViewBuilder
    private var practiseButton: some View {
        if let round, let pack = roundPack, !round.finished {
            MyTurnPractiseButton(
                title: "Continue",
                subtitle: "\(packTitle(pack)) · question \(round.index + 1) of \(round.questionIds.count)",
                systemImage: "arrow.right"
            ) { paused = false }
            .padding(.top, 8)
            .padding(.bottom, 20)
        } else if let first = defaultPack {
            MyTurnPractiseButton(
                title: first.id == LiveSquadPack.packId ? "Learn his squad" : "Start a round",
                subtitle: first.id == LiveSquadPack.packId
                    ? "Ten questions on the men in his team"
                    : "Ten questions from \(packTitle(first))"
            ) {
                paused = false
                store.startRound(pack: first)
            }
            .padding(.top, 8)
            .padding(.bottom, 20)
        }
    }

    /// A round whose pack or question no longer exists — the live pack was
    /// rebuilt after the team page changed, or the content was updated.
    @ViewBuilder
    private var staleRound: some View {
        MyTurnEmptyText(text: "That pack has been refreshed since you started. Pick it again.")
        backToPacks
    }

    private var backToPacks: some View {
        Button { store.endRound() } label: {
            Text("Back to packs")
                .font(.jakarta(16, weight: .semiBold))
                .foregroundColor(.hotRose)
                .frame(maxWidth: .infinity)
                .frame(height: 48)
                .overlay(RoundedRectangle(cornerRadius: Layout.buttonCornerRadius).stroke(Color.hotRose, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    // MARK: Pack list

    static let liveIds = [LiveClubPack.packId, LiveSquadPack.packId, LiveSquadPack.leaguePackId,
                          LiveClubPack.opponentPackId]

    private func packTitle(_ pack: QuizPack) -> String {
        if Self.liveIds.contains(pack.id) { return pack.label }
        return pack.isClubPack ? "His club, the history" : pack.label
    }

    /// The pack's description, or her best score. A paused round is the big
    /// button's to mention, and a count of rounds played meant nothing to her
    /// (council MY-02-15/16).
    private func packSubtitle(_ pack: QuizPack) -> String {
        let progress = store.progress(for: pack.id)
        // Best is only kept for full ten-question rounds; a squad pack can be
        // shorter, and "Best: 0 / 10" after a perfect six was a lie.
        if progress.played > 0, progress.best > 0 { return "Best: \(progress.best) / 10" }
        switch pack.id {
        case LiveSquadPack.packId:      return "Faces and shirt numbers."
        case LiveClubPack.packId:       return "The table, the last result, the next one."
        case LiveSquadPack.leaguePackId: return "The names he'll mention who don't play for his club."
        default: break
        }
        if pack.isClubPack { return "\(pack.label) · \(pack.questions.count) questions" }
        return "\(pack.questions.count) questions"
    }

    @ViewBuilder
    private var packList: some View {
        MyTurnSectionLabel(text: "Or pick a pack")
        ForEach(shownPacks.shown) { packRow($0) }
        if !shownPacks.more.isEmpty {
            Button {
                withAnimation(.easeInOut(duration: 0.2)) { showMore.toggle() }
            } label: {
                HStack(spacing: 6) {
                    Text("More packs").font(.jakarta(15, weight: .semiBold))
                    Image(systemName: "chevron.down")
                        .font(.system(size: 12, weight: .semibold))
                        .rotationEffect(.degrees(showMore ? 180 : 0))
                    Spacer(minLength: 0)
                }
                .foregroundColor(.hotRose)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(showMore ? "Fewer packs" : "More packs")
            if showMore { ForEach(shownPacks.more) { packRow($0) } }
        }
    }

    private func packRow(_ pack: QuizPack) -> some View {
        Button {
            if round?.packId == pack.id, round?.finished == false {
                paused = false
            } else {
                paused = false
                store.startRound(pack: pack)
            }
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        } label: {
            MyTurnRow(
                title: packTitle(pack),
                subtitle: packSubtitle(pack)
            ) {
                Image(systemName: "chevron.right")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundColor(.hotRose)
            }
        }
        .buttonStyle(.plain)
    }

    // MARK: Question

    @ViewBuilder
    private func questionView(_ round: MyTurnStore.QuizRound, pack: QuizPack) -> some View {
        let v = reviewing ?? round.index
        if let q = question(at: v) {
            // Back, not stop. The round stays exactly where it is — as it does
            // when she leaves the tab or the app. Only "Next pack" on the
            // result screen ends one.
            Button { if let onExit { onExit() } else { paused = true } } label: {
                HStack(spacing: 5) {
                    Image(systemName: "chevron.left").font(.system(size: 13, weight: .semibold))
                    Text(onExit == nil ? "Packs" : "Pre-game").font(.jakarta(15, weight: .medium))
                }
                .foregroundColor(.warmWhite.opacity(0.75))
                .padding(.vertical, 4)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(onExit == nil ? "Back to the packs. Your round stays where it is."
                                : "Back to Pre-game. Your round stays where it is.")

            HStack {
                Text("Question \(v + 1) of \(round.questionIds.count)")
                    .font(.sectionHeader).tracking(1)
                    .foregroundColor(.mutedText)
                Spacer()
                // Back through the answered questions, and forward again; from
                // the last answered one, Next returns to the current question.
                if v > 0, round.picks.count >= v {
                    reviewStep("\u{2039} Previous", label: "Previous question", hint: "Shows it with your answer.") { reviewIndex = v - 1 }
                }
                if reviewing != nil {
                    reviewStep("Next \u{203A}", label: "Next question", hint: v + 1 >= round.index ? "Back to where you were." : "Shows it with your answer.") {
                        reviewIndex = v + 1 >= round.index ? nil : v + 1
                    }
                }
            }

            Text(q.question)
                .font(.jakarta(20, weight: .bold))
                .foregroundColor(.warmWhite)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.bottom, 4)

            if let asset = PlayerPortrait.assetName(q.image) {
                // A bundled black-and-white portrait: shown whole, not cropped
                // to a circle — the shirt is half of who he is.
                Image(asset)
                    .resizable()
                    .scaledToFit().stickerFade()
                    .frame(height: PlayerPortrait.height(asset, wanted: 230))
                    .frame(height: 230, alignment: .bottom)
                    .frame(maxWidth: .infinity)
                    .padding(.bottom, 8)
                    .accessibilityLabel(q.question == "Who is this?" ? "Photo to identify" : "Photo of him")
            } else if let image = q.image.flatMap(URL.init(string:)) {
                AsyncImage(url: image) { phase in
                    if let img = phase.image {
                        img.resizable().scaledToFill()
                    } else {
                        Image(systemName: "person.fill")
                            .font(.system(size: 44))
                            .foregroundColor(.warmWhite.opacity(0.4))
                    }
                }
                .frame(width: 140, height: 140)
                .background(Color.warmWhite.opacity(0.08))
                .clipShape(Circle())
                .overlay(Circle().stroke(Color.hotRose.opacity(0.5), lineWidth: 2))
                .frame(maxWidth: .infinity)
                .padding(.bottom, 8)
                .accessibilityLabel("Photo to identify")
            }

            ForEach(Array(q.options.enumerated()), id: \.offset) { idx, option in
                MyTurnOptionButton(text: option, index: idx, answer: q.answer,
                                   selected: reviewing == nil ? round.selected : round.picks[safe: v]) { picked in
                    guard reviewing == nil, store.tapGate.allow() else { return }
                    store.answer(picked, correct: picked == q.answer, questionId: q.id)
                }
            }

            // Looking back: her pick and the right answer are on the options
            // above, and the answer box sits under them, so the question stays
            // in view. The popup is only for the question she is on.
            if reviewing != nil, let pick = round.picks[safe: v] {
                let correct = pick == q.answer
                MyTurnAnswerBox(verdict: QuizAnswerContent.verdict(q, correct: correct), correct: correct) {
                    QuizAnswerContent(q: q, correct: correct, sheetPlayer: $sheetPlayer)
                }
                .padding(.top, 6)
            }
        }
    }

    private func reviewStep(_ title: String, label: String, hint: String, to: @escaping () -> Void) -> some View {
        Button { withAnimation(.easeInOut(duration: 0.2)) { to() } } label: {
            Text(title)
                .font(.jakarta(14, weight: .semiBold))
                .foregroundColor(.hotRose)
                .padding(.vertical, 4)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityHint(hint)
    }

    // MARK: The answer, as a popup

    /// The answer comes up over the question, the way Lingo's does, rather
    /// than being appended under the options (Anton, 2026-10-02). Only for the
    /// question she is on; an earlier one shows its box under the options.
    @ViewBuilder
    private var answerPopup: some View {
        if let round, !round.finished, !paused, reviewing == nil, let q = currentQuestion, let selected = round.selected {
            let correct = selected == q.answer
            MyTurnPopup(
                verdict: QuizAnswerContent.verdict(q, correct: correct),
                verdictTint: .warmWhite,
                correct: correct,
                exitLabel: round.index + 1 >= round.questionIds.count ? "See the score" : "Next",
                exit: { if store.tapGate.allow() { store.nextQuestion() } }
            ) {
                QuizAnswerContent(q: q, correct: correct, sheetPlayer: $sheetPlayer)
            }
            .transition(.opacity)
        }
    }

    /// "Daniel Farke. He'll be in the other dugout…" → "He'll be in the other
    /// dugout…" once the heading has already named him. Only a leading
    /// sentence that is exactly the answer goes; anything else is kept whole.
    static func droppingEcho(of answer: String, from explanation: String) -> String {
        let bare = answer.trimmingCharacters(in: CharacterSet(charactersIn: "."))
        guard explanation.hasPrefix(bare + ". ") else { return explanation }
        return String(explanation.dropFirst(bare.count + 2))
    }

    // MARK: Result

    @ViewBuilder
    private func resultView(_ round: MyTurnStore.QuizRound, pack: QuizPack) -> some View {
        // The score with a friend's voice attached, in place of the bare
        // number that used to sit here. Picked once, when the round ends, so
        // it does not reshuffle underneath her on the next redraw.
        HypeCard(scoreLine: "\(round.score) out of \(round.questionIds.count).", hype: round.hypeLine)
            .task(id: round.finished) {
                // Read the round back out of the store rather than trusting the
                // one this body was built from: the debug harness finishes a
                // round after the body has been evaluated, and a stale snapshot
                // there would band the wrong score.
                guard let r = store.quizRound, r.finished, r.hypeLine == nil else { return }
                let band = HypeCategory.band(score: r.score, of: r.questionIds.count)
                store.quizRound?.hypeLine = Hype.line(band, store: store)
            }

        if !round.missedIds.isEmpty {
            MyTurnSectionLabel(text: "The ones you missed")
                .padding(.top, 8)
            ForEach(round.missedIds, id: \.self) { id in
                if let q = pack.questions.first(where: { $0.id == id }) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(q.question)
                            .font(.jakarta(14, weight: .semiBold))
                            .foregroundColor(.textPrimaryOnCard)
                            .fixedSize(horizontal: false, vertical: true)
                        Text(q.options[safe: q.answer] ?? "")
                            .font(.jakarta(14, weight: .regular))
                            .foregroundColor(.hotRose)
                        if let use = q.use {
                            Text(use)
                                .font(.jakarta(13, weight: .semiBold))
                                .foregroundColor(.textPrimaryOnCard)
                                .fixedSize(horizontal: false, vertical: true)
                                .padding(.top, 2)
                        }
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.cardBackground)
                    .cornerRadius(Layout.cardCornerRadius)
                }
            }

            Button {
                store.startRetryRound(pack: pack, missedIds: round.missedIds)
            } label: {
                Text("Retry the \(Self.words(round.missedIds.count)) you missed")
                    .font(.jakarta(16, weight: .semiBold))
                    .foregroundColor(.warmWhite)
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
                    .background(Color.hotRose)
                    .cornerRadius(Layout.buttonCornerRadius)
            }
            .buttonStyle(.plain)
            .padding(.top, 8)
        }

        Button {
            store.endRound()
            onExit?()
        } label: {
            Text(onExit == nil ? "Next pack" : "Done")
                .font(.jakarta(16, weight: .semiBold))
                .foregroundColor(.hotRose)
                .frame(maxWidth: .infinity)
                .frame(height: 48)
                .overlay(RoundedRectangle(cornerRadius: Layout.buttonCornerRadius).stroke(Color.hotRose, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private static func words(_ n: Int) -> String {
        let w = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]
        return (1...10).contains(n) ? w[n] : "\(n)"
    }
}

/// A remote publish we did not write is the one place an index can be wrong.
extension Array {
    subscript(safe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}
