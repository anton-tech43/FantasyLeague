import Foundation

extension MyTurnStore {
    /// The slip she filled in before kick-off: which of the three offered lines
    /// she took, and the fixture they are about.
    ///
    /// Only the ids are kept. The lines themselves live in the content bundle
    /// (a call whose id has since been unpublished simply drops off the reveal)
    /// and the copy that has to survive without the bundle is the one uploaded
    /// to the device row, which carries its own text because the server has no
    /// lingo.json.
    ///
    /// Nothing counts these. There is no score, no streak and no history: one
    /// slip at a time, and the next fixture replaces it.
    struct MatchCalls: Codable, Equatable {
        /// API-Football fixture id, the same one the RPC and the push resolve
        /// against. Zero is "written by a build that had none", which no slip
        /// is offered or resolved for.
        var fixtureId: Int = 0
        /// `MatchContext.fixtureKey` as it was when she picked. The id cannot
        /// do this job on its own: an After context has no fixture id at all
        /// (`recent_results` carries none), and this key is the same opponent
        /// and the same day either side of kick-off, so it is what ties the
        /// slip to the game that has just been played.
        var fixtureKey: String = ""
        var pickedIds: [String] = []
        var pickedAt: Date = .distantPast
        /// When the slip reached the device row. Nil is "not yet", and the next
        /// open of the tab tries again: the upload is what lets the push tell
        /// her, and a slip that only ever reached UserDefaults is a feature
        /// that silently does nothing on a flaky train.
        var uploadedAt: Date? = nil
        /// What each picked line SAID when she picked it, keyed by call id.
        /// A line can name the opponent (`LingoCall.lineTemplate`), so the
        /// words on her slip, in Say This and on the device row are the ones
        /// she saw, whatever the team page says by the time they are drawn.
        /// Empty on a slip saved before this existed: the content's `line`.
        var lines: [String: String] = [:]

        init(fixtureId: Int, fixtureKey: String, pickedIds: [String], pickedAt: Date,
             lines: [String: String] = [:]) {
            self.fixtureId = fixtureId
            self.fixtureKey = fixtureKey
            self.pickedIds = pickedIds
            self.pickedAt = pickedAt
            self.lines = lines
        }

        /// Tolerant, for the same reason `streak`, `hypeLine` and `salt` are:
        /// this sits inside the one blob holding every quiz score and starred
        /// line, so a field added later — or missing from a blob written by a
        /// build that had none of them — must decode as its default rather
        /// than throw and reset all of it.
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            fixtureId = try c.decodeIfPresent(Int.self, forKey: .fixtureId) ?? 0
            fixtureKey = try c.decodeIfPresent(String.self, forKey: .fixtureKey) ?? ""
            pickedIds = try c.decodeIfPresent([String].self, forKey: .pickedIds) ?? []
            pickedAt = try c.decodeIfPresent(Date.self, forKey: .pickedAt) ?? .distantPast
            uploadedAt = try c.decodeIfPresent(Date.self, forKey: .uploadedAt)
            lines = try c.decodeIfPresent([String: String].self, forKey: .lines) ?? [:]
        }

        /// One fixture, seen from before and from after: `b|Tottenham|2026-10-17`
        /// while she is waiting for it, `a|Tottenham|2026-10-17` once it has
        /// been played. Everything past the first character is the fixture.
        static func sameFixture(_ a: String, _ b: String) -> Bool {
            !a.isEmpty && !b.isEmpty && a.dropFirst() == b.dropFirst()
        }
    }

    /// The slip on the device row, retried on every opening of Say This until
    /// it lands: one saved offline by the build that offered slips (until
    /// 2026-12-25) may still be waiting.
    ///
    /// Never blocks and never throws: a failed upload leaves the local pick
    /// exactly where it is. Without a push token there is nothing to attach it
    /// to, so it is not an error either.
    func uploadMatchCalls(from calls: [LingoCall]) async {
        #if DEBUG
        // A slip the screenshot harness planted is not a pick, and the fixture
        // id under it may not be one either.
        if LingoCalls.debugRequested || LingoCalls.debugPickRequested { return }
        #endif
        guard let slip = matchCalls, slip.uploadedAt == nil, slip.fixtureId > 0,
              let token = UserDefaults.standard.string(forKey: "apnsToken"), !token.isEmpty,
              APIClient.shared.isConfigured else { return }
        let byId = Dictionary(slip.applying(to: calls).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let picks = slip.pickedIds.compactMap { byId[$0] }
        guard !picks.isEmpty else { return }
        do {
            try await APIClient.shared.saveMatchCalls(token: token, fixtureId: slip.fixtureId, picks: picks)
            noteMatchCallsUploaded()
        } catch {
            // Deliberately quiet. She has her slip; the next open tries again.
        }
    }

    #if DEBUG
    /// `-gdLingoCallsPick`: a filled slip for this game, the longest line in
    /// each band (the worst case for the layout), since nothing offers one any
    /// more. Never uploaded.
    func debugPickCalls(from calls: [LingoCall], context: MatchContext) {
        guard LingoCalls.debugPickRequested else { return }
        let picks = LingoCalls.Band.allCases.compactMap { band in
            calls.filter { LingoCalls.usable($0) && $0.band == band.rawValue }
                .max { ($0.line.count, $0.id) < ($1.line.count, $1.id) }
        }
        // 900001 is a fixture id no calendar row carries.
        commitMatchCalls(fixtureId: context.fixtureId ?? 900001, fixtureKey: context.fixtureKey,
                         pickedIds: picks.map(\.id),
                         lines: Dictionary(picks.map { ($0.id, $0.line) }, uniquingKeysWith: { a, _ in a }))
    }
    #endif
}
