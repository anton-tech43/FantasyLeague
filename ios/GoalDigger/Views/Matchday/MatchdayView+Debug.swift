import SwiftUI

// MARK: - Screenshot harness

#if DEBUG
extension LastMatchCard {
    /// `-gdLastMatch late|crush|bore|unlucky|comeback`: the mockup's four
    /// games and an away comeback with a penalty and an own goal, so
    /// After can be checked before match-watcher has written a real card.
    static var debugSample: LastMatchCard? {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-gdLastMatch"), i + 1 < args.count else { return nil }
        let iso = ISO8601DateFormatter()
        let finished = iso.string(from: Date.gdNow.addingTimeInterval(-2 * 3600))
        let kickoff = iso.string(from: Date.gdNow.addingTimeInterval(-4 * 3600))
        let expires = iso.string(from: Date.gdNow.addingTimeInterval(7 * 86_400))
        func card(_ gf: Int, _ ga: Int, _ state: TeamPostMatchCard.TeamPostMatchState, _ verdict: String, _ tp: String,
                  _ goals: [Goal], _ numbers: [(String, String)], venue: String = "home") -> LastMatchCard {
            LastMatchCard(fixtureId: 9_000_000 + gf * 10 + ga, kickoff: kickoff, finishedAt: finished, competition: nil,
                          opponent: "Leeds", venue: venue, teamScore: gf, oppScore: ga, state: state,
                          verdict: verdict, talkingPoint: tp, goals: goals,
                          numbers: numbers.map { Number(value: $0.0, caption: $0.1) }, expiresAt: expires)
        }
        func g(_ p: String, _ n: Int, _ m: String, _ s: String, _ l: String) -> Goal {
            Goal(player: p, apiPlayerId: nil, number: n, minute: m, score: s, line: l)
        }
        switch args[i + 1] {
        case "comeback":
            return card(3, 2, .win, "Two down at half-time, and won it in stoppage time.", "Two down and they still won it. That's the one he'll talk about all week.",
                        [Goal(ours: false, team: "Leeds", player: "Dominic Calvert-Lewin", apiPlayerId: nil, number: 9,
                              minute: "14'", score: "1–0 Leeds", line: "The opener."),
                         Goal(ours: false, team: "Leeds", player: "Own goal", apiPlayerId: nil, number: nil,
                              minute: "38'", score: "2–0 Leeds", line: "Gabriel put it in his own net."),
                         g("Bukayo Saka", 7, "56'", "1–2 Arsenal", "Scored from the penalty spot."),
                         g("Kai Havertz", 29, "71'", "2–2 Arsenal", "The equaliser."),
                         g("Gabriel Martinelli", 11, "90+2'", "3–2 Arsenal", "Put them back in front.")],
                        [("90+2'", "when the winner went in."), ("0–2", "at half-time."), ("14–7", "shots. Arsenal had all of the second half.")],
                        venue: "away")
        case "crush":
            return card(4, 0, .win, "Over long before the end. Leeds never had a shot on target.", "They made that look easy.",
                        [g("Bukayo Saka", 7, "12'", "1–0 Arsenal", "A tap-in after Leeds lost it at the back."),
                         g("Declan Rice", 41, "33'", "2–0 Arsenal", "His 3rd goal of the season."),
                         g("Kai Havertz", 29, "41'", "3–0 Arsenal", "Ran through on his own and slotted it in."),
                         g("Gabriel Martinelli", 11, "77'", "4–0 Arsenal", "On as a sub, scored with his first touch.")],
                        [("0", "Leeds shots on target. In the whole game."), ("3–0", "at half-time. The second half was a formality."), ("17–4", "shots. Arsenal were all over them.")])
        case "bore":
            return card(0, 0, .draw, "Ninety minutes, 2 shots on target between them.", "Not one for the highlights, was it?", [],
                        [("68%", "possession, and nothing to show for it."), ("8–5", "shots. Not much in it."), ("1–1", "shots on target.")])
        case "unlucky":
            return card(0, 1, .loss, "Arsenal had the chances, Leeds had the goal.", "You can't fault the effort. It just wouldn't go in.",
                        [Goal(ours: false, team: "Leeds", player: "Dominic Calvert-Lewin", apiPlayerId: nil, number: 9,
                              minute: "71'", score: "1–0 Leeds", line: "His 5th goal of the season.")],
                        [("21–5", "shots. One of those nights."), ("2.4", "expected goals for Arsenal. On a normal night, that's 2 goals."), ("71%", "possession, and nothing to show for it.")])
        default:
            return card(2, 1, .win, "Won it in the 88th minute after Leeds had more of the chances.", "That was closer than it should have been.",
                        [g("Kai Havertz", 29, "23'", "1–0 Arsenal", "His 3rd goal of the season."),
                         Goal(ours: false, team: "Leeds", player: "Dominic Calvert-Lewin", apiPlayerId: nil, number: 9,
                              minute: "61'", score: "1–1 Leeds", line: "The equaliser."),
                         g("Bukayo Saka", 7, "88'", "2–1 Arsenal", "Curled in from outside the box.")],
                        [("88'", "when the winner went in."), ("6–9", "shots. Leeds had more of it, Arsenal had the goals."), ("2–1", "shots on target.")])
        }
    }
}
#endif
