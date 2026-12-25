import SwiftUI

/// Module 2 — Lingo. What he just said, and what it meant.
///
/// Two screens in one view. The landing screen is the dictionary: search, then
/// the whole glossary folded into four categories for the four-second look-up
/// during a match, with Practise under it. Practise deals seven words from
/// anywhere and hands over to `LingoOverheardView`, which is the round.
///
/// Leaving a round pauses it, it does not end it (`playing`): the look-up is
/// the reason this module exists and must not cost her the seven she is halfway
/// through, and a word arriving from Say This has to land on the word, not on
/// the round card.
///
/// The old shape — a twelve-level ladder and a flip deck — went on 2026-09-22.
/// A flashcard tested recall of a definition, which is not the job: he says a
/// thing, she needs to know what it meant. `level` survives as the sort key.
/// The game's own seven words and sayings (Matchday › Before) went on
/// 2026-12-25; Before is `OpponentPrepView`.
struct LingoView: View {
    let content: LingoContent
    @Bindable var store: MyTurnStore
    /// The club she follows, for the deal seed.
    let team: Team?

    /// Which category folds are open. Not persisted: a fold is a glance.
    @State private var openCategories: Set<LingoCategory> = []
    /// The round is on screen rather than the words. Set by Practise, cleared
    /// by "Lingo" on an unfinished round and by a word arriving from Say This:
    /// the tab opens on the words. View state on purpose; the round itself is
    /// in `MyTurnStore` and waits behind "Continue".
    @State private var playing = false
    #if DEBUG
    /// `onAppear` fires again on every return to the tab; the harness must not.
    @State private var appliedArguments = false
    #endif

    // MARK: The round

    /// Every round this view deals. One with no origin is the game's seven
    /// from a build before 2026-12-25, which nothing resumes any more.
    private static let origin = "practise"

    private func wordIds(in bucket: MyTurnStore.Bucket) -> Set<String> {
        Set(content.terms.map(\.id).filter { store.bucket(deckId: LingoWeekendDeck.deckId, cardId: $0) == bucket })
    }

    private var ownsSession: Bool {
        store.drillSession?.deckId == LingoWeekendDeck.deckId && store.drillSession?.origin == Self.origin
    }

    private var roundOnScreen: Bool { ownsSession && playing }

    /// Deal seven from anywhere and open the round.
    private func deal() {
        let queue = LingoWeekendDeck.build(
            terms: content.terms, known: wordIds(in: .known), learning: wordIds(in: .learning), context: nil,
            seed: LingoWeekendDeck.seed(team: team, context: nil, now: .gdNow, nonce: store.lingoDealNonce),
            windowOpen: LingoCalendar.window(at: .gdNow).open).ids
        // A content refresh can leave nothing playable. An end card with a
        // button that does nothing is worse than going back to the words.
        guard !queue.isEmpty else {
            withAnimation(.easeInOut(duration: 0.2)) { store.endDrill() }
            return
        }
        store.startDrill(deckId: LingoWeekendDeck.deckId, queue: queue, origin: Self.origin)
        withAnimation(.easeInOut(duration: 0.2)) { playing = true }
    }

    /// "Go again" on the end card.
    private func dealAgain() {
        // Two taps before the redraw would otherwise deal twice, throwing the
        // first fresh seven away between them.
        guard store.drillSession?.finished == true else { return }
        store.lingoDealNonce += 1
        deal()
    }

    /// The reveal, whenever there is one to draw: a round on screen, on a card
    /// she has answered, whose word and options this build can still resolve.
    ///
    /// Derived rather than stored — every part of it is already true somewhere
    /// else. Going back to the words clears `playing` and the popup goes with
    /// it, leaving the round exactly where it was, and it cannot get out of
    /// step with the card underneath it, because it is read off the same
    /// session.
    private var reveal: (term: LingoTerm, correct: Bool, last: Bool)? {
        guard roundOnScreen, let session = store.drillSession, !session.finished,
              let selected = session.selected,
              let id = session.queue[safe: session.index],
              let term = content.terms.first(where: { $0.id == id }),
              let options = LingoWeekendDeck.options(for: term, salt: session.salt) else { return nil }
        return (term, selected == options.answer && session.missed == nil,
                session.index + 1 >= session.queue.count)
    }

    // MARK: Body

