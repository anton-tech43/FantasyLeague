import SwiftUI
import EventKit

@Observable
class AppState {
    /// Shared instance — used by AppDelegate and NotificationService which
    /// cannot access the SwiftUI environment. The same instance is also
    /// injected into the view hierarchy via .environment().
    static let shared = AppState()

    // Persisted — names stored LOCAL-ONLY (never sent to server)
    var herName: String {
        didSet { UserDefaults.standard.set(herName, forKey: "herName") }
    }
    var hisName: String {
        didSet { UserDefaults.standard.set(hisName, forKey: "hisName") }
    }
    /// Who the followed person is to the user. Default `.partner` (the app's
    /// primary framing); changeable in onboarding to parent / sibling / friend.
    /// Only swaps the relationship NOUN in fallback copy — the person is always
    /// referred to by their name wherever one is set, so the internal model
    /// ("his team" / hisName) is unchanged.
    var relationshipType: RelationshipType {
        didSet { UserDefaults.standard.set(relationshipType.rawValue, forKey: "relationshipType") }
    }
    /// V2.2 — a user may follow up to 2 PL clubs and up to 2 WC countries, all
    /// equal. These ARRAYS are the source of truth. `selectedTeam` /
    /// `selectedCountry` below are convenience accessors over `.first`, so the
    /// many single-entity call sites are unchanged. Persisted as rawValue
    /// string arrays; capped at 2 defensively in didSet.
    var selectedTeams: [Team] {
        didSet {
            let capped = Array(selectedTeams.prefix(2))
            if capped.count != selectedTeams.count { selectedTeams = capped; return }
            UserDefaults.standard.set(selectedTeams.map(\.rawValue), forKey: "selectedTeams")
        }
    }
    /// V2.0 World Cup support — the country/countries he (and optionally she)
    /// supports at WC 2026. New users land on the country picker first (WC is
    /// the primary onboarding context); clubs are then offered as optional.
    var selectedCountries: [Country] {
        didSet {
            let capped = Array(selectedCountries.prefix(2))
            if capped.count != selectedCountries.count { selectedCountries = capped; return }
            UserDefaults.standard.set(selectedCountries.map(\.rawValue), forKey: "selectedCountries")
        }
    }
    /// Primary PL club (first followed). SETTING it replaces the whole follow
    /// list with the single value — legacy single-select flows keep working;
    /// multi-select flows assign `selectedTeams` directly. Nil clears the list.
    var selectedTeam: Team? {
        get { selectedTeams.first }
        set { selectedTeams = newValue.map { [$0] } ?? [] }
    }
    /// Primary WC country (first followed). Same single-set semantics as
    /// `selectedTeam`.
    var selectedCountry: Country? {
        get { selectedCountries.first }
        set { selectedCountries = newValue.map { [$0] } ?? [] }
    }
    var selectedTier: Int {
        didSet { UserDefaults.standard.set(selectedTier, forKey: "selectedTier") }
    }
    var hasCompletedOnboarding: Bool {
        didSet { UserDefaults.standard.set(hasCompletedOnboarding, forKey: "hasCompletedOnboarding") }
    }
    var notificationPermissionRequested: Bool {
        didSet { UserDefaults.standard.set(notificationPermissionRequested, forKey: "notificationPermissionRequested") }
    }
    var calendarSyncEnabled: Bool {
        didSet { UserDefaults.standard.set(calendarSyncEnabled, forKey: "calendarSyncEnabled") }
    }
    /// Whether the user has dismissed the post-onboarding Season Primer screen.
    /// True after they tap either CTA on `SeasonPrimerView`, OR after a fetch
    /// failure (defensive: we never block twice on a slow/broken backend).
    /// Reset to false in `clearAllData()` so re-onboarding shows it again.
    var hasSeenSeasonPrimer: Bool {
        didSet { UserDefaults.standard.set(hasSeenSeasonPrimer, forKey: "hasSeenSeasonPrimer") }
    }
    // Navigation
    var deepLinkContentId: UUID?
    /// Transient, session-only. Set by `SeasonPrimerView` CTAs to direct the
    /// user to the right tab when `MainTabView` first appears. The "Teach me
    /// more" CTA sets this to 1 (His Team); "Take me to the news" sets 0
    /// (Feed). Consumed and cleared on `MainTabView.onAppear` so a later
    /// re-appear (e.g., scenePhase change) doesn't snap back.
    /// NOT persisted.
    var pendingTabAfterPrimer: AppTab?
    /// Set by a tap on the day-before push ("Leeds tomorrow") and by
    /// "Pre-game ›" on his team page: open Matchday on "Before". Consumed by
    /// the tab view.
    var pendingOpenPrep = false
    /// Set by a tap on a push that has no article (live, matchday, fixture):
    /// show the Feed tab, on the context the push routed to. Consumed by the
    /// tab view.
    var pendingOpenFeed = false
    /// Bumped on every push tap. The Settings sheet closes on it, or the
    /// screen the push opened sat behind it (bug hunt 2026-10-27).
    var pushTapTick = 0
    /// Set by a tap on the full-time push (`live-ft-<fixture>`): open Matchday
    /// on "After". Consumed by the tab view.
    var pendingOpenAfter = false
    /// Which Matchday section to show next, set by the two flags above on
    /// their way through the tab view. Consumed by MatchdayView.
    var requestedMatchdaySection: MatchdaySection?
    /// A view asking for another tab ("Carry on with your words" in Matchday
    /// continues in My Turn › Lingo). Consumed by the tab view.
    var requestedTab: AppTab?
    /// Set after Delete My Data has wiped this phone. Shown by RootView, since
    /// the wipe sends her back to onboarding and takes Settings (and any alert
    /// it was showing) off screen. Session-only.
    var showDataDeletedNotice = false

