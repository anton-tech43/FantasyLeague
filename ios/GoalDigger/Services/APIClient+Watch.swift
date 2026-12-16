import Foundation

/// Champions League night (migration 175, docs/CL_NIGHT_DESIGN.md §4-5).
extension APIClient {
    /// Tonight's matches: from five hours ago to the end of the London day,
    /// in kick-off order. Columns named, because anon may not `select=*`.
    func fetchWatchFixtures(now: Date = Date()) async throws -> [WatchFixture] {
        let (from, to) = WatchFixture.window(now: now)
        let iso = ISO8601DateFormatter()  // "Z", never a "+" the query would have to escape
        let data = try await rawGET(path: "watch_fixtures", queryItems: [
            URLQueryItem(name: "select", value: WatchFixture.columns),
            URLQueryItem(name: "league_id", value: "eq.2"),
            URLQueryItem(name: "kickoff_time", value: "gte.\(iso.string(from: from))"),
            URLQueryItem(name: "kickoff_time", value: "lte.\(iso.string(from: to))"),
            URLQueryItem(name: "order", value: "kickoff_time.asc,fixture_id.asc"),
        ])
        return try JSONDecoder().decode([Lossy].self, from: data).compactMap(\.value)
    }

    /// The bells: replaces this phone's whole set (`save_watch_fixtures`).
    /// Same shape and same reason as `saveMatchCalls`: a SECURITY DEFINER RPC
    /// on the row her token already has. The server keeps at most six and
    /// silently drops ids that are unknown or over; an unregistered token is
    /// "unknown device" (a 400), which the caller retries after registration.
    func saveWatchFixtures(token: String, fixtureIds: [Int]) async throws {
        struct Body: Encodable {
            let p_apns_token: String
            let p_fixture_ids: [Int]
        }
        // ponytail: APIClient's makeRequest, base URL and key are private and
        // APIClient.swift may not grow, so the POST is built here from the
        // same two Info.plist keys. Upgrade: make makeRequest/requireBaseURL/
        // validateResponse internal (no new lines) and use them instead.
        let info = Bundle.main.infoDictionary
        guard let host = info?["SUPABASE_HOST"] as? String, !host.isEmpty, !host.contains("YOUR_PROJECT"),
              let key = info?["SUPABASE_ANON_KEY"] as? String, !key.isEmpty, !key.contains("YOUR_ANON_KEY"),
              let url = URL(string: "https://\(host)/rest/v1/rpc/save_watch_fixtures") else { throw APIError.notConfigured }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue(key, forHTTPHeaderField: "apikey")
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(Body(p_apns_token: token, p_fixture_ids: Array(fixtureIds.prefix(WatchBells.cap))))
        let (_, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw APIError.invalidResponse }
        guard (200...299).contains(http.statusCode) else { throw APIError.httpError(http.statusCode) }
    }

    /// One bad row is skipped, never the whole night.
    private struct Lossy: Decodable {
        let value: WatchFixture?
        init(from decoder: Decoder) throws { value = try? WatchFixture(from: decoder) }
    }
}