    var body: some View {
        ZStack {
            scroller
            if let reveal {
                LingoRevealPopup(term: reveal.term, correct: reveal.correct, last: reveal.last,
                                 store: store)
                    .transition(.opacity)
            }
        }
    }

    private var scroller: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: Layout.cardSpacing) {
                    if roundOnScreen {
                        LingoOverheardView(
                            content: content, store: store,
                            onDealAgain: dealAgain,
                            onPause: { withAnimation(.easeInOut(duration: 0.2)) { playing = false } })
                    } else {
                        // Search first: looking a word up under the table is
                        // why she opens Lingo (council MY-07-00). Practise last.
                        searchField
                            .padding(.top, 8)
                        wordList
                        practiseButton
                    }
                }
                .padding(.horizontal, Layout.screenPadding)
                .padding(.top, 12)
                .padding(.bottom, 40)
            }
            // No `.animation(_:value:)` here. Hanging it on the ScrollView
            // animated every layout change in the whole subtree, including a
            // card arriving with its own transition — and a view mid-transition
            // is hit-tested at its interpolated frame, which is a neighbouring
            // card swallowing taps. Each mutation site animates its own change
            // instead.
            // A word sent here from Say This or a seeAlso.
            .onChange(of: store.lingoExpandedId) { _, new in jump(to: new, proxy: proxy) }
            #if DEBUG
            // One hop after appear: the launch arguments deal a round and answer
            // it, and doing that inside the first body evaluation would mutate
            // state SwiftUI is in the middle of reading.
            .onAppear { Task { applyLingoArguments() } }
            #endif
        }
    }

    /// A word arriving from somewhere else — Say This's Lingo chip, or a
    /// `seeAlso` neighbour in another fold — has to be reachable: the landing
    /// screen rather than a round, out from under a search that hides it, its
    /// category open, and then actually on screen. The hop is because the row
    /// does not exist until the fold has opened.
    private func jump(to id: String?, proxy: ScrollViewProxy) {
        guard let id, let term = content.terms.first(where: { $0.id == id }) else { return }
        playing = false
        if !matches(term) { store.lingoQuery = "" }
        openCategories.insert(term.category)
        Task { @MainActor in
            withAnimation(.easeInOut(duration: 0.2)) { proxy.scrollTo(id, anchor: .top) }
        }
    }

    // MARK: Practise

    /// "Continue · 3 of 7" while a round is paused, in place of the invitation
    /// to deal a new one.
    private var continueLabel: String? {
        guard ownsSession, let s = store.drillSession, !s.finished else { return nil }
        return "Continue · \(min(s.index + 1, s.queue.count)) of \(s.queue.count)"
    }

    /// Lingo's one thing to press, the same box Quiz and Say This lead with:
    /// seven words from anywhere, for practice.
    private var practiseButton: some View {
        MyTurnPractiseButton(title: "Practise",
                             subtitle: continueLabel ?? "\(LingoWeekendDeck.roundLength) words, any game") {
            if continueLabel != nil {
                withAnimation(.easeInOut(duration: 0.2)) { playing = true }
            } else {
                deal()
            }
        }
        .padding(.top, 20)
    }

    // MARK: Search

    private var query: String { store.lingoQuery.trimmingCharacters(in: .whitespaces).lowercased() }
    private var searching: Bool { !query.isEmpty }

    private func matches(_ term: LingoTerm) -> Bool {
        guard searching else { return true }
        return term.term.lowercased().contains(query)
            || term.meaning.lowercased().contains(query)
            || (term.overheard?.lowercased().contains(query) ?? false)
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundColor(.warmWhite.opacity(0.6))
            TextField("", text: $store.lingoQuery, prompt: Text("Search a word you heard").foregroundColor(.warmWhite.opacity(0.45)))
                .font(.jakarta(16, weight: .regular))
                .foregroundColor(.warmWhite)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityLabel("Search the words")
            if !store.lingoQuery.isEmpty {
                Button {
                    store.lingoQuery = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundColor(.warmWhite.opacity(0.6))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 14)
        .frame(height: 44)
        .background(Color.warmWhite.opacity(0.08))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.hotRose.opacity(0.35), lineWidth: 1))
        .cornerRadius(12)
    }

    // MARK: The words

    /// Everything in a category, easiest first, search applied. Ties keep the
    /// order the content file is written in, which is curated.
    private func terms(in category: LingoCategory) -> [LingoTerm] {
        content.terms.enumerated()
            .filter { $0.element.category == category && matches($0.element) }
            .sorted { (content.level(of: $0.element), $0.offset) < (content.level(of: $1.element), $1.offset) }
            .map(\.element)
    }

    /// Open while she is searching (the match may be anywhere), while she has
    /// opened it, and while the word Say This jumped her to lives in it.
    private func isOpen(_ category: LingoCategory) -> Bool {
        if searching || openCategories.contains(category) { return true }
        guard let id = store.lingoExpandedId else { return false }
        return content.terms.first { $0.id == id }?.category == category
    }

    @ViewBuilder
    private var wordList: some View {
        let knownIds = wordIds(in: .known)
        // No "23 of 158" under the label, and no "12 of 46 got" on a fold
        // (Anton, 2026-10-07): both read as a course she never signed up for.
        // The buckets are still kept, because they decide which words come
        // round again; they are just not shown as a score.
        MyTurnSectionLabel(text: "All the words")
            .padding(.top, 8)
            .padding(.bottom, 2)

        let categories = LingoCategory.allCases.filter { !searching || !terms(in: $0).isEmpty }
        if categories.isEmpty {
            MyTurnEmptyText(text: "Nothing for that yet. Try a shorter word.")
        } else {
            ForEach(categories, id: \.self) { category in
                categoryFold(category, known: knownIds)
            }
        }
    }

    @ViewBuilder
    private func categoryFold(_ category: LingoCategory, known: Set<String>) -> some View {
        let open = isOpen(category)

        Button {
            withAnimation(.easeInOut(duration: 0.2)) {
                if openCategories.contains(category) {
                    openCategories.remove(category)
                } else {
                    openCategories.insert(category)
                }
            }
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        } label: {
            // No "46 words": counts read as an exam (MY-07-06..09).
            MyTurnRow(title: category.tag) {
                Image(systemName: "chevron.down")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundColor(.hotRose)
                    .rotationEffect(.degrees(open ? 180 : 0))
            }
        }
        .buttonStyle(.plain)
        // The tag, not the title: it is what the row says on screen, and a
        // VoiceOver label that names something else is a second control.
        .accessibilityLabel(category.tag)
        .accessibilityHint(open ? "Hides the words" : "Shows the words")

        if open {
            ForEach(terms(in: category)) { term in
                termRow(term, known: known.contains(term.id))
                    .padding(.leading, 10)
                    .id(term.id)
            }
        }
    }

    private func termRow(_ term: LingoTerm, known: Bool) -> some View {
        let expanded = store.lingoExpandedId == term.id
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.easeInOut(duration: 0.2)) {
                    store.lingoExpandedId = expanded ? nil : term.id
                }
            } label: {
                HStack(spacing: 10) {
                    Text(term.term)
                        .font(.jakarta(16, weight: .semiBold))
                        .foregroundColor(.textPrimaryOnCard)
                        .multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    if known {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 15))
                            .foregroundColor(.hotRose)
                    }
                    Image(systemName: "chevron.down")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundColor(.hotRose)
                        .rotationEffect(.degrees(expanded ? 180 : 0))
                }
                .padding(14)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(known ? "\(term.term). You've got this one." : term.term)
            .accessibilityHint(expanded ? "Hides what it means" : "Shows what it means")

            if expanded {
                VStack(alignment: .leading, spacing: 10) {
                    Text(term.meaning)
                        .font(.jakarta(15, weight: .regular))
                        .foregroundColor(.textPrimaryOnCard)
                        .lineSpacing(3)
                        .fixedSize(horizontal: false, vertical: true)
                    // The line someone would actually say, when there is one.
                    // `heard` is the older, drier "when you'll hear it" note;
                    // showing both says the same thing twice.
                    Text(term.overheard ?? term.heard)
                        .font(.jakarta(14, weight: .italic))
                        .foregroundColor(.textSecondaryOnCard)
                        .fixedSize(horizontal: false, vertical: true)
                    if let sayIt = term.sayIt {
                        HStack(alignment: .top, spacing: 6) {
                            Image(systemName: "quote.bubble")
                                .font(.system(size: 12))
                                .foregroundColor(.hotRose)
                                .padding(.top, 2)
                            Text(sayIt)
                                .font(.jakarta(14, weight: .semiBold))
                                .foregroundColor(.textPrimaryOnCard)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.hotRose.opacity(0.08))
                        .cornerRadius(10)
                    }
                    seeAlso(term)
                }
                .padding(.horizontal, 14)
                .padding(.bottom, 14)
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .background(Color.cardBackground)
        .cornerRadius(Layout.cardCornerRadius)
    }

    @ViewBuilder
    private func seeAlso(_ term: LingoTerm) -> some View {
        let neighbours = (term.seeAlso ?? []).compactMap { id in content.terms.first { $0.id == id } }
        if !neighbours.isEmpty {
            HStack(spacing: 6) {
                ForEach(neighbours) { other in
                    Button {
                        // The neighbour may live in another fold, or under a
                        // search that hides it, or below the fold: `jump`, on
                        // the far side of `lingoExpandedId`, deals with all of
                        // that in one place for this and for Say This's chip.
                        withAnimation(.easeInOut(duration: 0.2)) {
                            store.lingoExpandedId = other.id
                        }
                    } label: {
                        Text(other.term)
                            .font(.jakarta(12, weight: .semiBold))
                            .foregroundColor(.textSecondaryOnCard)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                            .background(Capsule().stroke(Color.textSecondaryOnCard.opacity(0.4), lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("See also \(other.term)")
                }
                Spacer(minLength: 0)
            }
        }
    }

    // MARK: Screenshot harness

    #if DEBUG
    /// Everything Lingo takes (`MyTurnView` keeps `-gdLingoQuery` and
    /// `-gdLingoExpand`, which are plain store writes; `SayThisView` the slip's
    /// `-gdLingoCalls` and `-gdLingoCallsPick`):
    ///
    ///   `-gdLingoOpenCategory rules|tactics|match_situations|culture`
    ///                         opens one fold.
    ///   `-gdLingoPractise`    presses Practise.
    ///   `-gdLingoAnswer N`    then taps option N on the card she is on.
    ///   `-gdLingoFinish N`    then plays the whole round with the first N
    ///                         right and the rest wrong, for the end card.
    ///   `-gdLingoRevealExpand`
    ///                         opens the reveal popup's `+` on arrival. Pair it
    ///                         with `-gdLingoAnswer`.
    /// simctl cannot tap, so these are the only way to a screenshot of
    /// anything past the landing screen.
    private func applyLingoArguments() {
        // `onAppear` fires on every return to the tab; dealing a round again
        // each time would throw away the one she is on.
        guard !appliedArguments else { return }
        appliedArguments = true

        // Cheap, and this is the one screen that owns the deck. The slip's
        // rules are checked here too: the backend reads the same vectors.
        lingoDeckSelfCheck(bundled: content)
        myTurnSlipSelfCheck()
        myTurnMissSelfCheck()
        let calls = LingoCalls.published(content)
        LingoCalls.selfCheck(published: calls)
        LingoCalls.templateSelfCheck(published: calls)
        LingoCalls.outcomesSelfCheck()

        let args = ProcessInfo.processInfo.arguments
        func value(_ flag: String) -> String? {
            guard let i = args.firstIndex(of: flag), i + 1 < args.count else { return nil }
            return args[i + 1]
        }
        if let category = value("-gdLingoOpenCategory").flatMap(LingoCategory.init(rawValue:)) {
            openCategories.insert(category)
        }
        guard args.contains("-gdLingoPractise") else { return }
        deal()
        if let option = value("-gdLingoAnswer").flatMap(Int.init), let answer = debugAnswerIndex() {
            if option == answer { store.answerDrill(option, correct: true) } else { store.missDrill(option) }
        }
        if let right = value("-gdLingoFinish").flatMap(Int.init) {
            for i in 0..<(store.drillSession?.queue.count ?? 0) {
                guard let answer = debugAnswerIndex() else { return }
                if i >= right { store.missDrill(1 - answer) }
                store.answerDrill(answer, correct: true)
                store.nextDrillCard()
            }
        }
    }

    /// The right option on the card she is on. The session's salt matters: the
    /// harness answers by index, and options computed without it would call a
    /// right tap wrong.
    private func debugAnswerIndex() -> Int? {
        guard let s = store.drillSession, let id = s.queue[safe: s.index] else { return nil }
        return content.terms.first { $0.id == id }.flatMap { LingoWeekendDeck.options(for: $0, salt: s.salt) }?.answer
    }
    #endif
}
