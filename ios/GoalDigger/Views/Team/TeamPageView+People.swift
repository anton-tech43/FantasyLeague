import SwiftUI

/// The manager feature and the ones-to-know carousel on the Info tab.

extension TeamPageView {
    // MARK: - The manager and the ones to know, big

    /// The manager, already open: the black-and-white portrait large, the
    /// name, what he is like, and the line to drop. Nothing to tap — closed,
    /// the card was a name and a thumbnail (Anton, 2026-10-01).
    func managerFeature(_ manager: ManagerCard, portrait: String) -> some View {
        VStack(spacing: 0) {
            // Name above, portrait below, never in a ZStack: a square portrait
            // (Arteta's is 800×800) or a name that wraps put the name across
            // his face (Anton, 2026-10-26). They were two columns until the
            // portraits turned out to be wide busts: a column left Carrick
            // 190 pt of the card and he looked tiny (Anton, 2026-11-10). Rows
            // give the portrait the whole card width and the rest of the height.
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("THE MANAGER")
                        .font(.jakarta(11, weight: .semiBold)).tracking(0.5)
                        .foregroundColor(.mutedText)
                    Text(manager.name)
                        .font(.jakarta(26, weight: .bold))
                        .foregroundColor(.warmWhite)
                        .minimumScaleFactor(0.8)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding([.top, .horizontal], 16)
                .frame(maxWidth: .infinity, alignment: .topLeading)
                Image(portrait)
                    .resizable()
                    .scaledToFit().stickerFade()
                    .frame(maxWidth: .infinity, maxHeight: PlayerPortrait.height(portrait, wanted: 300),
                           alignment: .bottomTrailing)
                    // Same 16 pt inset as the name above, so he sits inside
                    // the card rather than hanging off its edge.
                    .padding([.horizontal, .bottom], 16)
                    .frame(maxHeight: .infinity, alignment: .bottom)
                    .accessibilityHidden(true)
            }
            .frame(height: 320)
            .background(Color.deepMauve)
            .clipped()

            Text(appState.personalise(manager.summary))
                .font(.jakarta(15, weight: .regular))
                .foregroundColor(.warmWhite.opacity(0.9))
                .fixedSize(horizontal: false, vertical: true)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.deepMauve)

