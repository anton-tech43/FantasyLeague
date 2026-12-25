import SwiftUI

/// Matchday's one card shape (Anton's design, 2026-10-07): rounded, a share of
/// the screen so the next card shows below it, a title in League Spartan Black and
/// one or two Jakarta lines under it. The result card on After, and "Get to
/// know" on Before, with a thin arrow when it is something to press.
struct MatchdayCard: View {
    /// Before's cards: 90% of the screen (Anton, 2026-10-08). After's result
    /// card hugs its content instead (ResultCard).
    static let beforeHeight: CGFloat = 0.9
    /// Matchday's edge: the cards on both halves are the same width.
    static let edge: CGFloat = 16

    let title: String
    let text: String
    let fill: Color
    let ink: Color
    var arrow = false
    @Environment(\.dynamicTypeSize) private var typeSize

    /// The title in League Spartan Black and the Jakarta verdict under it.
    struct Words: View {
        let title: String
        let text: String
        /// The verdict's measure, for sizing it onto two rows.
        let width: CGFloat
        let arrow: Bool
        @Environment(\.dynamicTypeSize) private var typeSize

        var body: some View {
            VStack(alignment: .leading, spacing: 10) {
                Text(title)
                    .font(.spartanBlack(30))
                    .tracking(-0.045 * 30)
                    // A second row at the accessibility sizes: on one, the
                    // score read "Arsenal 2-1…" and hid who it was against
                    // (bug hunt 2026-11-03 U-C9).
                    .lineLimit(arrow || typeSize.isAccessibilitySize ? 2 : 1)
                    .minimumScaleFactor(0.7)
                    .fixedSize(horizontal: false, vertical: true)
                if !text.isEmpty {
                    Text(MatchdayCard.verdict(text, size: width > 0 ? MatchdayCard.verdictSize(text, width: width) : 18))
                        .lineSpacing(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private var arrowMark: some View {
        Image(systemName: "arrow.right")
            .font(.system(size: 28, weight: .light))
            .foregroundColor(ink)
            .padding(22)
            .accessibilityHidden(true)
    }

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                // As tall as its words, the arrow under them: in a fixed share
                // of the screen the title was cut off (UI check 2026-12-25).
                VStack(alignment: .trailing, spacing: 0) {
                    Words(title: title, text: text, width: 0, arrow: arrow)
                        .foregroundColor(ink)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding([.horizontal, .top], 18)
                    if arrow { arrowMark }
                }
            } else {
                GeometryReader { geo in
                    Words(title: title, text: text, width: geo.size.width - 36, arrow: arrow)
                        .foregroundColor(ink)
                        .padding(.horizontal, 18)
                        .frame(width: geo.size.width, height: geo.size.height, alignment: .leading)
                        .overlay(alignment: .bottomTrailing) { if arrow { arrowMark } }
                }
            }
        }
        .background(fill)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .accessibilityElement(children: .combine)
    }

    /// 18pt, stepped down half a point at a time until the verdict sits on
    /// two rows (Anton, 2026-10-07), the way the feed sizes its headline.
    static func verdictSize(_ text: String, width: CGFloat) -> CGFloat {
        for size in stride(from: 18.0, through: 12.0, by: -0.5) {
            guard let font = UIFont(name: "PlusJakartaSans-Medium", size: size) else { return 16 }
            let h = (text as NSString).boundingRect(with: CGSize(width: width, height: .greatestFiniteMagnitude),
                                                     options: [.usesLineFragmentOrigin], attributes: [.font: font], context: nil).height
            if h <= font.lineHeight * 2 + 1 { return size }
        }
        return 12
    }

    /// "88th" with its suffix raised, as in the design.
    static func verdict(_ text: String, size: CGFloat) -> AttributedString {
        var out = AttributedString(text)
        out.font = .jakarta(size, weight: .medium)
        if let r = text.range(of: #"\d+(st|nd|rd|th)\b"#, options: .regularExpression),
           let found = out.range(of: String(text[r])) {
            let suffix = out.index(found.upperBound, offsetByCharacters: -2)..<found.upperBound
            out[suffix].font = .jakarta(size * 0.6, weight: .medium)
            out[suffix].baselineOffset = size * 0.35
        }
        return out
    }
}
