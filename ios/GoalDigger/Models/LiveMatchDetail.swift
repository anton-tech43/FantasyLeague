import Foundation

/// What the match page behind the live card shows: who is playing, everything
/// that has happened so far in order, and three numbers. Sent on the same poll
/// as the card (`live-brief-current`, key `detail`), built in
/// backend/supabase/functions/live-brief-current/detail.ts.
struct LiveMatchDetail: Codable, Equatable {
    struct Side: Codable, Equatable {
        let id: String
        let name: String
        let apiId: Int?
        let goals: Int

        enum CodingKeys: String, CodingKey {
            case id, name, goals
            case apiId = "api_id"
        }

        /// One of ours, or the feed's own crest for a cup opponent.
        var crestURL: URL? {
            Team(rawValue: id)?.crestURL
                ?? apiId.flatMap { URL(string: "https://media.api-sports.io/football/teams/\($0).png") }
        }
    }

    struct Event: Codable, Equatable {
        let side: String
        /// goal, penalty, own_goal, yellow, red, missed_penalty,
        /// goal_cancelled, shootout_scored, shootout_missed. A kind this build
        /// does not know is left out, never shown as something else.
        let kind: String
        let player: String?
        let minute: String

        var isGoal: Bool { ["goal", "penalty", "own_goal"].contains(kind) }
        var isShootout: Bool { kind.hasPrefix("shootout") }
        var isHome: Bool { side == "home" }
    }

    struct Pair: Codable, Equatable {
        let home: Int
        let away: Int
    }

    let home: Side
    let away: Side
    let events: [Event]
    let possession: Pair?
    let passes: Pair?
    let shotsOnTarget: Pair?

    enum CodingKeys: String, CodingKey {
        case home, away, events, possession, passes
        case shotsOnTarget = "shots_on_target"
    }

    /// One line of the timeline, ready to draw.
    struct Row: Identifiable, Equatable {
        let id: Int
        let event: Event
        /// Who, or what happened when nobody is named.
        let title: String
        /// "Goal, 1-0", "Yellow card". Nil when the title already says it.
        let note: String?
    }

    /// The timeline with the score each goal made. An own goal names nobody:
    /// the feed credits it to the side it helped.
    var rows: [Row] {
        var h = 0, a = 0
        return events.enumerated().compactMap { i, e in
            if e.isGoal { if e.isHome { h += 1 } else { a += 1 } }
            let what: String
            switch e.kind {
            case "goal": what = "Goal, \(h)-\(a)"
            case "penalty": what = "Penalty, \(h)-\(a)"
            case "own_goal": what = "Own goal, \(h)-\(a)"
            case "yellow": what = "Yellow card"
            case "red": what = "Red card, sent off"
            case "missed_penalty": what = "Missed penalty"
            case "goal_cancelled": what = "Goal ruled out"
            case "shootout_scored": what = "Scored"
            case "shootout_missed": what = "Missed"
            default: return nil
            }
            return Row(id: i, event: e, title: e.player ?? what, note: e.player == nil ? nil : what)
        }
    }

    #if DEBUG
    static func selfCheck() -> Bool {
        let r = sample.rows
        return r.map(\.id) == [0, 1, 2, 3, 4, 5, 6]   // the unknown kind (7) is dropped
            && r[0].note == "Goal, 1-0" && r[3].title == "Own goal, 1-1" && r[3].note == nil
            && r[5].note == "Penalty, 2-1"
    }

    /// `-gdLiveMatch`: a match in play with one of everything.
    static let sample = LiveMatchDetail(
        home: Side(id: "arsenal", name: "Arsenal", apiId: 42, goals: 2),
        away: Side(id: "leeds", name: "Leeds", apiId: 63, goals: 1),
        events: [
            Event(side: "home", kind: "goal", player: "Bukayo Saka", minute: "12'"),
            Event(side: "away", kind: "yellow", player: "Ethan Ampadu", minute: "31'"),
            Event(side: "home", kind: "goal_cancelled", player: "Kai Havertz", minute: "45+2'"),
            Event(side: "away", kind: "own_goal", player: nil, minute: "52'"),
            Event(side: "away", kind: "red", player: "Ethan Ampadu", minute: "58'"),
            Event(side: "home", kind: "penalty", player: "Viktor Gyökeres", minute: "59'"),
            Event(side: "away", kind: "missed_penalty", player: "Dominic Calvert-Lewin", minute: "66'"),
            Event(side: "home", kind: "something_new", player: "Nobody", minute: "70'"),
        ],
        possession: Pair(home: 61, away: 39), passes: Pair(home: 402, away: 251),
        shotsOnTarget: Pair(home: 5, away: 2))
    #endif
}
