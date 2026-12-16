import Foundation
import UserNotifications
import UIKit

class NotificationService {
    static let shared = NotificationService()

    func requestPermission() async -> Bool {
        do {
            let granted = try await UNUserNotificationCenter.current()
                .requestAuthorization(options: [.alert, .sound, .badge])
            if granted {
                await MainActor.run { UIApplication.shared.registerForRemoteNotifications() }
            }
            return granted
        } catch {
            return false
        }
    }

    @MainActor
    func handleTokenRegistration(_ token: String) {
        // iOS reissues the same APNs token across cold starts unless the app
        // is reinstalled or the user resets their device. Re-POSTing on every
        // launch is wasted bandwidth and creates log noise. Compare against
        // the stored value first; only re-POST when the token changed OR
        // when a previous POST failed (apnsTokenRegistered flag is unset).
        let previous = UserDefaults.standard.string(forKey: "apnsToken")
        let alreadyRegistered = UserDefaults.standard.bool(forKey: "apnsTokenRegistered")
        let unchanged = previous == token
        UserDefaults.standard.set(token, forKey: "apnsToken")

        // V2.2: a device may follow up to 2 clubs + 2 countries (all equal).
        // At least one entity is sufficient to register.
        let teamIds = AppState.shared.selectedTeams.map(\.rawValue)
        let countryIds = AppState.shared.selectedCountries.map(\.rawValue)
        guard !teamIds.isEmpty || !countryIds.isEmpty else { return }

        // During onboarding, OnboardingFlow.completeOnboarding() owns the
        // canonical registerToken POST — it has the final tier/team/country
        // in hand. APNs can deliver the token any time between the prompt
        // grant and the flow's end, so a naive auto-register here would
        // POST with default tier=2 and create a stale row. The token is
        // still persisted above so completeOnboarding can pick it up.
        // Re-issues AFTER onboarding flow through normally.
        guard AppState.shared.hasCompletedOnboarding else { return }
        let tier = AppState.shared.selectedTier

        // Re-register when the APNs token changed OR the followed scope
        // (countries | teams | tier) changed since the last successful POST.
        // Without the scope check, changing a follow never updated the backend
        // (the token value is unchanged), so pushes kept targeting the old set
        // until a reinstall. Sorted so order-only changes don't force a re-POST.
        // The timezone is part of the scope because registerToken sends it
        // (p_timezone): a trip abroad has to reach the server too.
        let scope = "\(countryIds.sorted().joined(separator: ","))" +
            "|\(teamIds.sorted().joined(separator: ","))|\(tier)|\(TimeZone.current.identifier)"
        let lastScope = UserDefaults.standard.string(forKey: "lastRegisteredScope")
        // While a POST is in flight, lastScope is not yet what the server will
        // hold, so the guard cannot be trusted: queue unconditionally.
        if unchanged && alreadyRegistered && scope == lastScope && !registrations.isBusy { return }
        // One registration at a time, newest last (bug hunt 2026-11-03 I-C2):
        // two quick follow changes fired two parallel upserts that could land
        // out of order, leaving the server on the older follow set while
        // lastRegisteredScope named the newer one, so no later launch fixed it.
        registrations.run {
            do {
                try await APIClient.shared.registerToken(
                    token,
                    teamIds: teamIds,
                    countryIds: countryIds,
                    tier: tier
                )
                UserDefaults.standard.set(true, forKey: "apnsTokenRegistered")
                UserDefaults.standard.set(scope, forKey: "lastRegisteredScope")
                WatchBells.shared.resendAfterRegistration()  // a new token's row has no bells yet
            } catch {
                // Clear the flag, it may still be true from an older token. The
                // new token is already stored, so leaving it true made the guard
                // above return early on every later call: a permanent black hole.
                UserDefaults.standard.set(false, forKey: "apnsTokenRegistered")
                #if DEBUG
                print("⚠️ registerToken failed: \(error)")
                #endif
            }
        }
    }

    private let registrations = LatestOnlyQueue()

    /// Re-register the stored APNs token after the followed country/team changes
    /// (e.g. the Settings country picker), so device_tokens.country_id updates
    /// immediately instead of waiting for the next launch. No-op if no token yet.
    @MainActor
    func reregisterForFollowChange() {
        guard let token = UserDefaults.standard.string(forKey: "apnsToken"), !token.isEmpty else { return }
        handleTokenRegistration(token)
    }

    /// ONB-3: if onboarding finished but no APNs token is stored yet (delivery
    /// can lag the permission grant by seconds), re-ask iOS to vend it so the
    /// device registers THIS session instead of going push-silent until the next
    /// launch. When the token lands, AppDelegate -> handleTokenRegistration POSTs
    /// it (the hasCompletedOnboarding guard now passes). No-op if a token exists
    /// or notifications aren't authorized.
    func redriveTokenIfNeeded() {
        let hasToken = !(UserDefaults.standard.string(forKey: "apnsToken") ?? "").isEmpty
        guard !hasToken else { return }
        Task {
            let status = await checkNotificationStatus()
            guard status == .authorized || status == .provisional else { return }
            await MainActor.run { UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    func checkNotificationStatus() async -> UNAuthorizationStatus {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        logPermissionChange(settings.authorizationStatus)
        return settings.authorizationStatus
    }

    /// notification_permission_changed: compared with the status last seen,
    /// so a refusal weeks later (in iOS Settings) is caught on the next check.
    /// The first sighting is the baseline, not a change.
    private func logPermissionChange(_ status: UNAuthorizationStatus) {
        let now = status == .authorized || status == .provisional || status == .ephemeral ? "granted"
            : status == .denied ? "denied" : "not_determined"
        let key = "analyticsNotificationStatus"
        let before = UserDefaults.standard.string(forKey: key)
        UserDefaults.standard.set(now, forKey: key)
        guard let before, before != now, now != "not_determined" else { return }
        Task { @MainActor in Analytics.shared.log(.notificationPermissionChanged, ["from": before, "to": now]) }
    }
}

/// Runs one job at a time. A job submitted while one runs replaces any job
/// already waiting, so after the running one finishes only the newest runs:
/// last write wins, and writes reach the server in the order they were made.
@MainActor
final class LatestOnlyQueue {
    typealias Job = @MainActor () async -> Void
    private var running = false
    private var waiting: Job?

    nonisolated init() {}

    var isBusy: Bool { running }

    func run(_ job: @escaping Job) {
        if running { waiting = job; return }
        running = true
        Task { @MainActor in
            var next: Job? = job
            while let current = next {
                await current()
                next = waiting
                waiting = nil
            }
            running = false
        }
    }

    #if DEBUG
    /// A runs and is held; B and C arrive meanwhile. Only C may follow A, and
    /// a job submitted once the queue is idle runs on its own.
    static func selfCheck() async -> Bool {
        let queue = LatestOnlyQueue()
        var ran: [String] = []
        var gate: CheckedContinuation<Void, Never>?
        queue.run {
            ran.append("A")
            await withCheckedContinuation { gate = $0 }
        }
        queue.run { ran.append("B") }
        queue.run { ran.append("C") }
        while gate == nil { await Task.yield() }
        let heldWhileBusy = ran == ["A"] && queue.isBusy
        gate?.resume()
        while queue.isBusy { await Task.yield() }
        queue.run { ran.append("D") }
        while queue.isBusy { await Task.yield() }
        return heldWhileBusy && ran == ["A", "C", "D"]
    }
    #endif
}
