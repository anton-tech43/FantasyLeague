import SwiftUI

/// "Likely loss", "Could go either way", "Likely win": the pre-game verdict
/// (`next_fixture.favorite`) as a small rose capsule, on the club page's
/// Coming-up card and Matchday › Before.
struct FavoriteChip: View {
    let label: String

    var body: some View {
        Text(label)
            .font(.jakarta(11, weight: .bold))
            .foregroundColor(.hotRose)
            .lineLimit(1)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Capsule().fill(Color.hotRose.opacity(0.12)))
    }
}

/// "Out: hamstring": a player on the injury list, on the club page's ones to
/// know and on the "Get to know" lesson.
struct OutChip: View {
    let reason: String

    var body: some View {
        Text("Out: \(reason)")
            .font(.jakarta(12, weight: .bold))
            .foregroundColor(.warmWhite)
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(Capsule().fill(Color.hotRose))
            .padding(.top, 2)
    }
}
