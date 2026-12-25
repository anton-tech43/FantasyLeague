import SwiftUI

/// What she does on Matchday, as one event (`matchday_action`, migration 171,
/// docs/TRACKING_PLAN.md): `element` is the part of the page, `action` what
/// she did to it. Opening a section and finishing a card keep their own
/// events; this is everything in between (Anton, 2026-11-10: "the matchday
/// pages carry a big load of the app").
enum MatchdayLog {
    @MainActor
    static func log(_ element: String, _ action: String, _ extra: [String: Any] = [:]) {
        Analytics.shared.log(.matchdayAction, extra.merging(["element": element, "action": action]) { _, new in new })
    }
}

/// Watches the shared store for the Pre-game quiz, so it logs each answer
/// without a hook in the store. Only a round that belongs to a fixture counts:
/// a quiz in the Study tab has none.
struct MatchdayActivityObserver: View {
    @State private var store = MyTurnStore.shared

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
            .onChange(of: store.quizRound?.selected) { _, picked in
                guard picked != nil, let r = store.quizRound, r.fixtureKey != nil else { return }
                // `answer` banks a wrong one in missedIds before this fires.
                let id = r.questionIds[safe: r.index] ?? ""
                MatchdayLog.log("opponent_quiz", "answer", ["index": r.index, "correct": !r.missedIds.contains(id)])
            }
            // A new round, not a new pack: going again deals the same pack.
            .onChange(of: store.quizRound?.fixtureKey == nil ? nil : store.quizRound?.questionIds) { _, new in
                if new != nil { MatchdayLog.log("opponent_quiz", "start") }
            }
    }
}
