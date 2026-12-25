import SwiftUI

/// The slip: the lines she saved for the game, at the top of Say This's "Your
/// lines", under the game they are for, with nothing to change there.
///
/// The offer that filled a slip in left Matchday › Before on 2026-12-25, so
/// this only draws one saved by an earlier build, until that game is played.
struct LingoCallsView: View {
    let calls: [LingoCall]
    @Bindable var store: MyTurnStore
    /// This weekend: ties the stored slip to the game ahead.
    let context: MatchContext
    @Environment(AppState.self) private var appState

    var body: some View {
        if let slip = store.matchCalls(for: context), let game = gameLabel {
            let mine = picks(slip)
            if !mine.isEmpty {
                VStack(alignment: .leading, spacing: Layout.cardSpacing) {
                    Text(game)
                        .font(.jakarta(14, weight: .semiBold))
                        .foregroundColor(.warmWhite.opacity(0.7))
                        .padding(.horizontal, 4)
                        .accessibilityAddTraits(.isHeader)
                    ForEach(mine) { row($0) }
                }
            }
        }
    }

    /// "For Leeds, Saturday", or "For Leeds, 18 October" further out. Nil once
    /// the game has been played.
    private var gameLabel: String? {
        guard case .before(let opponent, let kickoff) = context.phase else { return nil }
        return "For \(MatchContext.shortName(opponent)), \(MatchContext.dayLabel(kickoff, now: .gdNow))"
    }

    /// The calls she picked, in band order so the card reads the same way it
    /// did when she filled it in. A line whose id has since been unpublished
    /// simply drops off: the copy that has to survive without the bundle is the
    /// one on the device row, which carries its own text.
    private func picks(_ slip: MyTurnStore.MatchCalls) -> [LingoCall] {
        let ids = Set(slip.pickedIds)
        let order = Dictionary(uniqueKeysWithValues: LingoCalls.Band.allCases.enumerated().map { ($1.rawValue, $0) })
        return slip.applying(to: calls).filter { ids.contains($0.id) && LingoCalls.usable($0) }
            .sorted { (order[$0.band ?? ""] ?? 9, $0.id) < (order[$1.band ?? ""] ?? 9, $1.id) }
    }

    /// When she gets to say it. Hand-written where the content has bothered,
    /// and read off the trigger where it has not — `moment` covers all 59, so
    /// no card ever draws a blank line where the moment should be.
    private func moment(_ call: LingoCall) -> String {
        call.situation ?? LingoCalls.moment(call.trigger)
    }

    /// One line she picked: the moment it belongs to and the words. Never
    /// tappable.
    private func row(_ call: LingoCall) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top, spacing: 8) {
                // When she gets to say it, above the line rather than under it:
                // the moment is what she picked, and the words are what she
                // gets for picking it.
                Text(moment(call))
                    .font(.jakarta(13, weight: .semiBold))
                    .foregroundColor(.textSecondaryOnCard)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Image(systemName: "checkmark.circle.fill")
                    .foregroundColor(.hotRose)
                    .accessibilityHidden(true)
            }
            Text("\u{201C}\(appState.personalise(call.line))\u{201D}")
                .font(.jakarta(16, weight: .medium))
                .foregroundColor(.textPrimaryOnCard)
                .multilineTextAlignment(.leading)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
            // Why it is worth calling, where the content has written one.
            if let cue = call.cue {
                Text(appState.personalise(cue))
                    .font(.jakarta(13, weight: .regular))
                    .foregroundColor(.textSecondaryOnCard)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.hotRose.opacity(0.18))
        .background(Color.cardBackground)
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.hotRose, lineWidth: 1.5))
        .cornerRadius(12)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(moment(call)). \(appState.personalise(call.line))")
    }
}
