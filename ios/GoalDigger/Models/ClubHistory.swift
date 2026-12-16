import Foundation

/// A club's history page: `Resources/ClubHistory/<club>.json`, written by hand
/// from sources and checked by `tools/myturn/validate_club_history.py`.
/// Shown by `Views/Team/ClubHistoryView.swift` from the Info tab.
struct ClubHistory: Codable, Equatable {
    struct Era: Codable, Equatable { let years: String; let name: String; let lines: [String] }
    /// `story` is told when the row opens, then `ask` and `followUp` are the
    /// questions she asks him. `image` is a sticker in Assets.xcassets, shown
    /// only once it exists.
    struct Moment: Codable, Equatable {
        let date: String; let title: String
        let story: String; let ask: String; let followUp: String; let image: String?
    }
    /// `why` is the one-line teaser on the closed row.
    struct Legend: Codable, Equatable {
        let name: String; let years: String; let role: String; let why: String
        let story: String; let ask: String; let followUp: String; let image: String?
    }
    struct Honour: Codable, Equatable { let competition: String; let count: Int; let years: [String] }
    struct Finish: Codable, Equatable { let season: String; let position: Int }

    let club: String
    let contentVersion: String
    let verifiedAt: String
    let teaser: String
    let story: [String]
    let eras: [Era]
    let moments: [Moment]
    let legends: [Legend]
    let honours: [Honour]
    let finishes: [Finish]
    let sources: [String]

    /// The views index nothing, but an empty page behind the box would read
    /// as broken: a file without a story is treated as no file.
    var isUsable: Bool { !story.isEmpty && !teaser.isEmpty }
}

/// Loads a club's history once per launch. Nil when the club has no file,
/// and then the Info tab shows no box.
@MainActor
enum ClubHistoryStore {
    private static var loaded: [String: ClubHistory?] = [:]

    static func history(for club: String) -> ClubHistory? {
        if let hit = loaded[club] { return hit }
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        // ponytail: bundled file only. Upgrade path: a `my_turn_content` row
        // with module `club_history` (body keyed by club), downloaded by
        // `MyTurnContentService.refresh()` into Application Support/ClubHistory/
        // <club>.json; put that URL first here and keep the newer
        // content_version, as `MyTurnContentService.loadBest` does.
        let candidates = [Bundle.main.url(forResource: club, withExtension: "json", subdirectory: "ClubHistory")]
        let found = candidates.compactMap { $0 }.lazy
            .compactMap { try? decoder.decode(ClubHistory.self, from: Data(contentsOf: $0)) }
            .first { $0.isUsable }
        loaded[club] = found
        return found
    }
}
