import SwiftUI

/// What sits inside the quiz's answer box: the explanation, the line to use and
/// the way to the player. Shared by the popup after she answers and by the
/// inline copy under the options when she steps back to an earlier question.
struct QuizAnswerContent: View {
    let q: MyTurnQuestion
    let correct: Bool
    @Binding var sheetPlayer: QuizPlayer?

    /// Safe subscript: remote content is validated before it is swapped in, and
    /// a live pack is built on the phone, but a bad index must cost a blank
    /// line, never a crash on every launch.
    private var right: String { q.options[safe: q.answer] ?? "" }

    /// The answer stands as its own sentence, so it keeps its own capital:
    /// "It's \(right)" read "It's The goalkeeper." (QA).
    static func verdict(_ q: MyTurnQuestion, correct: Bool) -> String {
        let bare = (q.options[safe: q.answer] ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "."))
        return correct ? "Right." : "Not that one. \(bare)."
    }

    var body: some View {
        if let asset = PlayerPortrait.assetName(q.answerImage) {
            Image(asset)
                .resizable()
                .scaledToFit().stickerFade()
                .frame(maxWidth: .infinity, maxHeight: PlayerPortrait.height(asset, wanted: 150))
                .accessibilityHidden(true)
        }
        // Most explanations open by repeating the answer; the heading has
        // already said it.
        Text(correct ? q.explanation : QuizView.droppingEcho(of: right, from: q.explanation))
            .font(.jakarta(15, weight: .regular))
            .foregroundColor(.warmWhite.opacity(0.9))
            .lineSpacing(3)
            .fixedSize(horizontal: false, vertical: true)
        // No "why" line under the answer (Anton, 2026-10-28): it told her what
        // the fact was for in words that added nothing. The data still carries
        // it; the screen does not show it.
        if let use = q.use {
            useLine(use, type: q.useType)
        }
        if let person = q.player {
            Button { sheetPlayer = person } label: {
                HStack(spacing: 6) {
                    Image(systemName: "person.crop.circle")
                        .font(.system(size: 14, weight: .semibold))
                    Text("Who he is")
                        .font(.jakarta(14, weight: .semiBold))
                }
                .foregroundColor(.hotRose)
                .padding(.vertical, 4)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Who \(person.name) is")
        }
    }

    /// The take-away: labelled with what it is for, set apart from the fact.
    /// This is the line she actually leaves the question with.
    private func useLine(_ use: String, type: QuestionUseType?) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text((type?.label ?? "Use it").uppercased())
                .font(.jakarta(10, weight: .bold))
                .tracking(1)
                .foregroundColor(.hotRose)
            Text(use)
                .font(.jakarta(15, weight: .semiBold))
                .foregroundColor(.warmWhite)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.hotRose.opacity(0.12))
        .cornerRadius(10)
        .padding(.top, 2)
    }
}
