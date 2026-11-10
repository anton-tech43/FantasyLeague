import Foundation

/// "Came up" for goal and half-time lines.
///
/// `outcomes(after:)` can only read a full-time result off `recent_results`, so
/// the goal and half-time lines could never be marked. The server now writes
/// what happened (`call_outcomes`) onto the `last_match` card, in the shape of
/// `Outcome` in `_shared/match-calls.ts`, and this decodes and resolves it. The
/// rule that decides whether a pick landed is still `LingoCalls.resolve`, the
/// one the shared vectors pin down against the server's `triggerMatches`.
extension LingoCalls {
    /// One element of `call_outcomes`, decoded tolerantly: keys in the TS
    /// camelCase or in snake_case, every field optional, and a kind this build
    /// does not know simply yields no outcome. An old card has no array at all.
    struct WireOutcome: Codable, Equatable {
        var kind: String?
        var side: String?
        var scorerRole: String?
        var penalty: Bool?
        var ownGoal: Bool?
        var minute: Int?
        var state: String?
        var conceded: Int?
        var cleanSheet: Bool?
        var comeback: Bool?

        enum CodingKeys: String, CodingKey {
            case kind, side, scorerRole, penalty, ownGoal, minute, state, conceded, cleanSheet, comeback
        }
        private enum SnakeKeys: String, CodingKey {
            case scorerRole = "scorer_role", ownGoal = "own_goal", cleanSheet = "clean_sheet"
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            let s = try decoder.container(keyedBy: SnakeKeys.self)
            // `try?` per field: one field of the wrong type is an unknown field,
            // and unknown never satisfies a trigger that asks about it.
            kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? nil
            side = (try? c.decodeIfPresent(String.self, forKey: .side)) ?? nil
            scorerRole = ((try? c.decodeIfPresent(String.self, forKey: .scorerRole)) ?? nil)
                ?? ((try? s.decodeIfPresent(String.self, forKey: .scorerRole)) ?? nil)
            penalty = (try? c.decodeIfPresent(Bool.self, forKey: .penalty)) ?? nil
            ownGoal = ((try? c.decodeIfPresent(Bool.self, forKey: .ownGoal)) ?? nil)
                ?? ((try? s.decodeIfPresent(Bool.self, forKey: .ownGoal)) ?? nil)
            minute = (try? c.decodeIfPresent(Int.self, forKey: .minute)) ?? nil
            state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? nil
            conceded = (try? c.decodeIfPresent(Int.self, forKey: .conceded)) ?? nil
            cleanSheet = ((try? c.decodeIfPresent(Bool.self, forKey: .cleanSheet)) ?? nil)
                ?? ((try? s.decodeIfPresent(Bool.self, forKey: .cleanSheet)) ?? nil)
            comeback = (try? c.decodeIfPresent(Bool.self, forKey: .comeback)) ?? nil
        }

        /// Nil for a kind this build cannot resolve.
        var outcome: Outcome? {
            switch kind.flatMap(Kind.init(rawValue:)) {
            case .goal?:     return .goal(side: side ?? "any", scorerRole: scorerRole, penalty: penalty,
                                          ownGoal: ownGoal, minute: minute)
            case .halftime?: return .halftime(state: state, conceded: conceded)
            case .fulltime?: return .fulltime(state: state, cleanSheet: cleanSheet, comeback: comeback)
            case nil:        return nil
            }
        }
    }

    /// What can be said about the game she called, for `matched`: the server's
    /// account of it when the `last_match` card is this slip's fixture and
    /// carries one, otherwise the full-time result off the scoreline.
    static func outcomes(after context: MatchContext, lastMatch: LastMatchCard?, fixtureId: Int) -> [Outcome] {
        if let card = lastMatch, card.fixtureId == fixtureId,
           let served = card.callOutcomes?.compactMap(\.outcome), !served.isEmpty {
            return served
        }
        return outcomes(after: context)
    }
}

extension LingoCalls {
    /// `matched` against `outcomes(after:lastMatch:fixtureId:)` for the slip's own fixture.
    static func matched(stored: MyTurnStore.MatchCalls, context: MatchContext, lastMatch: LastMatchCard?,
                        calls: [LingoCall]) -> [LingoCall] {
        matched(stored: stored, fixtureId: stored.fixtureId, calls: calls,
                outcomes: outcomes(after: context, lastMatch: lastMatch, fixtureId: stored.fixtureId))
    }
}