            if let point = manager.talkingPoint {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Drop this:")
                        .font(.jakarta(13, weight: .bold))
                    Text(appState.personalise(point))
                        .font(.jakarta(14, weight: .mediumItalic))
                        .fixedSize(horizontal: false, vertical: true)
                }
                .foregroundColor(.warmWhite)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.hotRose)
            }
        }
        .cornerRadius(16)
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.hotRose.opacity(0.5), lineWidth: 2).padding(1))
        .accessibilityElement(children: .combine)
    }

    /// One of the ones to know at a time: his picture big, his number and
    /// name under it, the one-liner, and the pink strip opening his dossier.
    /// A swipe or the arrow brings the next one.
    func onesToKnowCarousel(_ onesToKnow: OnesToKnowCard) -> some View {
        let players = Array(onesToKnow.players.prefix(3))
        let index = min(onesIndex, players.count - 1)
        let player = players[index]
        let number = shirtNumber(player.name)
        return VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("ONES TO KNOW")
                        .font(.jakarta(11, weight: .semiBold)).tracking(0.5)
                        .foregroundColor(.mutedText)
                    Spacer()
                    Text("\(index + 1) of \(players.count)")
                        .font(.jakarta(12, weight: .medium))
                        .foregroundColor(.mutedText)
                }

                HStack(spacing: 8) {
                    TeamCarouselArrow(symbol: "chevron.left", enabled: index > 0) { onesIndex = index - 1 }
                    TeamPlayerPortrait(teamId: teamId, player: player)
                        .frame(maxWidth: .infinity)
                    TeamCarouselArrow(symbol: "chevron.right", enabled: index + 1 < players.count) { onesIndex = index + 1 }
                }

                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        if let number {
                            Text("\(number)")
                                .font(.jakarta(26, weight: .extraBold))
                                .foregroundColor(.hotRose)
                        }
                        Text(player.name)
                            .font(.jakarta(22, weight: .bold))
                            .foregroundColor(.warmWhite)
                    }
                    positionLine(player)
                    if let tally = tally(for: player) {
                        Text(tally)
                            .font(.jakarta(13, weight: .medium))
                            .foregroundColor(.warmWhite.opacity(0.55))
                    }
                    if let reason = TeamInjury.reason(for: player.name, in: content?.cards.injuries ?? []) {
                        Text("Out: \(reason)")
                            .font(.jakarta(12, weight: .bold))
                            .foregroundColor(.warmWhite)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                            .background(Capsule().fill(Color.hotRose))
                            .padding(.top, 2)
                    }
                    if let oneLiner = player.oneLiner {
                        Text(appState.personalise(oneLiner))
                            .font(.jakarta(15, weight: .regular))
                            .foregroundColor(.warmWhite.opacity(0.9))
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.top, 4)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .id(player.name)
                .transition(.opacity)
            }
            .padding(16)
            .background(Color.deepMauve)
            .contentShape(Rectangle())
            // Swipe left for the next one, right for the one before.
            .gesture(DragGesture(minimumDistance: 30).onEnded { drag in
                withAnimation(.easeInOut(duration: 0.2)) {
                    if drag.translation.width < -30, index + 1 < players.count { onesIndex = index + 1 }
                    if drag.translation.width > 30, index > 0 { onesIndex = index - 1 }
                }
            })

            // Opens downwards, the way every other card's pink strip does.
            // It used to put up a white sheet from nowhere (Anton,
            // 2026-10-01), and the card-wide "Your opener" read as being
            // about nobody in particular: each man has his own now, in here.
            Button {
                withAnimation(.spring(duration: 0.3)) { onesOpen.toggle() }
            } label: {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text("More about \(surnameShown(player.name))")
                            .font(.jakarta(14, weight: .semiBold))
                        Spacer()
                        Image(systemName: "chevron.down")
                            .font(.system(size: 13, weight: .semibold))
                            .rotationEffect(.degrees(onesOpen ? 180 : 0))
                    }
                    if onesOpen {
                        let card = dossier(for: player)
                        if !card.summary.isEmpty {
                            Text(appState.personalise(card.summary))
                                .font(.jakarta(14, weight: .regular))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Your opener:")
                                .font(.jakarta(13, weight: .bold))
                            Text(appState.personalise(opener(for: player)))
                                .font(.jakarta(14, weight: .mediumItalic))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(.top, 2)
                        HStack {
                            Spacer()
                            Text("Tap to close ›")
                                .font(.jakarta(11, weight: .regular))
                                .opacity(0.7)
                            Spacer()
                        }
                    }
                }
                .foregroundColor(.warmWhite)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.hotRose)
                .contentShape(Rectangle())
            }
            .accessibilityHint(onesOpen ? "Closes" : "Opens more about him and a line to say")
            .buttonStyle(.plain)
        }
        .cornerRadius(16)
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.hotRose, lineWidth: 2).padding(1))
    }

    /// His shirt number off the squad table, matched on the folded surname
    /// when one man in the squad has it, under the squad pack's rule for a
    /// number the feed gives two men (`LiveSquadPack.shirtNumber`).
    private func shirtNumber(_ name: String) -> Int? {
        LiveSquadPack.shirtNumber(named: name, team: teamId, in: squad.players)
    }

    /// "Ødegaard" out of "Martin Ødegaard" or "M. Ødegaard".
    private func surnameShown(_ name: String) -> String {
        name.split(separator: " ").last.map(String.init) ?? name
    }

    /// His squad row (this club), matched on the folded surname when one man
    /// has it.
    private func squadRow(for player: TopPlayer) -> LiveSquadPack.Player? {
        let key = PlayerPortrait.surname(player.name)
        let hits = squad.players.filter { ($0.team_id == nil || $0.team_id == teamId) && PlayerPortrait.surname($0.name) == key }
        return hits.count == 1 ? hits[0] : nil
    }

    /// "4 goals · 9 starts this season", off the players table at view time:
    /// a tally in the one-liner was a game stale (council TEAM-01-49).
    private func tally(for player: TopPlayer) -> String? {
        guard let row = squadRow(for: player), let starts = row.starts else { return nil }
        let goals = (row.goals ?? 0) > 0 ? "\(row.goals!) goal\(row.goals == 1 ? "" : "s") · " : ""
        return "\(goals)\(starts) start\(starts == 1 ? "" : "s") this season"
    }

    /// His position: the dossier's ("Right-winger") when the glossary can
    /// explain it, tappable for that; otherwise API-Football's coarse label,
    /// which called Gakpo a midfielder (council TEAM-01-48).
    @ViewBuilder
    private func positionLine(_ player: TopPlayer) -> some View {
        let key = PlayerPortrait.surname(player.name)
        let hits = playerCards.filter { key != nil && PlayerPortrait.surname($0.playerName) == key }
        let position = hits.count == 1 ? hits[0].position : ""
        let term = ([position] + position.split(whereSeparator: { $0 == " " || $0 == "-" }).suffix(1).map(String.init))
            .first { !$0.isEmpty && GlossaryService.shared.lookup($0) != nil }
        if let term {
            GlossaryButton(term: term) {
                HStack(spacing: 4) {
                    Text(position.prefix(1).uppercased() + position.dropFirst())
                    Image(systemName: "info.circle").font(.system(size: 11)).foregroundColor(.hotRose)
                }
                .font(.jakarta(13, weight: .medium))
                .foregroundColor(.warmWhite.opacity(0.55))
                .contentShape(Rectangle())
            }
        } else {
            Text(player.position.capitalized)
                .font(.jakarta(13, weight: .medium))
                .foregroundColor(.warmWhite.opacity(0.55))
        }
    }

    /// His own line to say: the squad pack's strongest fact about him this
    /// season ("Saka has three league goals already…"), the same one the
    /// quiz teaches, or the line for his position when the facts are thin.
    private func opener(for player: TopPlayer) -> String {
        let rows = squad.players.filter { $0.team_id == nil || $0.team_id == teamId }
        let row = squadRow(for: player)
        let team = Team(rawValue: teamId)
        if let row, let team {
            let played = content?.cards.standings?.entries
                .first { $0.teamIdApiFootball == team.apiFootballId || $0.teamName == team.displayName }?.played
            if let use = PlayerHooks.build(players: rows, club: team.shortName, played: played)[row.api_player_id]?.top?.use {
                return use
            }
        }
        let label = LiveClubPack.positionLabel(row?.position ?? player.position)
        return LiveClubPack.positionUse(label, short: surnameShown(player.name))
    }

    /// The dossier, matched on the folded surname when one card has it, and
    /// an empty stub when none does. A contains-match missed "M. Ødegaard"
    /// against "Martin Ødegaard", so Ødegaard and Saka had no "More about".
    private func dossier(for player: TopPlayer) -> PlayerCard {
        let key = PlayerPortrait.surname(player.name)
        let hits = playerCards.filter { key != nil && PlayerPortrait.surname($0.playerName) == key }
        return (hits.count == 1 ? hits.first : nil)
            ?? PlayerCard.stub(teamId: teamId, playerName: player.name, position: player.position)
    }

    func playerRow(player: TopPlayer, tappable: Bool) -> some View {
        HStack(alignment: .top, spacing: 12) {
            TeamPlayerAvatar(player: player, size: 36)
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(player.name)
                        .font(.jakarta(14, weight: .bold))
                        .foregroundColor(.warmWhite)
                    Text(player.position)
                        .font(.jakarta(12, weight: .regular))
                        .foregroundColor(.warmWhite.opacity(0.5))
                    Spacer()
                    if tappable {
                        Image(systemName: "chevron.right")
                            .font(.system(size: 10))
                            .foregroundColor(.warmWhite.opacity(0.5))
                    }
                }
                if let oneLiner = player.oneLiner {
                    Text(appState.personalise(oneLiner))
                        .font(.jakarta(12, weight: .regular))
                        .foregroundColor(.warmWhite.opacity(0.7))
                }
            }
        }
        .padding(.vertical, 2)
    }
}
