import SwiftUI

/// What the Feed tab opens for a `ContentDetailDestination`: the weekly recap
/// page for a Monday brief that has a recap row, the article view for
/// everything else (docs/RECAP_DESIGN.md). Any other card from the feed goes
/// straight to the article, with no extra request. A push has no card in hand,
/// so the card is fetched here and handed on, never fetched twice. No recap
/// row, or any error: the article, exactly as before.
struct RecapGate: View {
    let dest: ContentDetailDestination
    @State private var phase: Phase

    private enum Phase {
        case loading
        case recap(WeeklyRecap, ContentItem)
        case article(ContentItem?)
    }

    init(dest: ContentDetailDestination) {
        self.dest = dest
        let notBrief = dest.preloadedItem.map { $0.type != .sundayBrief } ?? false
        _phase = State(initialValue: notBrief ? .article(dest.preloadedItem) : .loading)
    }

    var body: some View {
        switch phase {
        case .loading:
            ProgressView()
                .tint(.hotRose)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.appBackground.ignoresSafeArea())
                .accessibilityLabel("Loading")
                .task { await resolve() }
        case .recap(let recap, let brief):
            WeeklyRecapView(recap: recap, brief: brief, source: dest.preloadedItem == nil ? "push" : "feed")
        case .article(let item):
            ContentDetailView(
                contentId: dest.contentId,
                scrollToTalkingPoints: dest.scrollToTalkingPoints,
                isEveryoneContext: dest.isEveryoneContext,
                preloadedItem: item
            )
        }
    }

    private func resolve() async {
        #if DEBUG
        if let sample = WeeklyRecap.debugLaunch() { phase = .recap(sample.recap, sample.brief); return }
        #endif
        var item = dest.preloadedItem
        if item == nil { item = try? await APIClient.shared.fetchItem(id: dest.contentId) }
        guard let brief = item, brief.type == .sundayBrief,
              let recap = await recapWithin(seconds: 3, weekOf: WeeklyRecap.weekKey(for: brief.publishedAt)),
              !recap.facts.matches.isEmpty
        else { phase = .article(item); return }
        phase = .recap(recap, brief)
    }

    /// The recap, or nil after `seconds`: the article opened at once before
    /// this page existed, so a slow network must not hold it behind a spinner
    /// for the request's 15-second timeout.
    private func recapWithin(seconds: Double, weekOf: String) async -> WeeklyRecap? {
        await withTaskGroup(of: WeeklyRecap??.self) { group in
            group.addTask { .some(try? await APIClient.shared.fetchWeeklyRecap(weekOf: weekOf)) }
            group.addTask { try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)); return .none }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first ?? nil
        }
    }
}
