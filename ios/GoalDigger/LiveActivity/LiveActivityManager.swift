import Foundation
import ActivityKit

/// Owns the Live Activity lifecycle for live matches of the followed teams:
/// WC countries and, since Sept 2026, PL clubs (clubs show a short name and no
/// flag; the widget can't load crests).
///
/// Two token flows feed the backend so it can drive the activity remotely:
///   - push-to-start token (per install, iOS 17.2+): lets the backend START
///     the activity at kickoff without the app open.
///   - per-activity update token (each running activity): lets the backend
///     UPDATE/END that specific activity.
/// A foreground-start fallback covers the rare case where push-to-start hasn't
/// fired (older OS, or the install hasn't vended/registered its token yet).
///
/// Deployment target is 17.0, so all ActivityKit APIs are available; only
/// push-to-start needs the 17.2 guard.
final class LiveActivityManager {
    static let shared = LiveActivityManager()

    private var started = false
    @MainActor private var lastSync: Date?
    private static let ptsTokenKey = "liveActivityPushToStartToken"
    /// What was last registered and when. Delete My Data clears these (not
    /// the token: iOS does not re-emit an unchanged one, so clearing it left
    /// no Live Activities until the next cold launch).
    static let ptsSigKey = "liveActivityPTSRegisteredSig"
    static let ptsAtKey = "liveActivityPTSRegisteredAt"

    /// Begin observing tokens. Idempotent; call once at launch.
    func start() {
        guard !started else { return }
        started = true
        // activityUpdates reports activities created from now on. One that
        // was already running at launch (started by push while the app was
        // killed) never had its token registered, so the server could never
        // update or end it. Walk the existing ones too.
        for activity in Activity<MatchActivityAttributes>.activities { observeToken(of: activity) }
        observeUpdateTokens()
        if #available(iOS 17.2, *) { observePushToStartToken() }
    }

    // MARK: Push-to-start (iOS 17.2+)

    @available(iOS 17.2, *)
    private func observePushToStartToken() {
        Task {
            for await tokenData in Activity<MatchActivityAttributes>.pushToStartTokenUpdates {
                UserDefaults.standard.set(tokenData.gdHexString, forKey: Self.ptsTokenKey)
                await registerPushToStartIfPossible()
            }
        }
    }

    /// Re-assert the push-to-start registration. V2.2: the single PTS token
    /// carries ALL followed countries and clubs, so it triggers for whichever
    /// plays. Safe to call repeatedly — backend upserts on the token.
    ///
    /// Never before onboarding has finished: the token stream keeps running
    /// after Delete My Data, and a registration then would recreate the
    /// server row she just deleted.
    ///
    /// Skipped when the token and the clubs are what was last registered, less
    /// than a day ago: this runs on every return to the app, and each call is
    /// an upsert on live_activity_tokens (bug hunt 2026-10-27). Re-asserted
    /// daily so the server's 90-day prune never catches a live phone.
    func registerPushToStartIfPossible() async {
        guard await Self.onboarded,
              let token = UserDefaults.standard.string(forKey: Self.ptsTokenKey) else { return }
        let countries = await Self.followedCountryIds, teams = await Self.followedTeamIds
        let sig = ([token] + countries + ["|"] + teams).joined(separator: ",")
        let defaults = UserDefaults.standard
        if defaults.string(forKey: Self.ptsSigKey) == sig,
           let at = defaults.object(forKey: Self.ptsAtKey) as? Date, Date().timeIntervalSince(at) < 86_400 {
            return
        }
        do {
            try await APIClient.shared.registerLiveActivityToken(
                token, kind: "push_to_start", fixtureId: nil, countryIds: countries, teamIds: teams)
            defaults.set(sig, forKey: Self.ptsSigKey)
            defaults.set(Date(), forKey: Self.ptsAtKey)
        } catch {}
    }

    // AppState is main-thread state; these used to be read from whatever
    // thread the token Task happened to run on.
    @MainActor private static var onboarded: Bool { AppState.shared.hasCompletedOnboarding }
    @MainActor private static var followedCountryIds: [String] { AppState.shared.selectedCountries.map(\.rawValue) }
    @MainActor private static var followedTeamIds: [String] { AppState.shared.selectedTeams.map(\.rawValue) }

    // MARK: Per-activity update tokens

    private func observeUpdateTokens() {
        Task {
            for await activity in Activity<MatchActivityAttributes>.activityUpdates {
                observeToken(of: activity)
            }
        }
    }

    private func observeToken(of activity: Activity<MatchActivityAttributes>) {
        Task {
            for await tokenData in activity.pushTokenUpdates {
                await registerUpdateToken(tokenData.gdHexString, fixtureId: activity.attributes.fixtureId)
            }
        }
    }