    // Feed context — session-only, not persisted. Resets to .team(selectedTeam) on app launch.
    var activeContext: FeedContext = .everyoneTalking
    var isContextSwitcherOpen: Bool = false

    /// The club the app is on: the one picked in the feed's switcher, else
    /// his first. Matchday and the club page follow it (council MD-01-10:
    /// Matchday stayed on club one while the club page showed club two).
    var contextTeam: Team? {
        if case .team(let t) = activeContext, selectedTeams.contains(t) { return t }
        return selectedTeam
    }

    /// The entity (club or country) the feed is showing. Quiz, live-brief,
    /// insider, and player-card fetches all key off THIS — not selectedTeam —
    /// so a country context loads country data, and a WC-only user (no club)
    /// still works. (2026-06-01)
    var feedEntityId: String? {
        switch activeContext {
        case .country(let c): return c.rawValue
        case .team(let t):    return t.rawValue
        case .everyoneTalking:
            // Club only while country following is off. A country-only device
            // sits on .everyoneTalking now, and falling back to her country
            // here kept the live-brief poller running against an entity whose
            // card can never render, and let a failed country request set
            // hasError — which shows the error screen instead of the
            // cross-team empty state.
            if let team = selectedTeam { return team.rawValue }
            return CountryFollowing.isEnabled ? selectedCountry?.rawValue : nil
        }
    }

    /// Who the followed person is to the user. Partner is the default framing;
    /// the others let someone following a parent / sibling / friend keep the
    /// app's voice without it assuming a romantic partner.
    enum RelationshipType: String, CaseIterable, Identifiable {
        case partner, parent, sibling, friend
        var id: String { rawValue }
        /// Noun used in fallback copy when no name is set ("your partner").
        var noun: String { rawValue }
        /// Title-case label for the picker.
        var label: String { rawValue.capitalized }
    }

