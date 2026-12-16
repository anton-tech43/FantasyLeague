import Foundation

extension APIClient {
    /// The league-wide recap row for the week starting `weekOf` (a Monday,
    /// `WeeklyRecap.weekKey`). Nil when the routine has not written one;
    /// the caller then opens the brief as an article, as before.
    func fetchWeeklyRecap(weekOf: String) async throws -> WeeklyRecap? {
        let data = try await rawGET(path: "weekly_recaps", queryItems: [
            URLQueryItem(name: "week_of", value: "eq.\(weekOf)"),
            URLQueryItem(name: "select", value: "week_of,facts,prose"),
        ])
        return try WeeklyRecap.decoder.decode([WeeklyRecap].self, from: data).first
    }
}
