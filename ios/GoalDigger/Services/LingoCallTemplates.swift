import Foundation

/// Sayings that name the game. A call may carry a `lineTemplate` with `{opp}`,
/// `{us}` and `{oppStar}` in it ("I said we'd score against {opp}."); the phone
/// fills it from what it knows about THIS fixture, so the same lines read as
/// lines about Saturday rather than about any match.
///
/// The plain `line` stays beside every template and is what a template falls
/// back to: builds from before this field read the same `lingo.json`, and a
/// template whose name cannot be filled (no page yet, no one-to-watch on the
/// card) must never reach her as a raw `{opp}`. The filled text is the line: it
/// is what the card draws, what the slip stores (`MatchCalls.lines`) and what
/// `save_match_calls` uploads.
///
/// Pure, like the rest of `LingoCalls`: values in, values out.
extension LingoCalls {
    /// What a template can name. Nil is "not known", and a template that
    /// mentions a nil name is not used.
    struct Names: Equatable {
        var opp: String?
        var us: String?
        var oppStar: String?
    }

    /// The ceiling on a rendered line: `MAX_CALL_LINE` in `_shared/match-calls.ts`
    /// and `LINE_CAP` in `tools/myturn/validate_calls.py`. A filled line over it
    /// falls back to the plain one, which the validator keeps under it.
    static let maxLine = 50

    /// The template filled, or nil when it cannot be: a name it needs is missing,
    /// it carries a placeholder this build does not know, or the result is too
    /// long to stay a line she can say in one breath.
    static func fill(_ template: String, names: Names) -> String? {
        var out = template
        for (token, value) in [("{opp}", names.opp), ("{us}", names.us), ("{oppStar}", names.oppStar)]
        where out.contains(token) {
            guard let value, !value.isEmpty else { return nil }
            // "Spurs'", not "Spurs's".
            if value.hasSuffix("s") { out = out.replacingOccurrences(of: token + "'s", with: value + "'") }
            out = out.replacingOccurrences(of: token, with: value)
        }
        guard !out.contains("{"), !out.contains("}"), out.count <= maxLine else { return nil }
        return out
    }

    /// The calls with each templated line filled for this fixture. Everything
    /// but `line` is untouched, so ids, bands, tags and triggers (and with them
    /// the offer, the clash rule and the resolver) see exactly what they saw.
    ///
    /// Names come from the context's opponent (only before kick-off, as with
    /// `PlayerSlots.opponent`), her club, and `oppStar`: the top of the page's
    /// "their ones to watch" when that list is about this opponent.
    static func personalised(_ calls: [LingoCall], context: MatchContext, us: Team?,
                             oppStar: String?) -> [LingoCall] {
        let names = Names(opp: PlayerSlots.opponent(of: context).map { spoken(MatchContext.shortName($0)) },
                          us: us.map { spoken($0.shortName) }, oppStar: oppStar.flatMap(surname))
        return calls.map { call in
            guard let template = call.lineTemplate, let line = fill(template, names: names) else { return call }
            return call.withLine(line)
        }
    }

    /// How she says a club out loud: "Palace", not "Crystal Palace". Everything
    /// else is `Team.shortName` already.
    static func spoken(_ shortName: String) -> String {
        ["Crystal Palace": "Palace", "Nott'm Forest": "Forest", "Aston Villa": "Villa"][shortName] ?? shortName
    }

    /// Capitalised surname particles, for a full name that carries no initial.
    private static let particles: Set<String> = ["Le", "La", "De", "Di", "Da", "Van", "Von", "Mac", "St"]

    /// "Haaland" out of "Erling Haaland" or "E. Haaland", "van Dijk" out of
    /// "Virgil van Dijk", "Le Fée" out of "E. Le Fée" and "Strand Larsen" out of
    /// "J. Strand Larsen": after an initial everything is the surname; without
    /// one, the last word with the particles in front of it (lower-case, or
    /// `particles`). Nil when there is nothing to say.
    static func surname(_ name: String) -> String? {
        var parts = name.split(separator: " ").map(String.init)
        guard !parts.isEmpty else { return nil }
        if parts.count > 1, parts[0].count == 2, parts[0].hasSuffix(".") { return parts.dropFirst().joined(separator: " ") }
        var out = [parts.removeLast()]
        while let prev = parts.last, let first = prev.first, first.isLowercase || particles.contains(prev) {
            out.insert(prev, at: 0)
            parts.removeLast()
        }
        return out.joined(separator: " ")
    }
}

