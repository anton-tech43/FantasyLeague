import Foundation

// MARK: - This weekend's seven

/// Which seven words she gets, and the two options on each of them.
enum LingoWeekendDeck {
    /// Unchanged from the flashcard deck, so every word she has already marked
    /// known carries over.
    static let deckId = "lingo"
    static let roundLength = 7
    /// The one word a six-pointer is about. Forced into the deck when the
    /// fixture is one, because it is the phrase she will hear all week.
    static let sixPointerTermId = "six-pointer"

    /// The seven, easiest first, and whether they had to be padded out with
    /// words she already knows.
    ///
    /// Relevance decides *which* seven (her fixture's tag first, then any
    /// active tag, then words for any match) and which come first; difficulty
    /// orders them inside each of those three groups.
    ///
    /// Before a game the round is prep for that game and nothing else: the
    /// calendar tags ("it is September") deal no word, and when the other
    /// side has players to name, up to `theirsNamed` words that can name one
    /// come straight after the fixture's own. "promotion with three games to
    /// spare" before Leeds was the calendar winning a slot on level alone
    /// (Anton, 2026-09-29); "Make Justin deal with it" was the round working.
    static let theirsNamed = 3
    /// Words about the game itself that open a Before round.
    static let leadCount = 2
    static let calendarTags: Set<String> = ["window", "early-season", "run-in"]

