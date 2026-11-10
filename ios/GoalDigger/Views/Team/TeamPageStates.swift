import SwiftUI

/// What the club page shows instead of its tabs: the skeleton while loading,
/// the error card, the warm placeholder, and the empty-tab card.

struct TeamPageLoadingView: View {
    var body: some View {
        // Top-aligned and allowed to run off the bottom. Centred, the stack was
        // taller than the space between the bars and was clipped at both ends,
        // which cut the crest circle in half (Anton, 2026-10-27).
        VStack(spacing: 12) {
            Circle()
                .fill(Color.feedDivider)
                .frame(width: 64, height: 64)
                .shimmering()
                .clipShape(Circle())
                .padding(.top, 16)

            ForEach(0..<5, id: \.self) { _ in
                RoundedRectangle(cornerRadius: 16)
                    .fill(Color.deepMauve.opacity(0.5))
                    .shimmering()
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                    .frame(height: 120)
                    .overlay(
                        RoundedRectangle(cornerRadius: 16)
                            .stroke(Color.hotRose.opacity(0.2), lineWidth: 2)
                            .padding(1)
                    )
            }
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 0, maxHeight: .infinity, alignment: .top)
        .clipped()
        .loadingSkeleton()
    }
}

struct TeamPageErrorView: View {
    /// "Tom's" (`appState.namePossessive`).
    let namePossessive: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            Text("Couldn't load \(namePossessive) team right now.")
                .font(.jakarta(15, weight: .semiBold))
                .foregroundColor(.warmWhite)
            Button {
                retry()
            } label: {
                Text("Try again")
                    .font(.jakarta(15, weight: .semiBold))
                    .foregroundColor(.warmWhite)
                    .padding(.horizontal, 24)
                    .padding(.vertical, 10)
                    .background(Color.hotRose)
                    .cornerRadius(Layout.buttonCornerRadius)
            }
        }
        .padding(Layout.cardPadding)
        .frame(maxWidth: .infinity)
        .background(Color.deepMauve)
        .cornerRadius(Layout.cardCornerRadius)
        .overlay(
            RoundedRectangle(cornerRadius: Layout.cardCornerRadius)
                .stroke(Color.hotRose.opacity(0.3), lineWidth: 2)
                .padding(1)
        )
        .padding(.horizontal, 16)
    }
}

struct TeamPageWarmPlaceholder: View {
    let namePossessive: String

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "sportscourt")
                .font(.system(size: 32))
                .foregroundColor(.hotRose.opacity(0.6))
            Text("We're getting \(namePossessive) team ready. Check back in a moment.")
                .font(.jakarta(15, weight: .medium))
                .foregroundColor(.warmWhite.opacity(0.7))
                .multilineTextAlignment(.center)
                .padding(.horizontal, 24)
        }
        .padding(Layout.cardPadding)
        .frame(maxWidth: .infinity)
        .background(Color.deepMauve)
        .cornerRadius(Layout.cardCornerRadius)
        .overlay(
            RoundedRectangle(cornerRadius: Layout.cardCornerRadius)
                .stroke(Color.hotRose.opacity(0.3), lineWidth: 2)
                .padding(1)
        )
        .padding(.horizontal, 16)
    }
}

/// An icon and a line in a card, for a tab with nothing to list yet.
struct TeamPageEmptyState: View {
    let icon: String
    let text: String

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 28)).foregroundColor(.hotRose.opacity(0.6))
            Text(text)
                .font(.jakarta(14, weight: .regular))
                .foregroundColor(.warmWhite.opacity(0.7))
                .multilineTextAlignment(.center)
        }
        .padding(Layout.cardPadding)
        .frame(maxWidth: .infinity)
        .background(Color.deepMauve)
        .cornerRadius(Layout.cardCornerRadius)
        .overlay(
            RoundedRectangle(cornerRadius: Layout.cardCornerRadius)
                .stroke(Color.hotRose.opacity(0.3), lineWidth: 2)
                .padding(1)
        )
    }
}