#if DEBUG
extension LingoCalls {
    /// A goal, a half-time and a comeback, through the same decode and the same
    /// `matched` the slip uses, plus the fallbacks around them.
    static func outcomesSelfCheck() {
        let json = """
        [{"kind":"goal","side":"them","scorerRole":"Attacker","penalty":false,"ownGoal":false,"minute":63},
         {"kind":"goal","side":"us","scorer_role":"Midfielder","penalty":true,"own_goal":false,"minute":88},
         {"kind":"halftime","state":"behind","conceded":1},
         {"kind":"fulltime","state":"win","cleanSheet":false,"comeback":true},
         {"kind":"redcard","side":"us"},
         {"kind":"goal","side":"us"}]
        """
        guard let data = json.data(using: .utf8),
              let wire = try? JSONDecoder().decode([Lossy<WireOutcome>].self, from: data).compactMap(\.value) else {
            assertionFailure("call_outcomes did not decode")
            return
        }
        assert(wire.compactMap(\.outcome).count == 5, "an unknown kind was not ignored: \(wire.compactMap(\.outcome).count)")
        assert(wire[1].scorerRole == "Midfielder" && wire[1].ownGoal == false, "snake_case keys were not read")

        func call(_ id: String, _ trigger: LingoCallTrigger) -> LingoCall {
            LingoCall(id: id, line: "Line \(id).", trigger: trigger, band: "likely")
        }
        let picks = [call("their-forward", .init(kind: "goal", side: "them", scorerRole: "Attacker")),
                     call("our-pen", .init(kind: "goal", side: "us", penalty: true)),
                     call("late-winner", .init(kind: "goal", side: "us", minuteFrom: 88)),
                     call("early-winner", .init(kind: "goal", side: "us", minuteTo: 20)),
                     call("their-keeper", .init(kind: "goal", side: "them", scorerRole: "Goalkeeper")),
                     call("behind-ht", .init(kind: "halftime", state: "behind")),
                     call("clean-ht", .init(kind: "halftime", conceded: 0)),
                     call("comeback", .init(kind: "fulltime", comeback: true)),
                     call("win", .init(kind: "fulltime", state: "win")),
                     call("clean-sheet", .init(kind: "fulltime", cleanSheet: true))]
        let when = MatchContext.parseISO("2026-10-17T12:00:00Z")!
        let stored = MyTurnStore.MatchCalls(fixtureId: 77, fixtureKey: "b|Leeds|2026-10-17",
                                            pickedIds: picks.map(\.id), pickedAt: when)
        let after = MatchContext(page: LingoFixtures.page("after-win", now: when), team: .arsenal, now: when)
        let card = LastMatchCard(fixtureId: 77, kickoff: "2026-10-17T14:00:00Z", finishedAt: "2026-10-17T16:00:00Z",
                                 competition: nil, opponent: "Leeds", venue: "home", teamScore: 2, oppScore: 1,
                                 state: .win, verdict: "v", talkingPoint: "t", goals: [], numbers: [],
                                 expiresAt: "2026-10-24T16:00:00Z")
        var served = card
        served.callOutcomes = wire

        let landed = matched(stored: stored, fixtureId: 77, calls: picks,
                             outcomes: outcomes(after: after, lastMatch: served, fixtureId: 77)).map(\.id)
        assert(landed == ["their-forward", "our-pen", "late-winner", "behind-ht", "comeback", "win"],
               "goal, half-time and comeback lines were not marked from call_outcomes: \(landed)")

        // Without the array, or for another fixture, only the scoreline speaks
        // (3-0 on the after-win page): the win and the clean sheet land, the
        // comeback and every goal and half-time line cannot.
        for (c, id) in [(card, 77), (served, 78)] {
            let fallback = matched(stored: stored, fixtureId: 77, calls: picks,
                                   outcomes: outcomes(after: after, lastMatch: c, fixtureId: id)).map(\.id)
            assert(fallback == ["win", "clean-sheet"], "the scoreline fallback marked \(fallback)")
        }
        // An array of nothing this build knows is no array.
        var unknown = card
        unknown.callOutcomes = [try! JSONDecoder().decode(WireOutcome.self, from: Data("{\"kind\":\"redcard\"}".utf8))]
        assert(outcomes(after: after, lastMatch: unknown, fixtureId: 77) == outcomes(after: after),
               "an array of unknown kinds replaced the scoreline")
    }
}
#endif
