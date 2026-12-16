import Foundation
import Observation

/// The bells of Champions League night (docs/CL_NIGHT_DESIGN.md §4): which
/// matches this phone wants every push for. Kept on the phone first and sent
/// whole to `save_watch_fixtures`; without a push token yet, or when a send
/// fails, the set waits and goes after the next token registration or the
/// next refresh of the section.
@MainActor
@Observable
final class WatchBells {
    static let shared = WatchBells()
    /// The server's limit too (migration 175, `c_max_bells`).
    static let cap = 6
    private static let key = "watchBells.v1"

    private(set) var ids: [Int] = []
    /// The set changed since the server last accepted it.
    private(set) var needsUpload = false
    /// Three sends in a row failed; the section says so until the next try.
    private(set) var saveFailed = false
    private var retry: Task<Void, Never>?
    private let sends = LatestOnlyQueue()

    private struct Stored: Codable { var ids: [Int]; var needsUpload: Bool }

    private init() {
        if let data = UserDefaults.standard.data(forKey: Self.key),
           let s = try? JSONDecoder().decode(Stored.self, from: data) {
            ids = s.ids; needsUpload = s.needsUpload
        }
    }

    // MARK: Rules (pure, checked by `selfCheck`)

    enum Toggle: Equatable { case on, off, full }

    /// The set after a tap, or `.full` when a seventh would be added.
    static func toggling(_ id: Int, in ids: [Int]) -> (Toggle, [Int]) {
        if ids.contains(id) { return (.off, ids.filter { $0 != id }) }
        if ids.count >= cap { return (.full, ids) }
        return (.on, ids + [id])
    }

    /// A row for a club she follows gets no bell: the club path already
    /// pushes for it.
    static func followsSide(_ f: WatchFixture, followed: Set<Int>) -> Bool {
        [f.homeApiId, f.awayApiId].contains { $0.map(followed.contains) ?? false }
    }

    static func canBell(_ f: WatchFixture, followed: Set<Int>) -> Bool {
        !f.isOver && !followsSide(f, followed: followed)
    }

    /// Bells left on matches that are over, gone from the list, or now her
    /// own club's go.
    static func pruned(_ ids: [Int], fixtures: [WatchFixture], followed: Set<Int>) -> [Int] {
        let open = Set(fixtures.filter { canBell($0, followed: followed) }.map(\.fixtureId))
        return ids.filter(open.contains)
    }

    // MARK: State

    func toggle(_ id: Int) -> Toggle {
        let (result, next) = Self.toggling(id, in: ids)
        if result != .full { set(next) }
        return result
    }

    func prune(fixtures: [WatchFixture], followed: Set<Int>) {
        let next = Self.pruned(ids, fixtures: fixtures, followed: followed)
        if next != ids { set(next) }
    }

    /// After `register_device_token` succeeded: a new token's row starts
    /// empty, so the set goes again whatever the flag says (an empty set too,
    /// so the server always holds what the phone holds).
    func resendAfterRegistration() {
        needsUpload = true
        persist()
        upload()
    }

    /// Delete My Data.
    func clear() {
        ids = []; needsUpload = false; saveFailed = false
        retry?.cancel(); retry = nil
        UserDefaults.standard.removeObject(forKey: Self.key)
    }

    private func set(_ next: [Int]) {
        ids = next; needsUpload = true
        persist()
        upload()
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(Stored(ids: ids, needsUpload: needsUpload)) {
            UserDefaults.standard.set(data, forKey: Self.key)
        }
    }

    /// A token to send with, and somewhere to send it.
    var canSend: Bool {
        #if DEBUG
        // The sample night's ids are not fixtures, and a simulator's token is not a phone.
        if WatchFixture.debugNight != nil { return false }
        #endif
        return APIClient.shared.isConfigured && !(UserDefaults.standard.string(forKey: "apnsToken") ?? "").isEmpty
    }

    /// Sends the current set when it has changed: up to three tries 20 s
    /// apart, then `saveFailed` until the next call (appear, foreground, a
    /// tap, a registration). One send at a time, newest last.
    func upload() {
        retry?.cancel(); retry = nil
        send(attempt: 1)
    }

    static let maxTries = 3

