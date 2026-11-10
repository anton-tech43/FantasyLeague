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

    /// A line on the slip: yes or no. Yes is also `line_saved`, as before.
    @MainActor
    static func slip(_ callId: String, yes: Bool) {
        if yes { Analytics.shared.log(.lineSaved, ["source": "slip"]) }
        log("slip", yes ? "yes" : "no", ["call_id": callId])
    }
}

/// Watches the shared store for the two Pre-game rounds, so the quiz and the
/// seven words log each answer without a hook in the store. Only rounds that
/// belong to a fixture count: a My Turn quiz or a practise round has none.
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
            .onChange(of: drillKey) { _, key in
                guard let key, let s = store.drillSession else { return }
                switch key.last {
                case "s": MatchdayLog.log("seven_words", "start")
                case "r": MatchdayLog.log("seven_words", "answer", ["index": s.index, "correct": true])
                case "w": MatchdayLog.log("seven_words", "answer", ["index": s.index, "correct": false])
                default: break
                }
            }
    }

    /// The game's seven only (no origin, a fixture key): "<index>s" when it
    /// starts, "<index>r" right first time, "<index>w" on a miss.
    private var drillKey: String? {
        guard let s = store.drillSession, s.origin == nil, s.fixtureKey != nil, !s.finished else { return nil }
        if s.missed != nil { return "\(s.index)w" }
        if s.selected != nil { return "\(s.index)r" }
        // The deal's salt, so a fresh deal over an unanswered first card still counts.
        return s.index == 0 ? "\(s.salt)0s" : nil
    }
}