    static func build(terms: [LingoTerm], known: Set<String>, learning: Set<String>,
                      context: MatchContext?, seed: String,
                      canNameTheirs: Bool = false,
                      avoid: Set<String> = [],
                      windowOpen: Bool = false) -> (ids: [String], refresher: Bool) {
        // `basic` words stay in the list and in search but never get dealt: the
        // first round on a fresh install fills from `any` sorted by level, and
        // asking a grown woman what "kick-off" means at the moment she is
        // deciding whether to keep the app is the app talking down to her.
        // Six-pointer only when the fixture is one; its tags otherwise deal
        // it before any title or relegation game (Fulham, 19th v 11th).
        let ruledOut: Set<String> = context.map { $0.excludedTermIds.union($0.sixPointer ? [] : [sixPointerTermId]) } ?? []
        // Transfer talk only while a window is open: "There's no window open
        // in October" (council MY-08-11). A word tagged for the window and
        // nothing but the calendar is not dealt otherwise, not even as filler.
        // The context knows (it tags "window" when one is open); without one,
        // the caller says.
        let open = context.map { $0.tags.contains("window") } ?? windowOpen
        func windowOnly(_ t: LingoTerm) -> Bool {
            let when = Set(t.when ?? [])
            return when.contains("window") && when.isSubset(of: calendarTags)
        }
        let playable = terms.filter { $0.basic != true && options(for: $0) != nil && !ruledOut.contains($0.id)
            && (open || !windowOnly($0)) }
        guard !playable.isEmpty else { return ([], false) }

        let top = terms.compactMap(\.level).max() ?? 1
        func level(_ t: LingoTerm) -> Int { t.level ?? top }

        // One draw per term from the round seed, so the same seed deals the
        // same seven (reopening the tab) and a new nonce deals another
        // ("Go again"). Foundation's hashValue is per-process randomised.
        var draw: [String: UInt64] = [:]
        for t in playable {
            var rng = LiveClubPack.SeededGenerator(seed: seed + "|" + t.id)
            draw[t.id] = rng.next()
        }
        // Learning before new: the ones she got wrong last time come back.
        func key(_ t: LingoTerm) -> (Int, Int, UInt64) {
            (level(t), learning.contains(t.id) ? 0 : 1, draw[t.id] ?? 0)
        }

        var picked: [String] = []
        var lead: [String] = []
        var seen: Set<String> = []
        // Why each word is in the deck: 0 this weekend's, 1 a word for any
        // match, 2 one she already knows. The deck is ordered by this first,
        // so a hard word about the actual fixture is not buried behind three
        // easy generic ones.
        var block: [String: Int] = [:]
        var current = 0
        func take(_ ts: [LingoTerm], limit: Int = roundLength) {
            var added = 0
            for t in ts.sorted(by: { key($0) < key($1) }) where picked.count < roundLength && added < limit {
                if seen.insert(t.id).inserted { picked.append(t.id); block[t.id] = current; added += 1 }
            }
        }

        func notOnlyCalendar(_ t: LingoTerm) -> Bool {
            let when = Set(t.when ?? [])
            return when.isEmpty || !when.isSubset(of: calendarTags)
        }
        // `avoid`: the seven she has just played for the game. A practise
        // round straight after must not deal them again, which it otherwise
        // would first — right once, they are all `learning`. Filler only.
        var unknown = playable.filter { !known.contains($0.id) && !avoid.contains($0.id) }
        var prep = false
        if let context {
            if case .before = context.phase { prep = true }
            // Before a game, a word only for the time of year is no prep for
            // it: dropped from every pass, the last-resort one included.
            if prep { unknown = unknown.filter(notOnlyCalendar) }
            let active = context.tags.filter { $0 != "any" && !(prep && calendarTags.contains($0)) }
            if context.sixPointer, let sp = unknown.first(where: { $0.id == sixPointerTermId }) { take([sp]) }
            let activeSet = Set(active)
            if prep {
                // The first two are about this game and nothing else: a word
                // tagged `any` is about every game ("red card" led a derby
                // because it is level 1). Tier 0 is what the fixture is
                // (the other side's tags, or a derby, cup or European tie),
                // 1 the rest (title, relegation, form): a word that can name
                // their man gets no tier for that, "relegation" led a derby
                // on the strength of it. Fewer than two such words and a
                // generic one leads, as before.
                // ponytail: "red card" cannot lead on a sending-off, because
                // the team page carries no card events (they sit in
                // `_shared/last-match.ts`); add a tag from them to lift it.
                func tier(_ t: LingoTerm) -> Int {
                    let when = Set(t.when ?? []).intersection(activeSet)
                    return when.isDisjoint(with: MatchContext.matchupOnly.union(["derby", "cup", "europe"])) ? 1 : 0
                }
                let pool = unknown.filter { t in
                    let when = Set(t.when ?? [])
                    return !when.contains("any") && !when.isDisjoint(with: activeSet)
                }.sorted { (tier($0), key($0).0, key($0).1, key($0).2) < (tier($1), key($1).0, key($1).1, key($1).2) }
                let first = Array(pool.prefix(leadCount))
                lead = first.map { $0.id }
                take(first)
                #if DEBUG
                if lead.count < leadCount { print("LINGO-LEAD short: \(lead.count) of \(leadCount) for \(context.tags)") }
                #endif
            }
            // Their players come straight after the fixture's own, so the
            // primary tag may not fill the round before they are reached
            // (a derby has twenty words of its own).
            let room = prep && canNameTheirs ? max(0, roundLength - theirsNamed - picked.count) : roundLength
            if let primary = active.first { take(unknown.filter { ($0.when ?? []).contains(primary) }, limit: room) }
            if prep && canNameTheirs {
                // Only a word that fits this game, or any game: "if they're in
                // a relegation scrap" before a mid-table side named a Leeds
                // striker on a situation nobody is in.
                let fits = activeSet.union(["any"])
                take(unknown.filter { t in
                    (t.playerVariants ?? []).contains { $0.slot.hasPrefix("theirs.") }
                        && !Set(t.when ?? []).isDisjoint(with: fits)
                }, limit: theirsNamed)
            }
            take(unknown.filter { !Set($0.when ?? []).isDisjoint(with: activeSet) })
            current = 1
            take(unknown.filter { ($0.when ?? []).contains("any") })
        }
        current = 1
        take(unknown)
        take(playable.filter { avoid.contains($0.id) && !known.contains($0.id) })

        // Never fewer than seven while seven playable words exist: a short
        // round reads as a bug, and a refresher is a real thing to offer.
        current = 2
        if picked.count < roundLength {
            let knownTerms = playable.filter { known.contains($0.id) }
            if let context {
                let allow = Set(context.tags).subtracting(prep ? calendarTags : [])
                take(knownTerms.filter { !Set($0.when ?? []).isDisjoint(with: allow) })
            }
            take(prep ? knownTerms.filter(notOnlyCalendar) : knownTerms)
        }
        // Only call it a refresher when it mostly is one: six new words and one
        // she has seen before is still a week's worth of new words.
        let repeats = picked.filter { known.contains($0) }.count
        let refresher = repeats * 2 > picked.count

        let byId = Dictionary(playable.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        func order(_ t: LingoTerm) -> (Int, Int, UInt64) { (block[t.id] ?? 1, level(t), draw[t.id] ?? 0) }
        let rest = picked.filter { !lead.contains($0) }.compactMap { byId[$0] }.sorted { order($0) < order($1) }
        return (lead + rest.map(\.id), refresher)
    }

    /// How many options a card shows. Named so the walk back to three is this
    /// line plus `decoy` becoming `decoys` again — the content still carries
    /// the second wrong answer as `spare`, reviewed and never shipped.
    static let optionCount = 2

    /// The options for a word, and which one is right. Nil when the word
    /// has not been written for Overheard yet, which is how an older cached
    /// lingo.json keeps working: it simply deals nothing.
    ///
    /// Seeded from the term id plus the dealing session's `salt`, so the order
    /// is fixed for the life of one dealt card — a paused round resumed, or
    /// relaunched, shows the right answer in the same slot — while the next
    /// deal of the same word reshuffles. Seeding from the id alone made every
    /// repeat an identical card, and the deck prefers words she missed, so the
    /// repeat is the common case and it degrades into thumb-position memory.
    ///
    /// An empty salt is the pre-2026-09-23 order, which is what a session
    /// persisted before the salt existed should keep showing.
    static func options(for term: LingoTerm, salt: String = "") -> (options: [String], answer: Int)? {
        // The snippet is the question. A word with a gist and a decoy but no
        // line to overhear would ask "what does that mean?" above the drier
        // `heard` note, which is a definition quiz again.
        guard term.overheard?.isEmpty == false,
              let gist = term.gist?.trimmingCharacters(in: .whitespacesAndNewlines), !gist.isEmpty,
              let decoy = term.decoy?.trimmingCharacters(in: .whitespacesAndNewlines),
              !decoy.isEmpty else { return nil }
        var options = [gist, decoy]
        guard Set(options).count == optionCount else { return nil }
        var rng = LiveClubPack.SeededGenerator(seed: term.id + salt)
        options.shuffle(using: &rng)
        guard let answer = options.firstIndex(of: gist) else { return nil }
        return (options, answer)
    }

    /// The deal seed. Same club, same fixture, same day, same nonce gives the
    /// same seven; "Go again" bumps the nonce.
    static func seed(team: Team?, context: MatchContext?, now: Date, nonce: Int) -> String {
        let day = Calendar.current.dateComponents([.year, .month, .day], from: now)
        let state: String
        switch context?.phase {
        case .some(.before): state = "before"
        case .some(.after):  state = "after"
        case .some(.any):    state = "any"
        case .none:          state = "anywhere"
        }
        return [team?.rawValue ?? "none", state, context?.fixtureKey ?? "-",
                "\(day.year ?? 0)-\(day.month ?? 0)-\(day.day ?? 0)", "\(nonce)"].joined(separator: "|")
    }
}

#if DEBUG
/// The check for how a Before round opens, called once from `lingoDeckSelfCheck`.
/// A derby round opened on "red card" (level 1, tagged `any` and `derby`) and
/// never reached the other side's words behind twenty of its own.
@MainActor
func lingoLeadSelfCheck() {
    let now = MatchContext.parseISO("2026-10-17T12:00:00Z")!
    func term(_ id: String, level: Int, when: [String], theirs: Bool = false) -> LingoTerm {
        let variant = LingoTerm.PlayerVariant(slot: "theirs.defender", overheard: "Make {theirs.defender} deal with it.",
                                              overheardTerm: nil, sayIt: "Say it.")
        return LingoTerm(id: id, category: .matchSituations, term: id, meaning: "m", heard: "h",
                         sayIt: "Say \(id).", seeAlso: nil, level: level,
                         overheard: "They said \(id).", overheardTerm: id, speaker: .him,
                         gist: "gist \(id)", decoy: "decoy \(id)", spare: "spare \(id)", when: when,
                         basic: nil, moment: "common", playerVariants: theirs ? [variant] : nil)
    }
    let fillers = (0..<6).map { term("any-\($0)", level: 1, when: ["any"]) }
    let redCard = term("red-card", level: 1, when: ["any", "derby"])

    // A derby with the other side's card: their word leads, then the derby's own.
    let iso = ISO8601DateFormatter().string(from: now.addingTimeInterval(3 * 24 * 3600))
    let json = """
    {"schema_version":1,"cards":{
      "next_fixture":{"opponent":"Tottenham","date":"\(iso)","venue":"home","league_id":39},
      "rivalry":{"text":"The north London derby.","rival":"Tottenham Hotspur"},
      "upcoming_fixtures":[{"date":"\(iso)","opponent":"Tottenham","venue":"home","importance_dots":3,
        "importance_label":"A big one","status":"NS","league_id":39,"fixture_id":7001}],
      "form":{"league_position":17,"league_position_label":"17th","recent_form":"LLLDL","form_summary":"s"},
      "matchup":{"updated_at":"\(iso)","fixture_id":7001,"opponent":"Tottenham","their_form":"WWWWW",
        "favourite":"them","style":{"set_piece":true,"verified_at":"2026-09-23"}}
    }}
    """
    let page = try? JSONDecoder().decode(TeamPageContent.self, from: Data(json.utf8))
    let both = MatchContext(page: page, team: .arsenal, now: now)
    assert(both.tags.first == "derby" && both.tags.contains("opp-set-piece"), "the derby+matchup tags were \(both.tags)")
    assert(both.tags.contains("bad-run"), "the fixture has no weak tag to test against: \(both.tags)")
    let words = fillers + [redCard, term("derby-only", level: 5, when: ["derby"]),
                           term("opp-x", level: 9, when: ["opp-set-piece"])]
    let a = LingoWeekendDeck.build(terms: words, known: [], learning: [], context: both, seed: "s1")
    assert(Set(a.ids.prefix(2)) == ["opp-x", "derby-only"], "a derby with a matchup card did not open on its own words: \(a.ids)")

    // A word that can name their man, tagged only for a weak story (a bad run),
    // does not outrank the derby: man_utd v Liverpool opened on "relegation".
    let weak = term("weak-theirs", level: 2, when: ["bad-run"], theirs: true)
    let w = LingoWeekendDeck.build(terms: words + [weak], known: [], learning: [], context: both, seed: "s1",
                                   canNameTheirs: true)
    assert(Set(w.ids.prefix(2)) == ["opp-x", "derby-only"], "a theirs-variant word on a weak tag led the derby: \(w.ids)")

    // A derby and no card: derby-only words lead, "red card" is not in the first two.
    let derby = MatchContext(page: LingoFixtures.page("derby", now: now), team: .arsenal, now: now)
    let derbyWords = fillers + [redCard, term("derby-a", level: 5, when: ["derby"]),
                                term("derby-b", level: 3, when: ["derby", "cup"])]
    let b = LingoWeekendDeck.build(terms: derbyWords, known: [], learning: [], context: derby, seed: "s1")
    assert(Set(b.ids.prefix(2)) == ["derby-a", "derby-b"], "the derby round did not lead with derby-only words: \(b.ids)")

    // Nothing but `any` words about the game: falls back, still seven.
    let generic = fillers + [redCard, term("derby-any", level: 2, when: ["derby", "any"])]
    let c = LingoWeekendDeck.build(terms: generic, known: [], learning: [], context: derby, seed: "s1")
    assert(c.ids.count == LingoWeekendDeck.roundLength && Set(c.ids).count == c.ids.count,
           "a Before round with no word of its own did not fall back to seven: \(c.ids)")

    // Twenty derby words no longer fill the round before their player is named.
    let crowd = (0..<20).map { term("derby-\($0)", level: 3, when: ["derby"]) }
    let d = LingoWeekendDeck.build(terms: crowd + fillers + [term("mixer", level: 8, when: ["any"], theirs: true)],
                                   known: [], learning: [], context: derby, seed: "s1", canNameTheirs: true)
    assert(d.ids.contains("mixer"), "twenty derby words starved the word that names their man: \(d.ids)")
}
#endif
