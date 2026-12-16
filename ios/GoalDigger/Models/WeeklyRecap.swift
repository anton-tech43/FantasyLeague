import Foundation

/// One `weekly_recaps` row: the Premier League week behind the Monday brief
/// (docs/RECAP_DESIGN.md). `facts` is computed server-side
/// (`backend/supabase/functions/_shared/recap-facts.ts`); `prose` is the
/// gd-sunday-brief routine's, already checked against the facts, and may be
/// absent as a whole or line by line. Decoded with `.convertFromSnakeCase`;
/// every collection defaults to empty so a thinner row still renders.
struct WeeklyRecap: Decodable {
    let weekOf: String
    let facts: Facts
    let prose: Prose?

    struct Facts: Decodable {
        let matches: [Match]
        let surprises: [Surprise]
        let table: Table?

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            matches = (try? c.decodeIfPresent([Match].self, forKey: .matches)) ?? []
            surprises = (try? c.decodeIfPresent([Surprise].self, forKey: .surprises)) ?? []
            table = try? c.decodeIfPresent(Table.self, forKey: .table)
        }
        enum CodingKeys: String, CodingKey { case matches, surprises, table }
    }

    struct Side: Decodable {
        let id: String
        let name: String
        let rankBefore: Int?
        var team: Team? { Team(rawValue: id) }
    }

    struct Score: Decodable { let home: Int; let away: Int }

    struct Goal: Decodable, Hashable {
        let side: String
        let player: String?
        let minute: String
        let ownGoal: Bool
        let penalty: Bool
    }

    struct How: Decodable { let situation: String; let winner: String?; let line: String }

    struct Match: Decodable, Identifiable {
        let fixtureId: Int
        let kickoff: String
        let status: String
        let finished: Bool
        let home: Side
        let away: Side
        let score: Score?
        let goals: [Goal]
        let how: How?
        var id: Int { fixtureId }
        var kickoffDate: Date? { WeeklyRecap.iso.date(from: kickoff) }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            fixtureId = try c.decode(Int.self, forKey: .fixtureId)
            kickoff = (try? c.decode(String.self, forKey: .kickoff)) ?? ""
            status = (try? c.decode(String.self, forKey: .status)) ?? "NS"
            finished = (try? c.decode(Bool.self, forKey: .finished)) ?? false
            home = try c.decode(Side.self, forKey: .home)
            away = try c.decode(Side.self, forKey: .away)
            score = try? c.decodeIfPresent(Score.self, forKey: .score)
            goals = (try? c.decodeIfPresent([Goal].self, forKey: .goals)) ?? []
            how = try? c.decodeIfPresent(How.self, forKey: .how)
        }
        enum CodingKeys: String, CodingKey { case fixtureId, kickoff, status, finished, home, away, score, goals, how }
    }

    struct Surprise: Decodable, Identifiable {
        let fixtureId: Int
        let fact: String
        let why: String
        var id: Int { fixtureId }
    }

    struct TableRow: Decodable, Identifiable {
        let id: String
        let name: String
        let rank: Int
        let rankBefore: Int
        let points: Int
        var moved: Int { rankBefore - rank }
    }

    struct Table: Decodable {
        let rows: [TableRow]
        let climbers: [TableRow]
        let fallers: [TableRow]
    }

    struct Line: Decodable { let fixtureId: Int; let line: String }

    struct Prose: Decodable {
        let threeLines: [String]?
        let surprises: [Line]?
        let matches: [Line]?
    }

    func match(_ id: Int) -> Match? { facts.matches.first { $0.fixtureId == id } }
    func surpriseLine(_ id: Int) -> String? { prose?.surprises?.first { $0.fixtureId == id }?.line }
    func matchLine(_ id: Int) -> String? { prose?.matches?.first { $0.fixtureId == id }?.line }
    var threeLines: [String] { (prose?.threeLines?.count == 3 ? prose?.threeLines : nil) ?? [] }

    static let iso = ISO8601DateFormatter()

    /// The Monday (London date) of the week `date` falls in: the key of the
    /// recap a brief published then belongs to.
    static func weekKey(for date: Date) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Europe/London") ?? .current
        let back = (cal.component(.weekday, from: date) + 5) % 7 // Monday 0 ... Sunday 6
        let monday = cal.date(byAdding: .day, value: -back, to: date) ?? date
        let c = cal.dateComponents([.year, .month, .day], from: monday)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        return d
    }()
}
