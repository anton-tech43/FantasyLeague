import SwiftUI

/// Module 1 — Say This. A bank of lines sorted by what is happening.
///
/// Practise is the top of the screen: ten situations come up one at a time and
/// Reveal shows the lines, so the words are not brand new when the match is on.
/// Under it the bank stays, switched in place (no push, no back button in the
/// nav bar): level 1 lists situations in three groups with "Your lines" pinned
/// on top (a slip an earlier build saved for the game first, then what she
/// saved here); level 2 shows the lines for one situation. Built for
/// the four-second, one-hand look during a match, so the line is the biggest
/// thing in the row.
struct SayThisView: View {
    let content: SayThisContent
    /// For the "Lingo" chip on a line that leans on a real saying.
    let lingo: LingoContent
    @Bindable var store: MyTurnStore
    /// The game ahead, so "Your lines" can lead with a slip saved for it.
    let context: MatchContext

    /// The practise session. `@State`, not `MyTurnStore`: the module views stay
    /// mounted while the app runs, so it survives a segment switch, and a
    /// half-finished round is not worth restoring after a relaunch.
    ///
    /// Stopping keeps the session and drops back to the bank, so "Continue · 4
    /// of 10" is waiting on the button; only finishing (or "Back to all
    /// situations") clears it.
    @State private var practise: SayThisPractiseSession?
    @State private var showingPractise = false
    /// Light (tier 1) opens on the moments alone, the other two groups folded
    /// (council MY-11-00: 25 situations is too long a first look). Other
    /// tiers see every group, as section labels. Session-only.
    @State private var openGroups: Set<SituationGroup> = [.moments]
    @Environment(AppState.self) private var appState

