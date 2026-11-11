import SwiftUI

/// A popup over a module: a scrim that swallows taps, a verdict she cannot
/// miss, and exactly one way out.
///
/// The reveal used to be appended under the options in the same scrolling
/// column, four hundred points down, with nothing scrolling it into view — so
/// on a real card the answer, the line she can say and the Next button all
/// started at or below the fold. Above everything is the only place a reveal
/// can be.
///
/// Not a `.sheet`: a sheet is swipe-dismissible, and a swipe would leave her
/// on an answered card with dead options and no way forward. The scrim
/// deliberately does nothing when tapped, and the escape gesture does what the
/// button does rather than closing anything on its own.
///
/// Shared because the quiz has the identical problem. Nothing about it is
/// Lingo's.
struct MyTurnPopup<Content: View>: View {
    /// "Right." / "Not that one." — and where VoiceOver lands when it opens,
    /// because the popup arrives without her having moved.
    let verdict: String
    var verdictTint: Color = .warmWhite
    /// Right or wrong, as a badge before the verdict. Nil draws no badge.
    var correct: Bool? = nil
    /// The one way out, and what its button says.
    let exitLabel: String
    let exit: () -> Void
    @ViewBuilder var content: () -> Content
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Drives the expand-in. Starts false so the first frame is the unopened box.
    @State private var shown = false

    var body: some View {
        // Top-aligned, not centred: the reveal comes up where she was just
        // looking — the line and the options near the top of the round — rather
        // than dropping into the middle of the screen (Anton, "den bör starta
        // där frågan kommer"). The scrim still covers everything.
        ZStack(alignment: .top) {
            Color.black.opacity(0.6)
                .ignoresSafeArea()
                // Swallows the tap rather than passing it to the options
                // underneath, which are answered and must stay that way.
                .contentShape(Rectangle())
                .onTapGesture { }
                .accessibilityHidden(true)
                .opacity(shown ? 1 : 0)

            // Scrolls only when it does not fit: at the accessibility sizes a
            // long answer pushed Next under the tab bar and she was stuck (bug
            // hunt 2026-11-10). At the default size nothing moves.
            ScrollView {
                MyTurnAnswerBox(verdict: verdict, verdictTint: verdictTint, correct: correct,
                                exitLabel: exitLabel, exit: exit, popIn: true, content: content)
                    // Grows out of its top edge, where the question was. Reduce
                    // Motion keeps the fade and drops the scale.
                    .scaleEffect(shown || reduceMotion ? 1 : 0.85, anchor: .top)
                    .opacity(shown ? 1 : 0)
                    .padding(.horizontal, Layout.screenPadding)
                    .shadow(color: .black.opacity(0.4), radius: 24, y: 8)
                    // Clears the "My Turn" title and the module tabs so the card lands
                    // roughly where the round's line and question sit, on any device
                    // (the offset is below the chrome, not a fixed screen position).
                    .padding(.top, 96)
                    // Room to scroll Next clear of the floating tab bar.
                    .padding(.bottom, 110)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollIndicators(.hidden)
        }
        // Everything behind it is untouchable to VoiceOver as well as to her
        // thumb, and the escape gesture is the button rather than a way round
        // it.
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape, exit)
        .onAppear {
            withAnimation(reduceMotion ? .easeOut(duration: 0.2) : .spring(duration: 0.4, bounce: 0.3)) { shown = true }
        }
    }
}

/// The box itself, without the scrim: opaque deep mauve inside a solid hot-rose
/// frame, square, like the boxes on the After screen. The popup floats it; the
/// quiz's review draws it in the column, under the options, so the question
/// stays visible.
struct MyTurnAnswerBox<Content: View>: View {
    let verdict: String
    var verdictTint: Color = .warmWhite
    var correct: Bool? = nil
    /// Nil leaves out the button: the review's way on is Previous and Next.
    var exitLabel: String? = nil
    var exit: (() -> Void)? = nil
    /// The badge bounces in a beat after the box, with a haptic. Off, it is
    /// simply there.
    var popIn = false
    @ViewBuilder var content: () -> Content
    @AccessibilityFocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                if let correct { MyTurnVerdictBadge(correct: correct, popIn: popIn) }
                Text(verdict)
                    .font(.jakarta(17, weight: .bold))
                    .foregroundColor(verdictTint)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityFocused($focused)
            }

            content()

            if let exitLabel, let exit {
                Button {
                    exit()
                } label: {
                    Text(exitLabel)
                        .font(.jakarta(16, weight: .semiBold))
                        .foregroundColor(.warmWhite)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: 46)
                        .background(Color.hotRose)
                        .cornerRadius(Layout.buttonCornerRadius)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.top, 4)
                .accessibilityLabel(exitLabel)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.deepMauve)
        .overlay(Rectangle().strokeBorder(Color.hotRose, lineWidth: 4))
        // Only the popup is modal; the inline copy must not steal VoiceOver.
        .onAppear { focused = popIn }
    }
}

/// A filled circle with a tick or a cross. Green is for a right answer only
/// (Theme.swift). Said by the verdict text, so VoiceOver skips it.
private struct MyTurnVerdictBadge: View {
    let correct: Bool
    let popIn: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = false

    var body: some View {
        Image(systemName: correct ? "checkmark" : "xmark")
            .font(.system(size: 15, weight: .heavy))
            .foregroundColor(correct ? .answerRightInk : .answerWrongInk)
            .frame(width: 30, height: 30)
            .background(Circle().fill(correct ? Color.answerRight : Color.answerWrong))
            .scaleEffect(shown || reduceMotion ? 1 : 0.01)
            .opacity(shown ? 1 : 0)
            .accessibilityHidden(true)
            .task {
                guard popIn else { shown = true; return }
                // A beat after the box has opened.
                try? await Task.sleep(for: .milliseconds(250))
                guard !Task.isCancelled else { return }
                withAnimation(reduceMotion ? .easeOut(duration: 0.2) : .spring(duration: 0.45, bounce: 0.55)) { shown = true }
                UINotificationFeedbackGenerator().notificationOccurred(correct ? .success : .error)
            }
    }
}
