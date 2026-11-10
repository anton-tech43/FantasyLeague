import SwiftUI

/// The league table card on the Table tab: header, one row per club, the
/// followed club's row in rose. Takes values only; the page decides which
/// table to show.
struct TeamStandingsTable: View {
    let entries: [StandingsEntry]
    /// The followed club's API-Football id, used to match its row precisely
    /// (the previous bidirectional-contains match was wrong for cases like
    /// "Manchester United" vs "Manchester City" — both contain "Manchester").
    let userApiFootballId: Int?
    /// Falls back to a name-equality check if the entry has no API id.
    let userName: String

    var body: some View {
        // Resolve the user's row index once per render rather than calling
        // isUserTeam() inside the ForEach (which would do a string lookup
        // for every entry; for a 20-row PL table that's 20 ops per body
        // recomputation).
        let userIdx = entries.firstIndex { isUserTeam($0) }
        VStack(spacing: 0) {
            header
            ForEach(Array(entries.enumerated()), id: \.element.id) { idx, entry in
                row(entry, isUser: idx == userIdx)
                if entry.id != entries.last?.id {
                    Divider().background(Color.warmWhite.opacity(0.08))
                }
            }
        }
        .padding(.vertical, 8)
        .background(Color.deepMauve)
        .cornerRadius(Layout.cardCornerRadius)
        .overlay(
            RoundedRectangle(cornerRadius: Layout.cardCornerRadius)
                .stroke(Color.hotRose.opacity(0.2), lineWidth: 1)
        )
    }

    private var header: some View {
        HStack {
            Text("#").frame(width: 24, alignment: .leading)
            Text("TEAM").frame(maxWidth: .infinity, alignment: .leading)
            Text("P").frame(width: 28, alignment: .trailing)
            Text("GD").frame(width: 40, alignment: .trailing)
            Text("PTS").frame(width: 36, alignment: .trailing)
        }
        .font(.sectionHeader).tracking(1)
        .foregroundColor(.mutedText)
        .padding(.horizontal, 14)
        .padding(.bottom, 6)
    }

    @ViewBuilder
    private func row(_ e: StandingsEntry, isUser: Bool) -> some View {
        HStack {
            Text("\(e.rank)")
                .font(.jakarta(13, weight: .regular))
                .frame(width: 24, alignment: .leading)
            HStack(spacing: 8) {
                TeamCrestView(
                    url: e.teamIdApiFootball.flatMap { URL(string: "https://media.api-sports.io/football/teams/\($0).png") },
                    size: 20
                )
                Text(e.teamName)
                    .font(.jakarta(14, weight: isUser ? .bold : .regular))
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text("\(e.played)").frame(width: 28, alignment: .trailing)
                .font(.jakarta(13, weight: .regular))
            Text(formatGd(e.gd)).frame(width: 40, alignment: .trailing)
                .font(.jakarta(13, weight: .regular))
            Text("\(e.points)").frame(width: 36, alignment: .trailing)
                .font(.jakarta(13, weight: isUser ? .bold : .semiBold))
        }
        .foregroundColor(.warmWhite)
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(isUser ? Color.hotRose.opacity(0.12) : Color.clear)
    }

    private func isUserTeam(_ e: StandingsEntry) -> Bool {
        if let mine = userApiFootballId, let theirs = e.teamIdApiFootball {
            return mine == theirs
        }
        // No id on this entry — last-ditch exact-name fallback. Avoid
        // substring matching to prevent false positives on "Manchester *".
        return e.teamName.lowercased() == userName.lowercased()
    }

    private func formatGd(_ gd: Int) -> String {
        gd > 0 ? "+\(gd)" : "\(gd)"
    }
}
