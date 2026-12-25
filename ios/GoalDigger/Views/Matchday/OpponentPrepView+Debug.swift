import SwiftUI

// MARK: - Screenshot and audit harness

#if DEBUG
extension TeamPageContent {
    /// `-gdLingoContext <name>`: the page Before is drawn from, instead of the
    /// club's own. Any of `LingoFixtures`, and three only Before cares about:
    /// `napoli` (a side we hold no page for), `napoli-bare` (the same with no
    /// pre-match talk written) and `none` (no fixture at all).
    static var debugBefore: TeamPageContent? {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-gdLingoContext"), i + 1 < args.count else { return nil }
        let name = args[i + 1]
        // The two games of `-gdLiveMatch`.
        if name == "live" { return MatchContext.livePage(kickoff: .gdNow - 86 * 60, now: .gdNow) }
        guard ["napoli", "napoli-bare", "none"].contains(name) else { return LingoFixtures.page(name, now: .gdNow) }
        let date = ISO8601DateFormatter().string(
            from: Calendar.current.startOfDay(for: .gdNow).addingTimeInterval(3 * 86_400 + 20 * 3600))
        let talk = "Arsenal are at home to Napoli in the Champions League. Arsenal come in with four wins in their last five games, Napoli with three. Arsenal go into it as the favourites, but Napoli are hard to score against."
        let fixture = """
        "next_fixture":{"opponent":"Napoli","date":"\(date)","venue":"home","league_id":2,\
        "competition":"Champions League","preview":"\(name == "napoli" ? talk : "")"}
        """
        return try? JSONDecoder().decode(
            TeamPageContent.self, from: Data(#"{"schema_version":1,"cards":{\#(name == "none" ? "" : fixture)}}"#.utf8))
    }
}

enum OpponentPrepDebug {
    /// `-gdPrepOpponentQuiz` starts the opponent quiz (true: put it on screen);
    /// `-gdPrepOpponentDone` plays it through, all but one right, and leaves
    /// Before with it done.
    @MainActor
    static func startQuiz(_ pack: QuizPack, store: MyTurnStore, fixtureKey: String) -> Bool {
        let args = ProcessInfo.processInfo.arguments
        func value(_ flag: String) -> String? { args.firstIndex(of: flag).flatMap { args[safe: $0 + 1] } }
        if args.contains("-gdPrepOpponentDone") {
            store.startRound(pack: pack, fixtureKey: fixtureKey)
            let byId = Dictionary(pack.questions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            for (i, id) in (store.quizRound?.questionIds ?? []).enumerated() {
                guard let q = byId[id] else { continue }
                let pick = i == 0 ? (q.answer + 1) % q.options.count : q.answer
                store.answer(pick, correct: pick == q.answer, questionId: id)
                store.nextQuestion()
            }
            store.endRound()
        }
        guard args.contains("-gdPrepOpponentQuiz") else { return false }
        // With `-gdMyTurnQuestion <id>` a one-question round, and
        // `-gdQuizAnswer N` answers it, as in the Quiz tab.
        if let id = value("-gdMyTurnQuestion") {
            store.startRetryRound(pack: pack, missedIds: [id])
        } else {
            store.startRound(pack: pack, fixtureKey: fixtureKey)
            // `-gdMyTurnFirst <id>`: a full round, that question first.
            if let id = value("-gdMyTurnFirst") { store.debugMoveFirst(id) }
        }
        if let a = value("-gdQuizAnswer").flatMap(Int.init), let id = store.quizRound?.questionIds.first,
           let q = pack.questions.first(where: { $0.id == id }) {
            store.answer(a, correct: a == q.answer, questionId: id)
        }
        return true
    }
}

extension OpponentPrepView {
    /// `-gdAuditDump`: the packs this club would be dealt, as JSON in
    /// Documents, for the pre-launch audit (`tools/audit/`) to read for all
    /// twenty clubs rather than photograph. `-gdAuditLabel` names the file.
    func auditDump(team: Team?, context c: MatchContext, opponent: Team?, lastMeeting: MatchContext.LastMeeting?) {
        let args = ProcessInfo.processInfo.arguments
        guard args.contains("-gdAuditDump") else { return }
        let live = LiveClubPackService.shared
        func q(_ x: MyTurnQuestion) -> [String: Any] {
            ["id": x.id, "question": x.question, "options": x.options, "answer": x.options[safe: x.answer] ?? "?",
             "explanation": x.explanation, "use": x.use ?? "", "image": x.image ?? "", "answerImage": x.answerImage ?? ""]
        }
        func pack(_ p: QuizPack?) -> Any { p.map { ["id": $0.id, "label": $0.label, "questions": $0.questions.map(q)] } ?? NSNull() }
        var phase: [String: Any] = ["kind": "any"]
        switch c.phase {
        case .before(let o, let k): phase = ["kind": "before", "opponent": o, "kickoff": ISO8601DateFormatter().string(from: k)]
        case .after(let o, let out, let ts, let os):
            phase = ["kind": "after", "opponent": o, "outcome": out ?? "", "teamScore": ts ?? -1, "oppScore": os ?? -1]
        case .any: break
        }
        let dump: [String: Any] = [
            "team": team?.rawValue ?? "", "now": ISO8601DateFormatter().string(from: .gdNow),
            "context": ["phase": phase, "title": c.title, "tags": c.tags, "fixtureId": c.fixtureId ?? -1,
                        "fixtureKey": c.fixtureKey, "sixPointer": c.sixPointer],
            "opponentTeam": opponent?.rawValue ?? NSNull(),
            "lastMeeting": lastMeeting.map { ["date": $0.date, "weAreHome": $0.weAreHome, "ours": $0.ours, "theirs": $0.theirs] } ?? NSNull(),
            "opponentPack": pack(live.opponentPack),
            "clubPack": pack(live.pack), "leaguePack": pack(live.leaguePack), "squadPack": pack(LiveSquadService.shared.pack),
        ]
        let label = args.firstIndex(of: "-gdAuditLabel").flatMap { args[safe: $0 + 1] } ?? "now"
        let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("myturn-audit-\(team?.rawValue ?? "none")-\(label).json")
        if let data = try? JSONSerialization.data(withJSONObject: dump, options: [.prettyPrinted, .sortedKeys]) {
            try? data.write(to: url)
            print("AUDIT-DUMP \(url.path)")
        }
    }
}
#else
extension TeamPageContent {
    static let debugBefore: TeamPageContent? = nil
}
#endif