    private func send(attempt: Int) {
        guard needsUpload, canSend, let token = UserDefaults.standard.string(forKey: "apnsToken") else { return }
        sends.run { [weak self] in
            guard let self, self.needsUpload else { return }
            let sent = self.ids
            do {
                try await APIClient.shared.saveWatchFixtures(token: token, fixtureIds: sent)
                self.saveFailed = false
                if self.ids == sent { self.needsUpload = false; self.persist() }
            } catch {
                guard attempt < Self.maxTries else { self.saveFailed = true; return }
                self.retry = Task { [weak self] in
                    try? await Task.sleep(for: .seconds(20))
                    if !Task.isCancelled { self?.send(attempt: attempt + 1) }
                }
            }
        }
    }
}

#if DEBUG
extension WatchBells {
    /// The bell rules and the tolerant decode. Run from the section's first
    /// appearance in DEBUG builds.
    static func selfCheck() -> Bool {
        func f(_ id: Int, _ status: String, home: Int = 1, away: Int = 2) -> WatchFixture {
            WatchFixture(fixtureId: id, round: nil, kickoff: nil, status: status, elapsed: nil, homeApiId: home,
                         awayApiId: away, homeName: "A", awayName: "B", homeGoals: nil, awayGoals: nil, line: nil)
        }
        var ids: [Int] = []
        for id in 1...6 { ids = toggling(id, in: ids).1 }
        let capHolds = toggling(7, in: ids) == (.full, ids) && toggling(3, in: ids).0 == .off
            && toggling(3, in: ids).1 == [1, 2, 4, 5, 6]
        let night = [f(1, "NS"), f(2, "2H"), f(3, "FT"), f(4, "PEN"), f(5, "HT", home: 42), f(6, "PST")]
        let pruneHolds = pruned([1, 2, 3, 4, 5, 6, 99], fixtures: night, followed: [42]) == [1, 2]
        let followHolds = !canBell(f(8, "NS", away: 42), followed: [42]) && canBell(f(8, "NS"), followed: [42])
            && canBell(f(9, "XYZ"), followed: [])
        let json = """
        [{"fixture_id":1,"kickoff_time":"2027-01-19T20:00:00+00:00","status":"NS","home_api_id":505,
          "away_api_id":541,"home_name":"Inter","away_name":"Real Madrid","home_goals":null,"away_goals":null,
          "line":null,"round":"League Stage - 7"},
         {"fixture_id":2,"kickoff_time":"2027-01-19T17:45:00.123+00:00","status":"WEIRD","elapsed":null,
          "home_api_id":1,"away_api_id":2,"home_name":"X","away_name":"Y","line":"  "}]
        """
        let rows = (try? JSONDecoder().decode([WatchFixture].self, from: Data(json.utf8))) ?? []
        let decodeHolds = rows.count == 2 && rows[0].kickoff != nil && rows[0].line == nil && !rows[0].hasScore
            && rows[1].kickoff != nil && rows[1].phase == .upcoming && rows[1].line == nil
        let t0 = Date(timeIntervalSince1970: 1_800_000_000)
        func k(_ status: String, _ min: Double) -> WatchFixture {
            WatchFixture(fixtureId: 1, round: nil, kickoff: t0.addingTimeInterval(min * 60), status: status, elapsed: nil,
                         homeApiId: 1, awayApiId: 2, homeName: "A", awayName: "B", homeGoals: nil, awayGoals: nil, line: nil)
        }
        let lookHolds = WatchFixture.nextLook([k("FT", -120), k("NS", 90), k("NS", 30)], now: t0) == 1800
            && WatchFixture.nextLook([k("NS", 0.5)], now: t0) == 60
            && WatchFixture.nextLook([k("2H", -60), k("NS", 90)], now: t0) == 60
            && WatchFixture.nextLook([k("NS", -1)], now: t0) == 60
            && WatchFixture.nextLook([k("FT", -120), k("PST", 30)], now: t0) == nil
        let roundHolds = WatchFixture.shownRound("League Stage - 7") == nil && WatchFixture.shownRound(nil) == nil
            && WatchFixture.shownRound("Round of 16") == "Round of 16"
        return capHolds && pruneHolds && followHolds && decodeHolds && lookHolds && roundHolds
    }
}
#endif