    /// Update tokens the server has accepted this session.
    @MainActor private var registeredUpdateTokens: Set<String> = []

    /// pushTokenUpdates hands each token over once. A POST that failed (the
    /// background wake ran out, no network yet) or a token that arrived before
    /// onboarding could be read was lost for the whole match, and match-watcher
    /// can only update an activity whose token it has. syncForegroundActivity
    /// re-sends any running activity's token that never got through.
    @MainActor
    private func registerUpdateToken(_ token: String, fixtureId: Int) async {
        guard Self.onboarded, !registeredUpdateTokens.contains(token) else { return }
        do {
            try await APIClient.shared.registerLiveActivityToken(
                token, kind: "update", fixtureId: fixtureId,
                countryIds: Self.followedCountryIds, teamIds: Self.followedTeamIds)
            registeredUpdateTokens.insert(token)
        } catch {}
    }

    // MARK: Foreground-start fallback

    /// On foreground: re-assert the push-to-start registration, and if a
    /// followed team has a live match with no running activity, start one
    /// locally (which vends its update token to the backend); a running one is
    /// never touched. Then end any
    /// running activity whose match is no longer live, so a missed end push
    /// can't leave a frozen score on the Lock Screen.
    @MainActor
    func syncForegroundActivity() {
        guard Self.onboarded, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        // Every inactive→active fires this (Notification Centre, Face ID,
        // a sheet), and each run is two or three Edge calls. Once a minute
        // is plenty to notice a match start or end.
        if let last = lastSync, Date().timeIntervalSince(last) < 60 { return }
        lastSync = Date()
        Task { await registerPushToStartIfPossible() }
        for activity in Activity<MatchActivityAttributes>.activities {
            guard let token = activity.pushToken?.gdHexString else { continue }
            Task { await registerUpdateToken(token, fixtureId: activity.attributes.fixtureId) }
        }
        // Each followed team — any could be live (e.g. his Arsenal and her
        // Sweden) — then, tournament-wide, whichever World Championship match
        // is live right now, for every user. startIfMissing is keyed by
        // fixtureId, so two live matches each get their own activity and a
        // followed country's WC match is an update, not a second activity.
        // live-match-current matches on home/away id, so a club slug works the
        // same as a country slug.
        let entityIds = Self.followedCountryIds + Self.followedTeamIds
            + [FeedContext.worldChampionshipEntityId]
        Task {
            var liveFixtureIds: Set<Int> = []
            var everyAnswerIn = true
            for entityId in entityIds {
                do {
                    guard let snap = try await APIClient.shared.fetchCurrentLiveMatch(countryId: entityId),
                          snap.isLive else { continue }
                    liveFixtureIds.insert(snap.fixtureId)
                    startIfMissing(from: snap)
                } catch {
                    everyAnswerIn = false
                }
            }
            // Only on a complete set of answers: a failed fetch is not proof
            // the match ended, and ending a live activity is worse than
            // leaving one up.
            guard everyAnswerIn else { return }
            #if DEBUG
            // The -gdDemoLiveActivity fixture is never live on the server.
            liveFixtureIds.formUnion(Activity<MatchActivityAttributes>.activities
                .map(\.attributes.fixtureId).filter { $0 >= 999_000 })
            #endif
            // .stale too: an activity whose end push never arrived goes stale
            // (no update for 90 min) and was skipped here — exactly the ones
            // this cleanup exists for (Anton, 2026-10-27: they never go away).
            // A suspended or interrupted match drops out of live-match-current
            // but is not over: match-watcher keeps that activity and ends it.
            for activity in Activity<MatchActivityAttributes>.activities
            where (activity.activityState == .active || activity.activityState == .stale)
                && !liveFixtureIds.contains(activity.attributes.fixtureId)
                && !LiveMatchSnapshot.pausedLabels.contains(activity.content.state.statusLabel) {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }

    #if DEBUG
    /// Screenshot harness: `-gdDemoLiveActivity 63` starts an Arsenal v Leeds
    /// activity whose clock reads 63 minutes and then runs on its own — the
    /// only way to look at the minute without a live match and a push.
    func startDemoIfRequested() {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-gdDemoLiveActivity"), i + 1 < args.count,
              let minute = Int(args[i + 1]) else { return }
        let snap = LiveMatchSnapshot(
            fixtureId: 999_000 + minute, homeTeamId: "arsenal", awayTeamId: "leeds",
            homeName: "Arsenal", awayName: "Leeds", homeGoals: 2, awayGoals: 1,
            status: minute > 45 ? "2H" : "1H", elapsed: minute,
            clockStart: Date().timeIntervalSince1970 - Double(minute * 60),
            groupLabel: nil)
        // `-gdDemoNote "<line>"` puts a live take under the score.
        var state = snap.contentState
        if let j = args.firstIndex(of: "-gdDemoNote"), j + 1 < args.count { state.note = args[j + 1] }
        let attributes = MatchActivityAttributes(fixtureId: snap.fixtureId, homeName: "Arsenal",
                                                 awayName: "Leeds", homeFlag: "", awayFlag: "", groupLabel: nil)
        do {
            _ = try Activity.request(attributes: attributes,
                                     content: ActivityContent(state: state, staleDate: nil))
        } catch {
            print("gdDemoLiveActivity: \(error)")
        }
    }
    #endif

    /// End every running activity (Delete My Data).
    func endAll() async {
        for activity in Activity<MatchActivityAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
    }

    /// Fixtures whose unreachable activity this session already replaced.
    @MainActor private var takenOver: Set<Int> = []

    /// Starts an activity only when none runs for the fixture. A running one
    /// belongs to match-watcher's pushes: overwriting it from here erased the
    /// note (the half-time line, the shootout) and reset its stale date.
    ///
    /// Except one match-watcher cannot reach. iOS hands a push-started
    /// activity's update token to the app only after she has tapped Allow
    /// under it (Apple DTS, forums thread 825419) and only if the app can be
    /// woken (not force-quit). Liverpool v Arsenal 2026-11-01: 110 started,
    /// 37 tokens; the rest sat at 0-0 through every goal, then "No recent
    /// update". In the foreground the app can start its own, which iOS tokens
    /// straight away (docs/LIVE_ACTIVITY_PLAN.md). Ten seconds' grace for a
    /// token still on its way, once per fixture.
    @MainActor
    private func startIfMissing(from snap: LiveMatchSnapshot) {
        if let running = Activity<MatchActivityAttributes>.activities
            .first(where: { $0.attributes.fixtureId == snap.fixtureId }) {
            // A channel card never has a token and is fine; never replace it.
            guard running.pushToken == nil, running.attributes.viaChannel != true,
                  !takenOver.contains(snap.fixtureId) else { return }
            takenOver.insert(snap.fixtureId)
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(10))
                guard running.pushToken == nil, running.activityState == .active || running.activityState == .stale,
                      requestLocal(from: snap) else { return }
                await running.end(nil, dismissalPolicy: .immediate)
            }
            return
        }
        _ = requestLocal(from: snap)
    }