    init() {
        self.herName = UserDefaults.standard.string(forKey: "herName") ?? ""
        self.hisName = UserDefaults.standard.string(forKey: "hisName") ?? ""
        self.relationshipType = RelationshipType(rawValue: UserDefaults.standard.string(forKey: "relationshipType") ?? "") ?? .partner
        // V2.2 multi-follow: arrays are the source of truth. Migrate the legacy
        // single keys (selectedTeam/selectedCountry) into the arrays on first
        // launch after the update so existing users keep their team + country.
        if let raw = UserDefaults.standard.stringArray(forKey: "selectedTeams") {
            self.selectedTeams = raw.compactMap { Team(rawValue: $0) }
        } else {
            self.selectedTeams = UserDefaults.standard.string(forKey: "selectedTeam")
                .flatMap { Team(rawValue: $0) }.map { [$0] } ?? []
        }
        if let raw = UserDefaults.standard.stringArray(forKey: "selectedCountries") {
            self.selectedCountries = raw.compactMap { Country(rawValue: $0) }
        } else {
            self.selectedCountries = UserDefaults.standard.string(forKey: "selectedCountry")
                .flatMap { Country(rawValue: $0) }.map { [$0] } ?? []
        }
        self.selectedTier = UserDefaults.standard.integer(forKey: "selectedTier").clamped(to: 1...3, default: 2)
        self.hasCompletedOnboarding = UserDefaults.standard.bool(forKey: "hasCompletedOnboarding")
        self.notificationPermissionRequested = UserDefaults.standard.bool(forKey: "notificationPermissionRequested")
        // Calendar access revoked in iOS Settings (iOS relaunches the app when
        // it does that): the toggle must not keep saying On over a sync that
        // can no longer run. didSet doesn't fire in init, so persist by hand.
        let calendarOn = UserDefaults.standard.bool(forKey: "calendarSyncEnabled")
            && EKEventStore.authorizationStatus(for: .event) == .fullAccess
        UserDefaults.standard.set(calendarOn, forKey: "calendarSyncEnabled")
        self.calendarSyncEnabled = calendarOn
        self.hasSeenSeasonPrimer = UserDefaults.standard.bool(forKey: "hasSeenSeasonPrimer")

        // Feed style — persisted, defaults to immersive (one full-screen card
        // per scroll position). The "lands on article" complaint earlier was
        // actually a separate auto-expand bug, now removed; the immersive feed
        // itself is the intended default.

        // Active context. Country used to take precedence — during the
        // tournament it was the primary anchor. With country following off
        // (CountryFollowing.isEnabled) the club is the only thing with a live
        // feed behind it, so it wins; .everyoneTalking when neither is set.
        //
        // A country-only device gets .everyoneTalking, not her country: the
        // country feed has produced nothing since July, so opening onto it
        // means opening onto an empty screen. This matches the repair the
        // scenePhase handler already does on every foreground.
        if CountryFollowing.isEnabled, let country = self.selectedCountry {
            self.activeContext = .country(country)
        } else if let team = self.selectedTeam {
            self.activeContext = .team(team)
        }

        #if DEBUG
        // Screenshot harness. `-gdPresetTeam arsenal` puts a fresh simulator
        // straight past onboarding and the season primer, so simctl (which
        // cannot tap) can land on any tab. Applied here, before the first body
        // evaluation, so the onboarding flow never flashes.
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "-gdPresetTeam"), i + 1 < args.count, let team = Team(rawValue: args[i + 1]) {
            self.selectedTeams = [team]
            self.activeContext = .team(team)
            self.hisName = "Tom"
            self.herName = "Sophie"
            self.selectedTier = 2
            self.hasCompletedOnboarding = true
            self.hasSeenSeasonPrimer = true
            // With `-gdOnboardingStep N`: his club chosen, onboarding still
            // running, so a later step (the calendar) shows his fixtures.
            if args.contains("-gdOnboardingStep") { self.hasCompletedOnboarding = false }
            // `-gdTier N`: a different dedication level (the Saturday quiz is T3+).
            if let j = args.firstIndex(of: "-gdTier"), j + 1 < args.count, let t = Int(args[j + 1]) { self.selectedTier = t }
        }

        // `-gdSeasonPrimer`: the opposite of the line above — leave the primer
        // UNSEEN. Since 2026-05-17 completeOnboarding() marks it seen, so the
        // only way a human reaches that screen is Delete My Data, and the only
        // way a screenshot run reaches it is this flag. A screen nothing can
        // open is a screen nobody checks; that is how it came to be four days
        // old and dark. Applied after the preset so it wins, and after the
        // UserDefaults read so a stale simulator default cannot hide it.
        if args.contains("-gdSeasonPrimer") { self.hasSeenSeasonPrimer = false }