extension LingoCall {
    /// The same call saying something else. Only `line` moves.
    func withLine(_ line: String) -> LingoCall {
        LingoCall(id: id, line: line, trigger: trigger, band: band, when: when, termId: termId,
                  situation: situation, cue: cue, lineTemplate: lineTemplate)
    }
}

extension MyTurnStore.MatchCalls {
    /// `calls` with the words she saw when she picked: what the slip stored
    /// where it stored one, the content's line for a slip older than that.
    func applying(to calls: [LingoCall]) -> [LingoCall] {
        calls.map { call in lines[call.id].map(call.withLine) ?? call }
    }
}

#if DEBUG
extension LingoCalls {
    /// The fill rules, and the properties every shipped template leans on.
    /// Fired with the other Called it checks from Lingo's `onAppear`.
    static func templateSelfCheck(published: [LingoCall]) {
        let all = Names(opp: "Leeds", us: "Man Utd", oppStar: "Haaland")
        assert(fill("Against {opp}, of course.", names: all) == "Against Leeds, of course.", "{opp} did not fill")
        assert(fill("{opp}'s forward, {us}'s lot.", names: Names(opp: "Spurs", us: "Man Utd", oppStar: nil)) == "Spurs' forward, Man Utd's lot.",
               "a possessive on a name ending in s read wrong")
        assert(fill("Come on {us}. {oppStar} is quiet.", names: all) == "Come on Man Utd. Haaland is quiet.",
               "{us} and {oppStar} did not fill")
        assert(fill("Nothing past us. {oppStar} is quiet.", names: Names(opp: "Leeds", us: nil, oppStar: nil)) == nil,
               "a template needing {oppStar} filled without one")
        assert(fill("Against {opp}.", names: Names(opp: "", us: nil, oppStar: nil)) == nil, "an empty name filled")
        assert(fill("Against {him}.", names: all) == nil, "an unknown placeholder reached the screen")
        assert(fill(String(repeating: "{opp} ", count: 12), names: all) == nil, "an over-long line was not refused")
        assert(spoken("Crystal Palace") == "Palace" && spoken("Man Utd") == "Man Utd", "spoken club names moved")
        assert(surname("E. Haaland") == "Haaland" && surname("Virgil van Dijk") == "van Dijk"
               && surname("Ødegaard") == "Ødegaard" && surname("  ") == nil, "surname read wrong")
        assert(surname("E. Le Fée") == "Le Fée" && surname("M. De Cuyper") == "De Cuyper"
               && surname("J. Strand Larsen") == "Strand Larsen" && surname("Kevin De Bruyne") == "De Bruyne",
               "a surname particle or a second surname was dropped")

        let call = LingoCall(id: "t", line: "Plain.", trigger: .init(kind: "goal", side: "us"), band: "banker",
                             lineTemplate: "Against {opp}.")
        let now = MatchContext.parseISO("2026-10-17T12:00:00Z")!
        let before = MatchContext(page: LingoFixtures.page("matchup", now: now), team: .arsenal, now: now)
        let named = personalised([call], context: before, us: .arsenal, oppStar: nil)
        assert(named[0].line.hasPrefix("Against ") && !named[0].line.contains("{") && named[0].id == "t",
               "a templated line was not filled from the fixture: \(named[0].line)")
        assert(personalised([call], context: MatchContext(page: nil, team: nil, now: now), us: nil, oppStar: nil)[0].line
               == "Plain.", "a context with no opponent did not fall back to the plain line")

        // Whatever is published: nothing she can be shown carries braces, and
        // every template fills for an ordinary fixture.
        for c in published {
            assert(!c.line.contains("{"), "\(c.id)'s plain line has a placeholder")
            guard let t = c.lineTemplate else { continue }
            let ok = fill(t, names: Names(opp: "Leeds", us: "Man Utd", oppStar: "Saka"))
            assert(ok != nil && !ok!.contains("{"), "\(c.id)'s template does not fill: \(t)")
        }
    }
}
#endif