    private var lingoById: [String: LingoTerm] {
        // Not uniqueKeysWithValues: a repeated id in downloaded content would
        // trap on every render. First one wins.
        Dictionary(lingo.terms.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }

    private var selected: Situation? {
        guard let id = store.sayThisSituationId else { return nil }
        return content.situations.first { $0.id == id }
    }

    /// Lines she saved here, newest first, for "Your lines". One the content
    /// has since dropped is shown from the copy kept when she saved it.
    private var starred: [(situationLabel: String, line: SayLine)] {
        store.savedLines(in: content)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Layout.cardSpacing) {
                if showingPractise, let session = Binding($practise) {
                    SayThisPractiseView(
                        situations: content.situations,
                        lingoById: lingoById,
                        store: store,
                        session: session,
                        onStop: { showingPractise = false },
                        onFinishedExit: { practise = nil; showingPractise = false },
                        onRestart: { practise = SayThisPractiseSession(situations: content.situations) }
                    )
                } else if let situation = selected {
                    linesLevel(situation)
                } else {
                    situationsLevel
                }
            }
            .padding(.horizontal, Layout.screenPadding)
            .padding(.top, 12)
            .padding(.bottom, 40)
        }
        // Picking a situation while practise is drawn ahead of it: without
        // this she lands back on whatever card she paused on, not on the
        // lines she asked for.
        .onChange(of: store.sayThisSituationId) { _, new in
            if new != nil { showingPractise = false }
        }
        .animation(.easeInOut(duration: 0.2), value: store.sayThisSituationId)
        .animation(.easeInOut(duration: 0.2), value: practise?.index)
        .animation(.easeInOut(duration: 0.2), value: practise?.revealed)
        // Copy a line's text the moment she saves it.
        .onChange(of: store.starredLineIds) { _, _ in store.rememberSavedLines(from: content) }
        // Undo stays for a few seconds, then the removal is final.
        .task(id: store.lastUnstarred) {
            guard store.lastUnstarred != nil else { return }
            try? await Task.sleep(for: .seconds(5))
            if !Task.isCancelled { store.lastUnstarred = nil }
        }
        .onDisappear { store.lastUnstarred = nil }
        .task { await store.uploadMatchCalls(from: LingoCalls.published(lingo)) }
        #if DEBUG
        .onAppear(perform: applyPractiseArguments)
        #endif
    }

    #if DEBUG
    /// Screenshot harness. `-gdSayPractise` opens a session (`-gdSaySeed N` to
    /// fix the draw), `-gdSayReveal` reveals the first situation's lines,
    /// `-gdSayDone` jumps to the end of the ten, `-gdSayPaused` leaves the
    /// session open but drops back to the bank ("Continue · N of 10").
    /// `-gdSaySave <line id>` saves one line, for a shot of "Your lines".
    private func applyPractiseArguments() {
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "-gdSaySave"), i + 1 < args.count, !store.isStarred(args[i + 1]) {
            store.toggleStar(args[i + 1])
        }
        store.debugPickCalls(from: LingoCalls.published(lingo), context: context)
        guard args.contains("-gdSayPractise") else { return }
        let seed = args.firstIndex(of: "-gdSaySeed").flatMap { $0 + 1 < args.count ? UInt64(args[$0 + 1]) : nil } ?? 7
        var session = SayThisPractiseSession(situations: content.situations, seed: seed)
        session.revealed = args.contains("-gdSayReveal")
        if args.contains("-gdSayDone") { session.index = session.ids.count - 1; session.finished = true }
        if let i = args.firstIndex(of: "-gdSayPaused"), i + 1 < args.count, let at = Int(args[i + 1]) {
            session.index = min(max(0, at - 1), session.ids.count - 1)
        }
        practise = session
        showingPractise = !args.contains("-gdSayPaused")
    }
    #endif

    // MARK: Level 1

    @ViewBuilder
    private var situationsLevel: some View {
        // The one thing to press. Everything else on this screen is a bank to
        // look something up in; this is the way in for someone who does not yet
        // know what she is looking for.
        MyTurnPractiseButton(
            title: "Practise",
            subtitle: practise.map { "Continue · \($0.positionLabel)" } ?? "10 situations, then the lines for each"
        ) {
            if practise == nil { practise = SayThisPractiseSession(situations: content.situations) }
            showingPractise = true
        }
        .padding(.top, 8)
        .padding(.bottom, 20)

        // Your lines, one tap from the top of the tab. The game's slip first,
        // when an earlier build saved one, then the ones saved here.
        MyTurnSectionLabel(text: "Your lines")
        LingoCallsView(calls: LingoCalls.published(lingo), store: store, context: context)
        if let removed = store.lastUnstarred {
            HStack {
                Text("Removed from your lines")
                    .font(.jakarta(14, weight: .regular))
                    .foregroundColor(.warmWhite.opacity(0.7))
                Spacer(minLength: 8)
                Button("Undo") {
                    store.undoUnstar()
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                }
                .font(.jakarta(14, weight: .bold))
                .foregroundColor(.hotRose)
                .frame(minWidth: 44, minHeight: 44)
                .accessibilityLabel("Undo, put the line back")
            }
            .padding(.horizontal, 4)
            .id(removed.id)
            .transition(.opacity)
        }
        if starred.isEmpty {
            Text("Save a line with its star and it'll wait for you here.")
                .font(.jakarta(14, weight: .regular))
                .foregroundColor(.warmWhite.opacity(0.6))
                .padding(.horizontal, 4)
                .padding(.bottom, 8)
        } else {
            ForEach(starred, id: \.line.id) { row in
                lineRow(row.line, situationLabel: row.situationLabel)
            }
        }

        // Then the bank itself, in the order she meets a match: the moments,
        // then how it is going, then what he asks her.
        ForEach(SituationGroup.allCases, id: \.self) { group in
            let sits = content.situations.filter { $0.group == group }
            let folds = appState.selectedTier == 1
            if !sits.isEmpty {
                if folds {
                    groupFold(group)
                } else {
                    MyTurnSectionLabel(text: group.title)
                        .padding(.top, 20)
                }
                if !folds || openGroups.contains(group) { ForEach(sits) { s in
                    Button {
                        store.sayThisSituationId = s.id
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    } label: {
                        MyTurnRow(title: s.label, subtitle: "\(s.lines.count) lines") {
                            Image(systemName: "chevron.right")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundColor(.hotRose)
                        }
                    }
                    .buttonStyle(.plain)
                } }
            }
        }
    }

    /// A group's label as a fold, for Light.
    private func groupFold(_ group: SituationGroup) -> some View {
        let open = openGroups.contains(group)
        return Button {
            withAnimation(.easeInOut(duration: 0.2)) {
                if open { openGroups.remove(group) } else { openGroups.insert(group) }
            }
        } label: {
            HStack(spacing: 6) {
                MyTurnSectionLabel(text: group.title)
                Image(systemName: "chevron.down")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(.mutedText)
                    .rotationEffect(.degrees(open ? 180 : 0))
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.top, 8)
        .accessibilityLabel(group.title)
        .accessibilityHint(open ? "Hides these situations" : "Shows these situations")
    }

    // MARK: Level 2

    @ViewBuilder
    private func linesLevel(_ situation: Situation) -> some View {
        Button {
            store.sayThisSituationId = nil
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 12, weight: .semibold))
                Text("All situations")
                    .font(.jakarta(14, weight: .semiBold))
            }
            .foregroundColor(.hotRose)
        }
        .buttonStyle(.plain)
        .padding(.bottom, 4)

        Text(situation.label)
            .font(.jakarta(22, weight: .bold))
            .foregroundColor(.warmWhite)
            .padding(.bottom, 4)

        if !store.hasSeenRiskExplainer {
            riskExplainer
        }

        ForEach(situation.lines) { line in
            lineRow(line, situationLabel: nil)
        }
    }

    private var riskExplainer: some View {
        HStack(alignment: .top, spacing: 10) {
            Text("Safe lines end the conversation. Bold lines make you sound like you know things, and he might ask a follow-up.")
                .font(.jakarta(13, weight: .regular))
                .foregroundColor(.warmWhite.opacity(0.8))
            Spacer(minLength: 0)
            Button {
                withAnimation { store.hasSeenRiskExplainer = true }
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundColor(.warmWhite.opacity(0.6))
                    // 44 pt, Apple's minimum tap target (MY-12-04).
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.top, -8)
            .padding(.trailing, -8)
            .accessibilityLabel("Dismiss")
        }
        .padding(12)
        .background(Color.hotRose.opacity(0.12))
        .cornerRadius(12)
    }

    private func lineRow(_ line: SayLine, situationLabel: String?) -> some View {
        SayThisLineRow(line: line, situationLabel: situationLabel,
                       lingoTerm: line.lingo.flatMap { lingoById[$0] }, store: store)
    }
}

