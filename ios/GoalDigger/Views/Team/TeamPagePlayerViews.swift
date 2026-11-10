import SwiftUI

/// Player pictures and the carousel arrow, as the club page uses them.

/// Circular player headshot mirroring the onboarding flow's
/// `MeetTeamView.playerAvatar`, shrunk to row-height (default 36pt).
/// Image source is the API-Football CDN URL stored on
/// `TopPlayer.photoURL`; falls back to hot-rose-tinted initials when
/// the URL is missing or the AsyncImage load fails. `URLCache.shared`
/// (configured in AppDelegate.swift) gives us a free disk cache so
/// re-renders are instant after first view.
struct TeamPlayerAvatar: View {
    let player: TopPlayer
    let size: CGFloat

    var body: some View {
        ZStack {
            Circle().fill(Color.hotRose.opacity(0.15))
            if let urlString = player.photoURL, let url = URL(string: urlString) {
                AsyncImage(url: url) { phase in
                    switch phase {
                    case .success(let image):
                        image.resizable().scaledToFill()
                    default:
                        fallback
                    }
                }
            } else {
                fallback
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
    }

    private var fallback: some View {
        let initials = player.name
            .split(separator: " ")
            .prefix(2)
            .compactMap { $0.first.map(String.init) }
            .joined()
            .uppercased()
        return Text(initials)
            .font(.jakarta(size * 0.4, weight: .bold))
            .foregroundColor(.hotRose)
    }
}

/// His black-and-white portrait big when we have the asset, otherwise the
/// round avatar.
struct TeamPlayerPortrait: View {
    let teamId: String
    let player: TopPlayer

    var body: some View {
        if let asset = PlayerPortrait.asset(club: teamId, name: player.name) {
            Image(asset)
                .resizable()
                .scaledToFit().stickerFade()
                .frame(height: PlayerPortrait.height(asset, wanted: 280))
                .frame(height: 280, alignment: .bottom)
                .accessibilityHidden(true)
        } else {
            TeamPlayerAvatar(player: player, size: 160)
                .frame(height: 200)
        }
    }
}

struct TeamCarouselArrow: View {
    let symbol: String
    let enabled: Bool
    let action: () -> Void

    var body: some View {
        Button {
            withAnimation(.easeInOut(duration: 0.2)) { action() }
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: .bold))
                .foregroundColor(enabled ? .hotRose : .clear)
                .frame(width: 32, height: 64)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(symbol == "chevron.right" ? "Next player" : "Previous player")
    }
}
