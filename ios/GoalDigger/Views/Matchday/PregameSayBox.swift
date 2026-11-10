import SwiftUI

/// "Say this before:", the first thing on Matchday › Before. The same compact
/// box After opens with ("Say this now:"), so the game has a sentence to say on
/// the way in just as it has one on the way out.
///
/// Draws nothing for a missing or blank line (a page written before the
/// preview pass, or a fixture that is not the one Pre-game is about), so there
/// is never a gap where it would have been. The caller passes the talking point
/// of `next_fixture` only when that card is this fixture (`LingoView.opponentFixture`).
struct PregameSayBox: View {
    let talkingPoint: String?

    var body: some View {
        if let text = talkingPoint?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
            OutlinedBox(label: "Say this before:", compact: true) {
                Quote(text: text, size: 13.5)
            }
        }
    }
}
