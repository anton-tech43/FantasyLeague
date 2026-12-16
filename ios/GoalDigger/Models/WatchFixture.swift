import Foundation

/// One Champions League match of the night, a `watch_fixtures` row
/// (migration 175, docs/CL_NIGHT_DESIGN.md). Every field but the id and the
/// names is optional and the status is kept raw, so a status the app does not
/// know, a null score before kick-off or a silent line never fails the list.
struct WatchFixture: Decodable, Identifiable, Equatable {
    let fixtureId: Int
    let round: String?
    let kickoff: Date?
    let status: String
    let elapsed: Int?
    let homeApiId: Int?
    let awayApiId: Int?
    let homeName: String
    let awayName: String
    let homeGoals: Int?
    let awayGoals: Int?
    /// The stat line ("3rd v 21st" before kick-off, then the take). Nil is silence.
    let line: String?

    var id: Int { fixtureId }

    /// The columns anon may read; `select=*` is refused (column grant).
    static let columns = "fixture_id,league_id,round,kickoff_time,status,elapsed,home_api_id,away_api_id,"
        + "home_name,away_name,home_goals,away_goals,line,line_moment,updated_at"

    enum Phase: Equatable { case upcoming, live, halfTime, finished, off }

    /// API-Football's short statuses. Anything unknown reads as not started,
    /// which shows the kick-off time and keeps the bell.
    var phase: Phase {
        switch status {
        case "HT": return .halfTime
        case "1H", "2H", "ET", "BT", "P", "LIVE", "INT", "SUSP": return .live
        case "FT", "AET", "PEN": return .finished
        case "PST", "CANC", "ABD", "AWD", "WO": return .off
        default: return .upcoming
        }
    }

    /// Over, or never to be played: the server drops a bell on these.
    var isOver: Bool { phase == .finished || phase == .off }

    var hasScore: Bool { homeGoals != nil && awayGoals != nil && phase != .upcoming && phase != .off }

    /// "Inter v Real Madrid", home side first as in the pushes.
    var title: String { "\(homeName) v \(awayName)" }

    init(fixtureId: Int, round: String?, kickoff: Date?, status: String, elapsed: Int?,
         homeApiId: Int?, awayApiId: Int?, homeName: String, awayName: String,
         homeGoals: Int?, awayGoals: Int?, line: String?) {
        self.fixtureId = fixtureId; self.round = round; self.kickoff = kickoff; self.status = status
        self.elapsed = elapsed; self.homeApiId = homeApiId; self.awayApiId = awayApiId
        self.homeName = homeName; self.awayName = awayName
        self.homeGoals = homeGoals; self.awayGoals = awayGoals; self.line = line
    }

    private enum CodingKeys: String, CodingKey {
        case fixtureId = "fixture_id", round, kickoff = "kickoff_time", status, elapsed
        case homeApiId = "home_api_id", awayApiId = "away_api_id", homeName = "home_name", awayName = "away_name"
        case homeGoals = "home_goals", awayGoals = "away_goals", line
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        fixtureId = try c.decode(Int.self, forKey: .fixtureId)
        round = try? c.decodeIfPresent(String.self, forKey: .round)
        kickoff = (try? c.decodeIfPresent(String.self, forKey: .kickoff)).flatMap { $0.flatMap(Self.parseDate) }
        status = (try? c.decodeIfPresent(String.self, forKey: .status)) ?? "NS"
        elapsed = try? c.decodeIfPresent(Int.self, forKey: .elapsed)
        homeApiId = try? c.decodeIfPresent(Int.self, forKey: .homeApiId)
        awayApiId = try? c.decodeIfPresent(Int.self, forKey: .awayApiId)
        homeName = (try? c.decodeIfPresent(String.self, forKey: .homeName)) ?? "Home"
        awayName = (try? c.decodeIfPresent(String.self, forKey: .awayName)) ?? "Away"
        homeGoals = try? c.decodeIfPresent(Int.self, forKey: .homeGoals)
        awayGoals = try? c.decodeIfPresent(Int.self, forKey: .awayGoals)
        let raw = (try? c.decodeIfPresent(String.self, forKey: .line))?.trimmingCharacters(in: .whitespacesAndNewlines)
        line = raw?.isEmpty == false ? raw : nil
    }

    /// PostgREST writes `2027-01-19T20:00:00+00:00`, sometimes with fractions.
    static func parseDate(_ raw: String) -> Date? {
        let plain = ISO8601DateFormatter()
        if let d = plain.date(from: raw) { return d }
        plain.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return plain.date(from: raw)
    }

    /// The round worth printing: a knockout name ("Round of 16"). The league
    /// phase's "League Stage - 7" says nothing, as "Regular Season - 4" on
    /// the club page.
    static func shownRound(_ round: String?) -> String? {
        round.flatMap { $0.hasPrefix("League Stage") || $0.isEmpty ? nil : $0 }
    }

    /// How long the section waits before it looks again: 60 s while a match is
    /// on (or past its kick-off), else until the earliest kick-off (never under
    /// 60 s); nil when nothing is on or to come.
    static func nextLook(_ rows: [WatchFixture], now: Date) -> TimeInterval? {
        if rows.contains(where: { $0.phase == .live || $0.phase == .halfTime
            || ($0.phase == .upcoming && ($0.kickoff ?? .distantFuture) <= now) }) { return 60 }
        let next = rows.filter { $0.phase == .upcoming }.compactMap(\.kickoff).min()
        return next.map { max(60, $0.timeIntervalSince(now)) }
    }

    /// The window the section lists: from five hours ago (a 20:00 game that
    /// went to penalties) to the end of the London day.
    static func window(now: Date) -> (from: Date, to: Date) {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Europe/London") ?? .current
        let end = cal.date(byAdding: .day, value: 1, to: cal.startOfDay(for: now)) ?? now.addingTimeInterval(86_400)
        return (now.addingTimeInterval(-5 * 3600), end)
    }
}