/// One line, as it looks in the bank and in practise. The line itself is set
/// larger than everything else in the row: it is what gets read on a glance.
struct SayThisLineRow: View {
    let line: SayLine
    let situationLabel: String?
    let lingoTerm: LingoTerm?
    @Bindable var store: MyTurnStore

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            RoundedRectangle(cornerRadius: 2)
                .fill(line.risk == .bold ? Color.gold : Color.hotRose)
                .frame(width: 3)

            VStack(alignment: .leading, spacing: 6) {
                if let situationLabel {
                    Text(situationLabel.uppercased())
                        .font(.feedBadge)
                        .tracking(1)
                        .foregroundColor(.textSecondaryOnCard)
                }
                Text(line.text)
                    .font(.jakarta(19, weight: .bold))
                    .foregroundColor(.textPrimaryOnCard)
                    .fixedSize(horizontal: false, vertical: true)
                Text(line.usage)
                    .font(.jakarta(13, weight: .regular))
                    .foregroundColor(.textSecondaryOnCard)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    Text(line.risk.label.uppercased())
                        .font(.jakarta(10, weight: .bold))
                        .tracking(1)
                        .foregroundColor(line.risk == .bold ? Color(hex: "#9A7B1A") : .hotRose)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Capsule().fill((line.risk == .bold ? Color.gold : Color.hotRose).opacity(0.12)))
                    if let term = lingoTerm {
                        // One tap to the phrase's Lingo entry: the saying is
                        // taught, not just quoted.
                        Button {
                            store.lingoQuery = ""
                            store.lingoExpandedId = term.id
                            withAnimation(.spring(duration: 0.25)) { store.lastModule = .lingo }
                        } label: {
                            HStack(spacing: 3) {
                                Image(systemName: "book")
                                    .font(.system(size: 9, weight: .semibold))
                                Text(term.term)
                                    .font(.jakarta(10, weight: .bold))
                            }
                            .foregroundColor(.textSecondaryOnCard)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Capsule().stroke(Color.textSecondaryOnCard.opacity(0.4), lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("What \(term.term) means")
                    }
                }
            }

            Spacer(minLength: 0)

            Button {
                if !store.isStarred(line.id) { Analytics.shared.log(.lineSaved, ["source": "say_this"]) }
                store.toggleStar(line.id)
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            } label: {
                Image(systemName: store.isStarred(line.id) ? "star.fill" : "star")
                    .font(.system(size: 18, weight: .medium))
                    .foregroundColor(store.isStarred(line.id) ? .gold : .textSecondaryOnCard)
                    .frame(width: 40, height: 40)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(store.isStarred(line.id) ? "Remove from your lines" : "Save to your lines")
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.cardBackground)
        .cornerRadius(Layout.cardCornerRadius)
    }
}
