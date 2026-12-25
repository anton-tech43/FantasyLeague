import Foundation

/// While his game is on, Matchday holds two games: this one and the next
/// (Anton, 2026-12-25). These say which they are.
extension MatchContext {
    /// The match being played, for as long as the live brief says so: the
    /// 2 h 15 min `init(page:)` allows a game runs out in extra time. The club
    /// page's own row when it is on this match (same name, so a quiz played
    /// before kick-off still counts as done), else the brief's opponent.
    static func playing(_ brief: LiveMatchBrief, page: TeamPageContent?, team: Team?, now: Date) -> MatchContext? {
        if let f = page?.cards.nextFixture, f.fixtureId.map(String.init) == brief.matchId, let kickoff = parseISO(f.date) {
            return MatchContext(beforeOpponent: f.opponent, kickoff: kickoff, venue: f.venue,
                                competition: f.competitionShort, leagueId: f.leagueId, round: f.round,
                                cards: page?.cards, team: team, now: now)
        }
        guard let d = brief.detail else { return nil }
        let atHome = brief.teamId == d.home.id
        return MatchContext(beforeOpponent: atHome ? d.away.name : d.home.name, kickoff: now, venue: atHome ? "home" : "away",
                            competition: nil, leagueId: nil, round: nil, cards: page?.cards, team: team, now: now)
    }

    /// The game after the one being played, off the calendar.
    static func upNext(after brief: LiveMatchBrief, page: TeamPageContent?, team: Team?, now: Date) -> MatchContext? {
        let next = (page?.cards.upcomingFixtures ?? [])
            .filter { !$0.isPostponed && $0.fixtureId.map(String.init) != brief.matchId }
            .compactMap { f in parseISO(f.date).map { (f, $0) } }
            .filter { $0.1 > now }
            .min { $0.1 < $1.1 }
        return next.map { f, kickoff in
            MatchContext(beforeOpponent: f.opponent, kickoff: kickoff, venue: f.venue, competition: nil,
                         leagueId: f.leagueId, round: nil, cards: page?.cards, team: team, now: now)
        }
    }

    /// Live, and nothing says against whom: the live card stands alone.
    static var unknown: MatchContext { MatchContext(page: nil, team: nil, now: .gdNow) }

    /// Venue, competition and talk for this context's game.
    func fixtureCard(_ cards: TeamPageCards?, opponent: String) -> NextFixtureCard? {
        func isThis(_ name: String, _ id: Int?) -> Bool {
            Self.sameClub(name, opponent) && (id == nil || fixtureId == nil || id == fixtureId)
        }
        if let f = cards?.nextFixture, isThis(f.opponent, f.fixtureId) { return f }
        return cards?.upcomingFixtures?.first { isThis($0.opponent, $0.fixtureId) }.map {
            NextFixtureCard(updatedAt: nil, opponent: $0.opponent, date: $0.date, venue: $0.venue, preview: nil,
                            talkingPoint: nil, competition: nil, leagueId: $0.leagueId, round: nil,
                            opponentApiId: $0.opponentApiId, fixtureId: $0.fixtureId, favorite: nil)
        }
    }

    #if DEBUG
    /// Three hours after kick-off (extra time), with the live match still in
    /// the calendar: now is Leeds and next is Crystal Palace.
    static func liveSelfCheck() -> Bool {
        let now = Date()
        guard let brief = LiveMatchBrief.sample(teamId: "arsenal"), let page = livePage(kickoff: now - 3 * 3600, now: now) else { return false }
        func opponent(_ c: MatchContext?) -> String? {
            if case .before(let o, _)? = c?.phase { return o }
            return nil
        }
        return opponent(playing(brief, page: page, team: .arsenal, now: now)) == "Leeds"
            && opponent(playing(brief, page: nil, team: .arsenal, now: now)) == "Leeds"
            && opponent(upNext(after: brief, page: page, team: .arsenal, now: now)) == "Crystal Palace"
            && upNext(after: brief, page: page, team: .arsenal, now: now)?.fixtureCard(page.cards, opponent: "Crystal Palace")?.venue == "home"
            && upNext(after: brief, page: nil, team: .arsenal, now: now) == nil
    }

    /// `-gdLingoContext live`: the club page during `-gdLiveMatch`.
    static func livePage(kickoff: Date, now: Date) -> TeamPageContent? {
        let iso = ISO8601DateFormatter()
        func row(_ opponent: String, _ date: Date, _ id: Int) -> String {
            #"{"opponent":"\#(opponent)","date":"\#(iso.string(from: date))","venue":"home","league_id":39,"fixture_id":\#(id),"status":"NS","importance_dots":3,"importance_label":"League"}"#
        }
        let live = row("Leeds", kickoff, 9_000_001)
        return try? JSONDecoder().decode(TeamPageContent.self, from: Data(
            #"{"schema_version":1,"cards":{"next_fixture":\#(live),"upcoming_fixtures":[\#(live),\#(row("Crystal Palace", now + 4 * 86_400, 9_000_002))]}}"#.utf8))
    }
    #endif
}