        // `-gdPresetTeam2 liverpool`: a SECOND club, which is the only shape in
        // which the club switcher and the two-club follow arrays are exercised.
        // A single-club preset cannot reproduce anything about switching.
        if let i = args.firstIndex(of: "-gdPresetTeam2"), i + 1 < args.count,
           let t2 = Team(rawValue: args[i + 1]), !self.selectedTeams.contains(t2) {
            self.selectedTeams.append(t2)
            // With `-gdOnTeam2`, the switcher starts on it (Matchday and the
            // club page follow the switcher).
            if args.contains("-gdOnTeam2") { self.activeContext = .team(t2) }
        }
        // `-gdPresetCountry netherlands` adds a country follow on top, which
        // is the only way to reproduce the ten club+country devices and the
        // one country-only device that exist in production — onboarding has
        // not offered the choice since September, so a fresh simulator can
        // never get into that state by itself. Pass it WITHOUT -gdPresetTeam
        // to reproduce the country-only user.
        if let i = args.firstIndex(of: "-gdPresetCountry"), i + 1 < args.count,
           let country = Country(rawValue: args[i + 1]) {
            self.selectedCountries = [country]
            self.hisName = "Tom"
            self.herName = "Sophie"
            self.selectedTier = 2
            self.hasCompletedOnboarding = true
            self.hasSeenSeasonPrimer = true
            if CountryFollowing.isEnabled {
                self.activeContext = .country(country)
            } else if let team = self.selectedTeams.first {
                self.activeContext = .team(team)
            }
        }
        #endif
    }

    /// Replace [his name] and [her name] placeholders in server-generated content at display time.
    /// Handles lowercase, capitalised (sentence-start), and possessive variants.
    /// Also strips em dashes for cleaner copy.
    ///
    /// Why both cases: routine items written with `[His name]` at sentence start
    /// (audited: 29 of ~150 routine rows). Without capitalised handling, those
    /// sentences render the literal placeholder in the UI. Lowercase fallback
    /// also returns "your partner" / "Your partner" if the user hasn't filled
    /// in the name in onboarding.
    func personalise(_ text: String) -> String {
        var result = text

        let hisDisplay = hisName.isEmpty ? "your \(relationshipType.noun)" : hisName
        let hisDisplayCapitalised = hisName.isEmpty ? "Your \(relationshipType.noun)" : hisName
        let herDisplay = herName.isEmpty ? "you" : herName
        let herDisplayCapitalised = herName.isEmpty ? "You" : herName

        // His name — lowercase, capitalised, possessive
        result = result.replacingOccurrences(of: "[his name's]", with: hisDisplay + "'s")
        result = result.replacingOccurrences(of: "[His name's]", with: hisDisplayCapitalised + "'s")
        result = result.replacingOccurrences(of: "[his name]", with: hisDisplay)
        result = result.replacingOccurrences(of: "[His name]", with: hisDisplayCapitalised)

        // Her name — lowercase, capitalised, possessive
        result = result.replacingOccurrences(of: "[her name's]", with: herDisplay + "'s")
        result = result.replacingOccurrences(of: "[Her name's]", with: herDisplayCapitalised + "'s")
        result = result.replacingOccurrences(of: "[her name]", with: herDisplay)
        result = result.replacingOccurrences(of: "[Her name]", with: herDisplayCapitalised)

        // Strip em + en dashes (defence-in-depth; post_news.sh also strips them)
        result = result.replacingOccurrences(of: " \u{2014} ", with: ", ")
        result = result.replacingOccurrences(of: "\u{2014}", with: ", ")
        result = result.replacingOccurrences(of: " \u{2013} ", with: ", ")
        result = result.replacingOccurrences(of: "\u{2013}", with: ", ")

        return result
    }

    // MARK: - Followed-person pronouns (keep the boyfriend voice; neutralize the rest)
    // The app's voice frames the followed person as a boyfriend. That stays the
    // DEFAULT (.partner) → "he/his/him", byte-for-byte unchanged. For
    // parent/sibling/friend we swap ONLY the followed person's pronoun to neutral
    // "they/their/them" — same tone, no gender assumption. The user ("her/she")
    // is untouched, and [his name] placeholders still render the name for everyone.
    var usesHeVoice: Bool { relationshipType == .partner }
    var pSubject: String { usesHeVoice ? "he" : "they" }        // he / they
    var pSubjectCap: String { usesHeVoice ? "He" : "They" }
    var pPossessive: String { usesHeVoice ? "his" : "their" }   // his / their
    var pPossessiveCap: String { usesHeVoice ? "His" : "Their" }
    var pObject: String { usesHeVoice ? "him" : "them" }        // him / them
    var pIs: String { usesHeVoice ? "he's" : "they're" }        // he's / they're
    var pWill: String { usesHeVoice ? "he'll" : "they'll" }     // he'll / they'll
    /// Name-first possessive for labels/headers: "Ada's" or, with no name, "His"/"Their".
    var namePossessiveCap: String { hisName.isEmpty ? pPossessiveCap : hisName + "'s" }
    /// Mid-sentence: "Ada's" or "his". `namePossessiveCap.lowercased()` gave "ada's".
    var namePossessive: String { hisName.isEmpty ? pPossessive : hisName + "'s" }

    /// Force pending UserDefaults writes to disk NOW.
    ///
    /// UserDefaults persists asynchronously — `set(_:forKey:)` updates an
    /// in-memory cache and cfprefsd flushes to disk on a timer and on app
    /// suspension. So onboarding state written moments before the user
    /// force-quits (swipes the app away) or a crash/jetsam kill can be lost,
    /// and the user re-enters EVERYTHING on next launch. Calling this at the
    /// load-bearing moments (onboarding complete; resign-active) flushes the
    /// whole suite at once and closes that window. `synchronize()` is the only
    /// public API to force the write; Apple's "usually unnecessary" note
    /// assumes the process isn't killed first — which is exactly this bug.
    func persistNow() {
        UserDefaults.standard.synchronize()
    }

    /// Clear all local data (for "Delete My Data" flow): everything the app
    /// put on this phone, not just what Settings shows.
    func clearAllData() {
        // Every cached team page, including clubs and countries followed
        // before the current pair.
        for key in UserDefaults.standard.dictionaryRepresentation().keys where key.hasPrefix("teamPage_") {
            UserDefaults.standard.removeObject(forKey: key)
        }
        herName = ""
        hisName = ""
        relationshipType = .partner
        selectedTeams = []
        selectedCountries = []
        selectedTier = 2
        hasCompletedOnboarding = false
        notificationPermissionRequested = false
        calendarSyncEnabled = false
        hasSeenSeasonPrimer = false
        deepLinkContentId = nil
        pendingTabAfterPrimer = nil
        activeContext = .everyoneTalking
        isContextSwitcherOpen = false
        let keys = ["herName", "hisName", "relationshipType",
                     "selectedTeam", "selectedCountry", "selectedTeams", "selectedCountries",
                     "selectedTier",
                     // Written by the onboarding step deleted on 2026-09-23.
                     // Nothing reads it any more, but a device that answered it
                     // still has the value on disk, so a reset still clears it.
                     "footballKnowledgeLevel",
                     "hasCompletedOnboarding", "notificationPermissionRequested", "apnsToken",
                     "apnsTokenRegistered", "lastRegisteredScope",
                     LiveActivityManager.ptsSigKey, LiveActivityManager.ptsAtKey,
                     // Written by the Immersive/Classic switch, which left
                     // Settings in May 2026 and the codebase in September.
                     // A device that chose "classic" still has it on disk.
                     "feedStyle",
                     "calendarSyncEnabled", "hasSeenSeasonPrimer",
                     // Written by the one-time V2.0 country prompt, deleted
                     // 2026-09-23. Still on disk for everyone it asked.
                     "hasSeenWCPrompt"]
        keys.forEach { UserDefaults.standard.removeObject(forKey: $0) }
        UnreadTracker.shared.clearAll()
        Task { @MainActor in
            MyTurnStore.shared.clearAll(); WatchBells.shared.clear()  // her Champions League bells too
            LiveClubPackService.shared.clear()
            LiveSquadService.shared.clear()
            // What the app put outside itself: the fixtures calendars (only
            // with access already granted, never a prompt), any match on the
            // Lock Screen, and the APNs registration (its token key went above).
            try? CalendarSyncService.shared.removeAllGoalDiggerCalendars()
            UIApplication.shared.unregisterForRemoteNotifications()
            await LiveActivityManager.shared.endAll()
        }
    }
}

private extension Int {
    func clamped(to range: ClosedRange<Int>, default defaultValue: Int) -> Int {
        if self == 0 { return defaultValue }
        return Swift.min(Swift.max(self, range.lowerBound), range.upperBound)
    }
}

/// The tab bar, in order (2026-10-07): Feed · Matchday · his club · My Turn.
/// Settings is a button on Feed and the club page, not a tab.
enum AppTab: Hashable {
    case feed, matchday, club, myTurn

    /// The `tab` value of the tab_viewed event (TRACKING_PLAN).
    var analyticsName: String {
        switch self {
        case .feed: return "feed"
        case .matchday: return "matchday"
        case .club: return "club"
        case .myTurn: return "my_turn"
        }
    }

    /// `-gdTab N` in the screenshot harness: the position in the bar.
    init?(index: Int) {
        switch index {
        case 0: self = .feed
        case 1: self = .matchday
        case 2: self = .club
        case 3: self = .myTurn
        default: return nil
        }
    }
}

/// The two halves of the Matchday tab.
enum MatchdaySection: Hashable {
    case after, before
}
