import SwiftUI

/// "The history" box on the Info tab, under The basics. Hidden when the club
/// has no file in `Resources/ClubHistory` (the caller checks `ClubHistoryStore`).
struct ClubHistoryBox: View {
    let history: ClubHistory
    @State private var isOpen = false

    var body: some View {
        Button { isOpen = true } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("THE HISTORY")
                        .font(.jakarta(11, weight: .semiBold))
                        .tracking(0.5)
                        .foregroundColor(.mutedText)
                    Text(history.teaser)
                        .font(.jakarta(15, weight: .bold))
                        .foregroundColor(.warmWhite)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundColor(.hotRose)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.deepMauve)
            .cornerRadius(16)
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.hotRose.opacity(0.5), lineWidth: 2).padding(1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("The history. \(history.teaser)")
        .accessibilityHint("Opens the club's history")
        .navigationDestination(isPresented: $isOpen) { ClubHistoryView(history: history) }
        #if DEBUG
        // Screenshot harness: -gdClubHistory lands on the page.
        .onAppear { if ProcessInfo.processInfo.arguments.contains("-gdClubHistory") { isOpen = true } }
        #endif
    }
}

/// The club's history page: story, eras, moments, legends, honours and where
/// they finished, in that order (docs/PLAN_2026-12-16.md D).
struct ClubHistoryView: View {
    let history: ClubHistory
    @State private var openMoments: Set<Int> = []
    @State private var openLegends: Set<Int> = []

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    Text("The history")
                        .font(.spartanBlack(40))
                        .foregroundColor(.warmWhite)
                        .accessibilityAddTraits(.isHeader)
                    story.id("story")
                    eras.id("eras")
                    moments.id("moments")
                    legends.id("legends")
                    honours.id("honours")
                    finishes.id("finishes")
                    Text("Checked against at least two sources, \(history.verifiedAt).")
                        .font(.jakarta(12))
                        .foregroundColor(.mutedText)
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 40)
            }
            #if DEBUG
            .onAppear { debugLanding(proxy) }
            #endif
        }
        .background(Color.appBackground.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color.appBackground, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .onAppear { Analytics.shared.log(.clubHistoryOpened, ["club": history.club]) }
    }

    // MARK: - Sections

    private var story: some View {
        section("The story") {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(history.story, id: \.self) { line in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Circle().fill(Color.hotRose).frame(width: 6, height: 6).accessibilityHidden(true)
                        bodyText(line)
                    }
                }
            }
            .padding(16)
            .card()
        }
    }

    /// A vertical timeline: a rose dot per era on one continuous line.
    private var eras: some View {
        section("Eras") {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(history.eras.enumerated()), id: \.offset) { i, era in
                    HStack(alignment: .top, spacing: 14) {
                        VStack(spacing: 0) {
                            Circle().fill(Color.hotRose).frame(width: 12, height: 12).padding(.top, 3)
                            if i < history.eras.count - 1 {
                                Rectangle().fill(Color.hotRose.opacity(0.4)).frame(width: 2).frame(maxHeight: .infinity)
                            }
                        }
                        .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(era.years)
                                .font(.jakarta(12, weight: .bold))
                                .foregroundColor(.hotRose)
                            Text(era.name)
                                .font(.jakarta(17, weight: .bold))
                                .foregroundColor(.warmWhite)
                            ForEach(era.lines, id: \.self) { bodyText($0) }
                        }
                        .padding(.bottom, 18)
                        .accessibilityElement(children: .combine)
                    }
                    .id("era-\(i)")
                }
            }
            .padding(16)
            .card()
        }
    }

    private var moments: some View {
        section("The moments") {
            VStack(spacing: 8) {
                ForEach(Array(history.moments.enumerated()), id: \.offset) { i, m in
                    DisclosureGroup(isExpanded: binding(i, in: $openMoments)) {
                        VStack(alignment: .leading, spacing: 8) {
                            ForEach(m.what, id: \.self) { bodyText($0) }
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Say this:")
                                    .font(.jakarta(13, weight: .bold))
                                Text(m.say)
                                    .font(.jakarta(14, weight: .mediumItalic))
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            .foregroundColor(.warmWhite)
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.hotRose)
                            .cornerRadius(12)
                            .accessibilityElement(children: .combine)
                        }
                        .padding(.top, 10)
                    } label: {
                        rowLabel(top: Self.displayDate(m.date), main: m.title)
                    }
                    .padding(14)
                    .card()
                    .id("moment-\(i)")
                }
            }
            .tint(.hotRose)
        }
    }

    private var legends: some View {
        section("Legends") {
            VStack(spacing: 8) {
                ForEach(Array(history.legends.enumerated()), id: \.offset) { i, l in
                    DisclosureGroup(isExpanded: binding(i, in: $openLegends)) {
                        bodyText(l.why)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.top, 8)
                    } label: {
                        rowLabel(top: "\(l.role), \(l.years)", main: l.name)
                    }
                    .padding(14)
                    .card()
                    .id("legend-\(i)")
                }
            }
            .tint(.hotRose)
        }
    }

    /// Big numbers, the years under each.
    private var honours: some View {
        section("Honours") {
            VStack(spacing: 8) {
                ForEach(history.honours, id: \.competition) { h in
                    HStack(alignment: .top, spacing: 14) {
                        Text("\(h.count)")
                            .font(.spartanBlack(44))
                            .foregroundColor(.hotRose)
                            .frame(minWidth: 56, alignment: .leading)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(h.competition)
                                .font(.jakarta(16, weight: .bold))
                                .foregroundColor(.warmWhite)
                            Text(h.years.joined(separator: ", "))
                                .font(.jakarta(12))
                                .foregroundColor(.warmWhite.opacity(0.7))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(.top, 6)
                        Spacer(minLength: 0)
                    }
                    .padding(14)
                    .card()
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    private var finishes: some View {
        section("Where they finished") {
            VStack(spacing: 0) {
                ForEach(Array(history.finishes.enumerated()), id: \.offset) { i, f in
                    HStack {
                        Text(f.season)
                            .font(.jakarta(15))
                            .foregroundColor(.warmWhite.opacity(0.8))
                        Spacer()
                        Text(f.position == 1 ? "Champions" : Self.ordinal(f.position))
                            .font(.jakarta(15, weight: .bold))
                            .foregroundColor(f.position == 1 ? .hotRose : .warmWhite)
                    }
                    .padding(.vertical, 10)
                    .accessibilityElement(children: .combine)
                    if i < history.finishes.count - 1 { Divider().overlay(Color.feedDivider) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
            .card()
        }
    }

    // MARK: - Pieces

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title.uppercased())
                .font(.sectionHeader)
                .tracking(1)
                .foregroundColor(.mutedText)
                .accessibilityAddTraits(.isHeader)
            content()
        }
    }

    private func bodyText(_ text: String) -> some View {
        Text(text)
            .font(.jakarta(14))
            .foregroundColor(.warmWhite.opacity(0.9))
            .fixedSize(horizontal: false, vertical: true)
    }

    private func rowLabel(top: String, main: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(top)
                .font(.jakarta(12, weight: .semiBold))
                .foregroundColor(.mutedText)
            Text(main)
                .font(.jakarta(16, weight: .bold))
                .foregroundColor(.warmWhite)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func binding(_ i: Int, in set: Binding<Set<Int>>) -> Binding<Bool> {
        Binding(
            get: { set.wrappedValue.contains(i) },
            set: { open in withAnimation(.spring(duration: 0.3)) { if open { set.wrappedValue.insert(i) } else { set.wrappedValue.remove(i) } } }
        )
    }

    /// "1989-05-26" → "26 May 1989".
    static func displayDate(_ iso: String) -> String {
        let p = iso.split(separator: "-").compactMap { Int($0) }
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        guard p.count == 3, (1...12).contains(p[1]) else { return iso }
        return "\(p[2]) \(months[p[1] - 1]) \(p[0])"
    }

    static func ordinal(_ n: Int) -> String {
        let suffix = (11...13).contains(n % 100) ? "th" : [1: "st", 2: "nd", 3: "rd"][n % 10] ?? "th"
        return "\(n)\(suffix)"
    }

    #if DEBUG
    /// Screenshot harness: `-gdClubHistoryOpen moment-2,legend-0` opens rows,
    /// `-gdClubHistoryScrollTo eras|moments|legends|honours|finishes` (or
    /// `era-N`, `moment-N`, `legend-N`) scrolls.
    private func debugLanding(_ proxy: ScrollViewProxy) {
        let args = ProcessInfo.processInfo.arguments
        func value(_ flag: String) -> String? {
            args.firstIndex(of: flag).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
        }
        for item in (value("-gdClubHistoryOpen") ?? "").split(separator: ",") {
            let parts = item.split(separator: "-")
            guard parts.count == 2, let n = Int(parts[1]) else { continue }
            if parts[0] == "moment" { openMoments.insert(n) } else if parts[0] == "legend" { openLegends.insert(n) }
        }
        if let target = value("-gdClubHistoryScrollTo") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { proxy.scrollTo(target, anchor: .top) }
        }
    }
    #endif
}

private extension View {
    /// The dark card of the club page: mauve, rounded, a soft rose frame.
    func card() -> some View {
        background(Color.deepMauve)
            .cornerRadius(16)
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.hotRose.opacity(0.5), lineWidth: 2).padding(1))
    }
}