    /// Starts a token-pushed activity for the snapshot; false when iOS refused.
    private func requestLocal(from snap: LiveMatchSnapshot) -> Bool {
        // Stale once no update has landed for longer than a whole match with
        // extra time and penalties, so a dead activity says so instead of
        // showing a score that might be hours old.
        let content = ActivityContent(state: snap.contentState,
                                      staleDate: Date().addingTimeInterval(150 * 60))

        guard let home = Self.side(snap.homeTeamId, serverName: snap.homeName),
              let away = Self.side(snap.awayTeamId, serverName: snap.awayName) else { return false }

        let attributes = MatchActivityAttributes(
            fixtureId: snap.fixtureId,
            homeName: home.name,
            awayName: away.name,
            homeFlag: home.flag,
            awayFlag: away.flag,
            groupLabel: snap.groupLabel)

        // pushType: .token so iOS vends an update token → observeToken registers
        // it → the backend takes over live updates through to full-time.
        return (try? Activity.request(attributes: attributes, content: content, pushType: .token)) != nil
    }

    /// Display side for a country or club slug. Mirrors the backend's liveMeta:
    /// countries carry an emoji flag, clubs an empty one (the widget hides it).
    ///
    /// `serverName` wins when present. Before it existed this resolved only the
    /// compiled `Country` / `Team` enums and returned nil for anything else, so
    /// the caller's guard silently abandoned the whole activity — which is what
    /// a cup tie is: "Napoli v Arsenal", "Sunderland v Lincoln". One of the two
    /// sides is a club the app has never heard of.
    private static func side(_ id: String, serverName: String? = nil) -> (name: String, flag: String)? {
        let flag = Country(rawValue: id)?.flagEmoji ?? ""
        if let serverName, !serverName.isEmpty { return (serverName, flag) }
        if let c = Country(rawValue: id) { return (c.shortName, c.flagEmoji) }
        if let t = Team(rawValue: id) { return (t.shortName, "") }
        return nil
    }
}

private extension Data {
    var gdHexString: String { map { String(format: "%02x", $0) }.joined() }
}
