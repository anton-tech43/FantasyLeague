import SwiftUI

#if DEBUG
/// Where the landing screen's two cards ended up, keyed by name. Only ever
/// filled while `-gdLingoFrames` is on.
struct LingoFramePreference: PreferenceKey {
    static var defaultValue: [String: CGRect] { [:] }
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) {
        value.merge(nextValue()) { _, new in new }
    }
}

extension View {
    /// Report this view's frame under `name`, and nothing at all unless
    /// `-gdLingoFrames` is on: a GeometryReader behind every card is a layout
    /// pass nobody asked for.
    func lingoFrame(_ name: String) -> some View {
        guard ProcessInfo.processInfo.arguments.contains("-gdLingoFrames") else {
            return AnyView(self)
        }
        return AnyView(background(GeometryReader { geo in
            Color.clear.preference(key: LingoFramePreference.self,
                                   value: [name: geo.frame(in: .named(LingoView.frameSpace))])
        }))
    }
}
#endif
