import SwiftUI
import SwiftData
import UserNotifications

struct SettingsView: View {
    @Environment(AppState.self) var appState
    @Environment(\.modelContext) var modelContext
    @Environment(\.dismiss) private var dismiss
    @State private var notificationStatus: UNAuthorizationStatus = .notDetermined
    @State private var showTeamPicker = false
    @State private var showCountryPicker = false
    @State private var showTierPicker = false
    @State private var showDeleteConfirmation = false
    @State private var showDeleteError = false
    @State private var isDeleting = false
    @State private var editingHerName = false
    @State private var editingHisName = false
    @State private var herNameDraft = ""
    @State private var hisNameDraft = ""
    @State private var isSyncingCalendar = false
    @State private var showCalendarRemoveConfirm = false
    @State private var calendarErrorMessage: String?
    /// The two folds. Owned by the gear that presents this sheet, not by this
    /// view: presenting an alert here (Delete My Data) tears this view down and
    /// builds a new one (seen 2026-11-03: disappear + appear on the alert), so
    /// any `@State` of its own comes back folded and at the top.
    @Binding var setupOpen: Bool
    @Binding var aboutOpen: Bool

    var body: some View {
        ZStack {
            Color.appBackground.ignoresSafeArea()

            ScrollView {
                VStack(spacing: Layout.sectionSpacing) {
                    // 1. NOTIFICATIONS — always visible
                    settingsSection(header: "NOTIFICATIONS") {
                        notificationsRow
                    }

                    // 2. CALENDAR — always visible
                    settingsSection(header: "CALENDAR") {
                        calendarSyncRow
                    }

                    // 3. CHANGE YOUR SETUP — collapsed by default. Pushed
                    //    below the always-on rows so the top of the page
                    //    is "what's happening right now" (push state +
                    //    calendar sync); identity + mode editing is one
                    //    extra tap away.
                    CollapsibleSection(title: "Change your setup", isExpanded: $setupOpen) {
                        VStack(spacing: Layout.cardSpacing) {
                            yourNameRow
                            hisNameRow
                            // Gated on the country feature itself. It used
                            // to hang off WCSeason, which conflated "the
                            // tournament is over" with "countries are not a
                            // feature" and hid this row — the only way to
                            // change or remove a followed country — from
                            // 22 July onwards.
                            if CountryFollowing.isEnabled {
                                hisCountryRow
                            } else if !appState.selectedCountries.isEmpty {
                                // The country feed is gone, but about ten
                                // devices still follow one from the World
                                // Championship. This is their only way out.
                                stopFollowingCountryRow
                            }
                            hisTeamRow
                            yourModeRow
                        }
                    }

                    // 4. ABOUT — collapsed by default. Absorbs the footer
                    //    links (Contact / Privacy / Delete My Data /
                    //    Version) so the entire app metadata lives in
                    //    one expand-on-tap section instead of trailing
                    //    rows that pad the page.
                    CollapsibleSection(title: "About", isExpanded: $aboutOpen) {
                        VStack(spacing: Layout.cardSpacing) {
                            aboutBlurbCard
                            contactRow
                            privacyRow
                            deleteRow
                            versionLabel
                        }
                    }
                }
                .padding(.horizontal, Layout.screenPadding)
                .padding(.top, 16)
                .padding(.bottom, 40)
            }
        }
        .navigationTitle("Settings")
        // Inline, not .large. A large title reserves about 100pt under the
        // status bar and then draws nothing in it — the text never appears
        // against this toolbar background, so the screen opened on a third of
        // a blank page (BUG_AUDIT_2026-09-23 B3). Inline is what every other
        // screen in the app uses and it renders correctly.
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color.appBackground, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        // A sheet since 2026-10-07 (the gear on Feed and the club page), so
        // it needs its own way out.
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
                    .font(.jakarta(16, weight: .semiBold))
                    .foregroundColor(.hotRose)
            }
        }
        .task {
            notificationStatus = await NotificationService.shared.checkNotificationStatus()
        }
        .onAppear { Analytics.shared.log(.settingsOpened) }
        .onChange(of: showTeamPicker) { _, open in if open { Analytics.shared.log(.settingsRowOpened, ["row": "clubs"]) } }
        .onChange(of: showCountryPicker) { _, open in if open { Analytics.shared.log(.settingsRowOpened, ["row": "countries"]) } }
        .onChange(of: showTierPicker) { _, open in if open { Analytics.shared.log(.settingsRowOpened, ["row": "tier"]) } }
        .sheet(isPresented: $showTeamPicker) {
            TeamPickerSheet()
        }
        .sheet(isPresented: $showCountryPicker) {
            CountryPickerSheet()
        }
        .sheet(isPresented: $showTierPicker) {
            TierPickerSheet()
        }
        .alert("Edit Your Name", isPresented: $editingHerName) {
            TextField("Your name", text: $herNameDraft)
            Button("Save") {
                appState.herName = herNameDraft.trimmingCharacters(in: .whitespaces)
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Edit \(appState.pPossessiveCap) Name", isPresented: $editingHisName) {
            TextField("\(appState.pPossessiveCap) name", text: $hisNameDraft)
            Button("Save") {
                appState.hisName = hisNameDraft.trimmingCharacters(in: .whitespaces)
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Delete My Data", isPresented: $showDeleteConfirmation) {
            Button("Delete", role: .destructive) {
                Task { await deleteData() }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This removes your data from our servers and clears everything GoalDigger keeps on this phone, including its calendars. You'll stop receiving notifications and start again from the beginning. This can't be undone.")
        }
        .alert("Couldn't Delete", isPresented: $showDeleteError) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("We couldn't reach the server to delete your data. Check your connection and try again.")
        }
        .alert("Remove fixtures from your calendar?", isPresented: $showCalendarRemoveConfirm) {
            Button("Remove", role: .destructive) {
                Task { await removeCalendarSync() }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This deletes the GoalDigger calendar and all its events. You can turn this back on anytime.")
        }
        .alert("Calendar sync", isPresented: Binding(
            get: { calendarErrorMessage != nil },
            set: { if !$0 { calendarErrorMessage = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(calendarErrorMessage ?? "")
        }
    }

    // MARK: - Row components
    //
    // The Immersive/Classic toggle that used to live here was removed in
    // May 2026. FeedView went on reading the flag for another four months;
    // the flag, the second feed and its four cards were deleted 2026-09-23.

    @ViewBuilder private var yourNameRow: some View {
        settingsRow {
            Button {
                herNameDraft = appState.herName
                editingHerName = true
            } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Your Name")
                            .font(.feedTimestamp)
                            .foregroundColor(.textSecondaryOnCard)
                        Text(appState.herName.isEmpty ? "Not set" : appState.herName)
                            .font(.feedHeadline)
                            .foregroundColor(.textPrimaryOnCard)
                    }
                    Spacer()
                    Image(systemName: "chevron.right")
                        .foregroundColor(.textSecondaryOnCard)
                        .font(.system(size: 12))
                }
            }
        }
    }

    @ViewBuilder private var hisNameRow: some View {
        settingsRow {
            Button {
                hisNameDraft = appState.hisName
                editingHisName = true
            } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("\(appState.pPossessiveCap) Name")
                            .font(.feedTimestamp)
                            .foregroundColor(.textSecondaryOnCard)
                        Text(appState.hisName.isEmpty ? "Not set" : appState.hisName)
                            .font(.feedHeadline)
                            .foregroundColor(.textPrimaryOnCard)
                    }
                    Spacer()
                    Image(systemName: "chevron.right")
                        .foregroundColor(.textSecondaryOnCard)
                        .font(.system(size: 12))
                }
            }
        }
    }

    @ViewBuilder private var hisTeamRow: some View {
        settingsRow {
            Button { showTeamPicker = true } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("\(appState.namePossessiveCap) Team")
                            .font(.feedTimestamp)
                            .foregroundColor(.textSecondaryOnCard)
                        Text(appState.selectedTeams.isEmpty
                            ? "None"
                            : appState.selectedTeams.map(\.displayName).joined(separator: ", "))
                            .font(.feedHeadline)
                            .foregroundColor(.textPrimaryOnCard)
                    }
                    Spacer()
                    Image(systemName: "chevron.right")
                        .foregroundColor(.textSecondaryOnCard)
                        .font(.system(size: 12))
                }
            }
        }
    }

    @ViewBuilder private var hisCountryRow: some View {
        settingsRow {
            Button { showCountryPicker = true } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("\(appState.namePossessiveCap) Country")
                            .font(.feedTimestamp)
                            .foregroundColor(.textSecondaryOnCard)
                        Text(appState.selectedCountries.isEmpty
                            ? "None — tap to choose"
                            : appState.selectedCountries.map(\.displayName).joined(separator: ", "))
                            .font(.feedHeadline)
                            .foregroundColor(.textPrimaryOnCard)
                    }
                    Spacer()
                    Image(systemName: "chevron.right")
                        .foregroundColor(.textSecondaryOnCard)
                        .font(.system(size: 12))
                }
            }
        }
    }

    @ViewBuilder private var stopFollowingCountryRow: some View {
        settingsRow {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(appState.namePossessiveCap) Country")
                        .font(.feedTimestamp)
                        .foregroundColor(.textSecondaryOnCard)
                    Text(appState.selectedCountries.map(\.displayName).joined(separator: ", "))
                        .font(.feedHeadline)
                        .foregroundColor(.textPrimaryOnCard)
                }
                Spacer()
                Button("Stop following") {
                    appState.selectedCountries = []
                    if case .country = appState.activeContext {
                        appState.activeContext = appState.selectedTeams.first.map { FeedContext.team($0) } ?? .everyoneTalking
                    }
                    NotificationService.shared.reregisterForFollowChange()
                    // A country-only device has nothing left to follow: send
                    // her straight to the clubs.
                    if appState.selectedTeams.isEmpty { showTeamPicker = true }
                }
                .font(.jakarta(14, weight: .semiBold))
                .foregroundColor(.hotRose)
                .frame(minHeight: 44)
            }
        }
    }

    @ViewBuilder private var yourModeRow: some View {
        settingsRow {
            Button { showTierPicker = true } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Your Mode")
                            .font(.feedTimestamp)
                            .foregroundColor(.textSecondaryOnCard)
                        Text(tierLabel(appState.selectedTier))
                            .font(.feedHeadline)
                            .foregroundColor(.textPrimaryOnCard)
                    }
                    Spacer()
                    Image(systemName: "chevron.right")
                        .foregroundColor(.textSecondaryOnCard)
                        .font(.system(size: 12))
                }
            }
        }
    }

    @ViewBuilder private var notificationsRow: some View {
        settingsRow {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Notifications")
                        .font(.feedTimestamp)
                        .foregroundColor(.textSecondaryOnCard)

                    if notificationStatus == .authorized {
                        HStack(spacing: 4) {
                            Text("Enabled")
                                .font(.feedHeadline)
                                .foregroundColor(.textPrimaryOnCard)
                            Image(systemName: "checkmark.circle.fill")
                                .foregroundColor(.hotRose)
                                .font(.system(size: 14))
                        }
                    } else if notificationStatus == .notDetermined {
                        // "I'll do this later" in onboarding leaves the system
                        // prompt unasked, and iOS Settings may not list the app
                        // yet, so ask here instead of sending her there.
                        Button {
                            Task {
                                _ = await NotificationService.shared.requestPermission()
                                appState.notificationPermissionRequested = true
                                notificationStatus = await NotificationService.shared.checkNotificationStatus()
                            }
                        } label: {
                            HStack(spacing: 4) {
                                Text("Off")
                                    .font(.feedHeadline)
                                    .foregroundColor(.textPrimaryOnCard)
                                Text("Turn on")
                                    .font(.feedTimestamp)
                                    .foregroundColor(.hotRose)
                            }
                        }
                    } else {
                        Button {
                            if let url = URL(string: UIApplication.openSettingsURLString) {
                                UIApplication.shared.open(url)
                            }
                        } label: {
                            HStack(spacing: 4) {
                                Text("Disabled")
                                    .font(.feedHeadline)
                                    .foregroundColor(.textPrimaryOnCard)
                                Text("Open Settings")
                                    .font(.feedTimestamp)
                                    .foregroundColor(.hotRose)
                            }
                        }
                    }
                }
                Spacer()
            }
        }
    }

    @ViewBuilder private var calendarSyncRow: some View {
        settingsRow {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Add \(appState.pPossessive) fixtures to your calendar")
                        .font(.feedTimestamp)
                        .foregroundColor(.textSecondaryOnCard)
                    Text(appState.calendarSyncEnabled ? "On" : "Off")
                        .font(.feedHeadline)
                        .foregroundColor(.textPrimaryOnCard)
                    // Explicit re-add for when the events were removed outside
                    // the app (the toggle stays On, so there's otherwise no way
                    // to put them back). Forces a fresh full re-sync.
                    if appState.calendarSyncEnabled && !isSyncingCalendar {
                        Button("Re-add fixtures") { Task { await enableCalendarSync() } }
                            .font(.feedTimestamp)
                            .foregroundColor(.hotRose)
                            .padding(.top, 2)
                    }
                }
                Spacer()
                if isSyncingCalendar {
                    ProgressView().tint(.hotRose)
                } else {
                    // The label is hidden on screen (the row says it) but is
                    // what VoiceOver reads; an empty one left an unnamed switch.
                    Toggle("Add \(appState.pPossessive) fixtures to your calendar", isOn: Binding(
                        get: { appState.calendarSyncEnabled },
                        set: { newValue in
                            if newValue {
                                Task { await enableCalendarSync() }
                            } else {
                                showCalendarRemoveConfirm = true
                            }
                        }
                    ))
                    .labelsHidden()
                    .toggleStyle(CardToggleStyle())
                }
            }
        }
    }

    @ViewBuilder private var aboutBlurbCard: some View {
        settingsRow {
            VStack(alignment: .leading, spacing: 8) {
                Text("GoalDigger")
                    .font(.feedHeadline)
                    .foregroundColor(.textPrimaryOnCard)
                Text("For the girlfriend who's done nodding along. Made for her, not \(appState.pObject).")
                    .font(.feedTimestamp)
                    .foregroundColor(.textSecondaryOnCard)
            }
        }
    }

    @ViewBuilder private var contactRow: some View {
        settingsRow {
            Button {
                if let url = URL(string: "mailto:hello@goaldigger.app") {
                    UIApplication.shared.open(url)
                }
            } label: {
                HStack {
                    Text("Contact Us")
                        .font(.settingsItem)
                        .foregroundColor(.textPrimaryOnCard)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .foregroundColor(.textSecondaryOnCard)
                        .font(.system(size: 12))
                }
            }
        }
    }

    @ViewBuilder private var privacyRow: some View {
        settingsRow {
            Button {
                // The carrd page, not getgoaldigger.com/privacy: the custom
                // domain has never resolved (TLS handshake failure over https,
                // 409 from Cloudflare over http), so the link App Review clicks
                // was dead in every shipped build. 2026-09-16.
                if let url = URL(string: "https://getgoaldigger.carrd.co") {
                    UIApplication.shared.open(url)
                }
            } label: {
                HStack {
                    Text("Privacy Policy")
                        .font(.settingsItem)
                        .foregroundColor(.textPrimaryOnCard)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .foregroundColor(.textSecondaryOnCard)
                        .font(.system(size: 12))
                }
            }
        }
    }

    @ViewBuilder private var deleteRow: some View {
        settingsRow {
            Button { showDeleteConfirmation = true } label: {
                HStack {
                    Text("Delete My Data")
                        .font(.settingsItem)
                        .foregroundColor(.hotRose)
                    Spacer()
                    if isDeleting {
                        ProgressView()
                            .tint(.hotRose)
                    }
                }
            }
            .disabled(isDeleting)
        }
    }

    @ViewBuilder private var versionLabel: some View {
        Text("Version \(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?") (\(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "?"))")
            .font(.jakarta(11, weight: .regular))
            .foregroundColor(.textTertiary.opacity(0.6))
            .padding(.top, 8)
    }

    // MARK: - Helpers

    @ViewBuilder
    private func settingsSection(header: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Layout.cardSpacing) {
            Text(header)
                .font(.jakarta(11, weight: .semiBold))
                .tracking(1)
                // #EA4E8A: hot rose lightened to 4.55:1 on mauve; the old 70%
                // rose was 2.6:1 for 11pt text (QA NEW-12).
                .foregroundColor(Color(hex: "#EA4E8A"))
                .padding(.leading, 4)

            content()
        }
    }

    @ViewBuilder
    private func settingsRow<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        content()
            .cardStyle()
    }

    private func tierLabel(_ tier: Int) -> String {
        switch tier {
        case 1: return "Just enough to get by"
        case 2: return "Came to impress"
        case 3: return "The one \(appState.pSubject) \(appState.usesHeVoice ? "brags" : "brag") about"
        default: return "Came to impress"
        }
    }

    // MARK: - Calendar sync

    /// Toggle-on handler: request permission, fetch the next fixture, push to
    /// the system calendar. Reverts the toggle if anything fails.
    @MainActor
    private func enableCalendarSync() async {
        isSyncingCalendar = true
        defer { isSyncingCalendar = false }

        do {
            let granted = try await CalendarSyncService.shared.requestAccess()
            guard granted else {
                calendarErrorMessage = "Calendar access was denied. You can enable it in iOS Settings."
                return
            }
            // Sync BOTH followed entities (his WC country AND his PL club).
            // resync pulls each one's full upcoming slate, wipes stale/finished
            // games, and removes calendars for entities no longer followed.
            try await CalendarSyncService.shared.resync(
                teams: appState.selectedTeams,
                countries: appState.selectedCountries
            )
            appState.calendarSyncEnabled = true
        } catch {
            calendarErrorMessage = "Something went wrong adding the events. Try again in a sec."
            appState.calendarSyncEnabled = false
        }
    }

    /// Toggle-off handler invoked after the user confirms in the alert.
    @MainActor
    private func removeCalendarSync() async {
        isSyncingCalendar = true
        defer { isSyncingCalendar = false }
        do {
            try CalendarSyncService.shared.removeAllGoalDiggerCalendars()
        } catch {
            // Best-effort: even if remove fails, treat the toggle as off so
            // the UI does not lie.
        }
        appState.calendarSyncEnabled = false
    }

    private func deleteData() async {
        isDeleting = true
        defer { isDeleting = false }
        // Usage events first: the server deletes this install's events and
        // keeps one anonymous line (TRACKING_PLAN). A failure stops here with
        // nothing wiped, so she can try again.
        do {
            try await Analytics.shared.forgetInstall()
        } catch {
            showDeleteError = true
            return
        }

        // Privacy-impact: a silent failure here would tell the user their data
        // is gone when it isn't. Surface server errors as an alert so the user
        // can retry.
        // A device that never allowed notifications can still hold a Live
        // Activity token on the server, so either token is reason to call.
        let token = UserDefaults.standard.string(forKey: "apnsToken")
        let laToken = UserDefaults.standard.string(forKey: "liveActivityPushToStartToken")
        guard token != nil || laToken != nil else {
            // Nothing was ever registered; clearing local state is enough.
            wipeThisPhone()
            return
        }

        do {
            try await APIClient.shared.deleteMyData(token: token)
            wipeThisPhone()
        } catch {
            #if DEBUG
            print("⚠️ deleteMyData failed: \(error)")
            #endif
            showDeleteError = true
        }
    }

    /// The server copy is gone, so the local one goes now. It used to wait for
    /// OK on the success alert, and a swipe-away before that left every name,
    /// follow and token on the phone. The wipe returns her to onboarding,
    /// which removes this screen, so RootView shows the confirmation.
    private func wipeThisPhone() {
        // Close the sheet before the wipe takes the tabs (and the sheet's
        // presenter) away, so RootView's "Data Deleted" alert is not left
        // waiting behind a sheet that is being torn down.
        dismiss()
        appState.clearAllData()
        CacheService.shared.clearAll(in: modelContext)
        // After the sheet has finished closing: UIKit refuses to present an
        // alert while a dismissal is in flight, and the confirmation was
        // lost, so the reset read as unexplained (bug hunt 2026-10-27).
        let state = appState
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(700))
            state.showDataDeletedNotice = true
        }
    }
}

// MARK: - Team Picker Sheet

struct TeamPickerSheet: View {
    @Environment(AppState.self) var appState
    @Environment(\.modelContext) var modelContext
    @Environment(\.dismiss) var dismiss
    /// Local working set so Cancel discards; applied to AppState on Done.
    @State private var picks: [Team] = []

    var body: some View {
        NavigationStack {
            ZStack {
                Color.appBackground.ignoresSafeArea()

                ScrollView {
                    VStack(spacing: Layout.cardSpacing) {
                        Text("Follow one or two clubs.")
                            .font(.feedTimestamp)
                            .foregroundColor(.textSecondaryOnCard)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 4)
                        ForEach(Team.allCases.sorted { $0.displayName < $1.displayName }) { team in
                            let isSelected = picks.contains(team)
                            let atCap = picks.count >= 2
                            TeamPickerCard(team: team, isSelected: isSelected) {
                                toggle(team, isSelected: isSelected, atCap: atCap)
                            }
                            .opacity(!isSelected && atCap ? 0.4 : 1)
                        }
                    }
                    .padding(.horizontal, Layout.screenPadding)
                    .padding(.top, 16)
                    .padding(.bottom, 40)
                }
            }
            .navigationTitle("Your Clubs")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Color.appBackground, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .foregroundColor(.hotRose)
                }
                ToolbarItem(placement: .confirmationAction) {
                    // A club is required, as in onboarding. With no follow left
                    // the re-register has nothing to send and returns early,
                    // so the server would go on pushing the old club.
                    Button("Done") { apply() }
                        .foregroundColor(picks.isEmpty ? Color.hotRose.opacity(0.4) : Color.hotRose)
                        .disabled(picks.isEmpty)
                }
            }
            .onAppear { picks = appState.selectedTeams }
        }
    }

    private func toggle(_ team: Team, isSelected: Bool, atCap: Bool) {
        if isSelected {
            picks.removeAll { $0 == team }
        } else if !atCap {
            picks.append(team)
        }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }

    private func apply() {
        for team in picks where !appState.selectedTeams.contains(team) {
            Analytics.shared.log(.followChanged, ["action": "added", "club": team.rawValue, "count_after": picks.count])
        }
        for team in appState.selectedTeams where !picks.contains(team) {
            Analytics.shared.log(.followChanged, ["action": "removed", "club": team.rawValue, "count_after": picks.count])
        }
        appState.selectedTeams = picks
        CacheService.shared.clearAll(in: modelContext)
        // Keep the active feed context valid if its club was removed. Club
        // first; a country only while CountryFollowing is on (its feed is
        // empty otherwise), the same order as the foreground repair.
        if case .team(let t) = appState.activeContext, !picks.contains(t) {
            appState.activeContext = picks.first.map { FeedContext.team($0) }
                ?? (CountryFollowing.isEnabled ? appState.selectedCountries.first.map { FeedContext.country($0) } : nil)
                ?? .everyoneTalking
        }
        appState.isContextSwitcherOpen = false
        NotificationService.shared.reregisterForFollowChange()
        // The new club's games in, the dropped club's calendar out, now.
        let teams = picks, countries = appState.selectedCountries, enabled = appState.calendarSyncEnabled
        Task { await CalendarSyncService.shared.autoResync(teams: teams, countries: countries, enabled: enabled, force: true) }
        dismiss()
    }
}

// MARK: - Country Picker Sheet
//
// V2.0: parallel to TeamPickerSheet but for the WC country. Reuses
// `CountrySelectionView` (the same grid used in onboarding +
// WCMigrationSheetView) so the picker UX stays consistent. The
// onContinue closure handles cache clear + active-context switch +
// device_token PATCH + dismiss.
struct CountryPickerSheet: View {
    @Environment(AppState.self) var appState
    @Environment(\.modelContext) var modelContext
    @Environment(\.dismiss) var dismiss

    var body: some View {
        NavigationStack {
            ZStack {
                Color.appBackground.ignoresSafeArea()

                // CountrySelectionView writes the picked country to
                // appState.selectedCountry directly inside its Continue
                // button. By the time this closure fires, the new
                // country is already set — we just propagate the change
                // to active context + cache + the device_tokens row.
                CountrySelectionView(allowsSecond: true) {
                    guard let country = appState.selectedCountry else {
                        // All countries removed — repair a now-invalid country context.
                        if case .country = appState.activeContext {
                            appState.activeContext = appState.selectedTeams.first.map { FeedContext.team($0) }
                                ?? .everyoneTalking
                        }
                        appState.isContextSwitcherOpen = false
                        NotificationService.shared.reregisterForFollowChange()
                        dismiss()
                        return
                    }
                    CacheService.shared.clearAll(in: modelContext)
                    // iOS-7: only move the active context if it pointed at a country
                    // that's no longer followed; otherwise preserve the user's tab.
                    if case .country(let active) = appState.activeContext,
                       !appState.selectedCountries.contains(active) {
                        appState.activeContext = .country(country)
                    } else if case .country = appState.activeContext {
                        // keep current
                    } else if case .team = appState.activeContext {
                        // keep current club tab
                    } else {
                        appState.activeContext = .country(country)
                    }
                    appState.isContextSwitcherOpen = false
                    // Full re-register (UPSERT with the new country/team/tier) so the
                    // backend device_tokens row reflects the switch immediately.
                    // updateTokenCountry only PATCHed an existing row, which left a
                    // stale country when the row was keyed on an older APNs token.
                    NotificationService.shared.reregisterForFollowChange()
                    dismiss()
                }
            }
            .navigationTitle("Change Country")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Color.appBackground, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .foregroundColor(.hotRose)
                }
            }
        }
    }
}

// MARK: - Tier Picker Sheet

struct TierPickerSheet: View {
    @Environment(AppState.self) var appState
    @Environment(\.dismiss) var dismiss
    @State private var selected: Int = 2

    private var tiers: [(number: Int, label: String, description: String)] {
        [
        (1, "Just enough to get by", "Just the essentials. No overload."),
        (2, "Came to impress", "Enough to hold your own in any conversation."),
        (3, "The one \(appState.pSubject) \(appState.usesHeVoice ? "brags" : "brag") about",
         "You'll know things \(appState.pSubject) \(appState.usesHeVoice ? "hasn't" : "haven't") even googled yet.")
        ]
    }

    var body: some View {
        NavigationStack {
            ZStack {
                Color.appBackground.ignoresSafeArea()

                VStack(spacing: Layout.cardSpacing) {
                    ForEach(tiers, id: \.number) { tier in
                        Button {
                            selected = tier.number
                        } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(tier.label)
                                        .font(.feedHeadline)
                                        .foregroundColor(.textPrimaryOnCard)
                                    Spacer()
                                    if selected == tier.number {
                                        Image(systemName: "checkmark.circle.fill")
                                            .foregroundColor(tier.number == 3 ? .tierGold : .hotRose)
                                    }
                                }
                                Text(tier.description)
                                    .font(.onboardingBody)
                                    .foregroundColor(.textSecondaryOnCard)
                                    .multilineTextAlignment(.leading)
                            }
                            .cardStyle()
                            .overlay(
                                RoundedRectangle(cornerRadius: Layout.cardCornerRadius)
                                    .stroke(
                                        selected == tier.number
                                            ? (tier.number == 3 ? Color.tierGold : Color.hotRose)
                                            : Color.clear,
                                        lineWidth: 2
                                    )
                            )
                        }
                    }
                    Spacer()
                }
                .padding(.horizontal, Layout.screenPadding)
                .padding(.top, 16)
            }
            .navigationTitle("Change Mode")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Color.appBackground, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .foregroundColor(.hotRose)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        if selected != appState.selectedTier {
                            Analytics.shared.log(.tierChanged, ["from": appState.selectedTier, "to": selected])
                        }
                        appState.selectedTier = selected
                        // SEC-2: the tier used to go out as a direct anon PATCH
                        // on device_tokens, and that one call was the last thing
                        // keeping anon INSERT/UPDATE open on a table holding
                        // every user's push token. register_device_token already
                        // takes p_tier, and handleTokenRegistration already reads
                        // selectedTier into its scope key, so a re-register is
                        // the same write down the one path that survives.
                        NotificationService.shared.reregisterForFollowChange()
                        dismiss()
                    }
                    .foregroundColor(.hotRose)
                }
            }
            .onAppear { selected = appState.selectedTier }
        }
    }
}

// MARK: - The gear

/// Settings, as a gear in the navigation bar (2026-10-07). It was a tab, a
/// quarter of the bar for a screen she opens a handful of times; Feed and the
/// club page carry this instead.
struct SettingsButton: ViewModifier {
    @Environment(AppState.self) private var appState
    @State private var showing = false
    /// Settings' two folds, kept here so they survive the sheet's content
    /// being rebuilt (see SettingsView.setupOpen). Folded again on close.
    @State private var setupOpen = false
    @State private var aboutOpen: Bool = {
        #if DEBUG
        // `-gdSettingsAbout` opens Settings on About (with `-gdOpenSettings`).
        return ProcessInfo.processInfo.arguments.contains("-gdSettingsAbout")
        #else
        return false
        #endif
    }()

    func body(content: Content) -> some View {
        content
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showing = true } label: {
                        Image(systemName: "gearshape")
                            .font(.system(size: 17, weight: .semibold))
                            .foregroundColor(.warmWhite.opacity(0.85))
                    }
                    .accessibilityLabel("Settings")
                }
            }
            .sheet(isPresented: $showing) {
                NavigationStack { SettingsView(setupOpen: $setupOpen, aboutOpen: $aboutOpen) }
            }
            .onChange(of: showing) { _, open in if !open { setupOpen = false; aboutOpen = false } }
            .onChange(of: appState.pushTapTick) { showing = false }
            #if DEBUG
            // `-gdOpenSettings` opens the sheet on launch (the gear sits in the
            // navigation bar, which the simulator tool cannot always tap).
            .onAppear { if ProcessInfo.processInfo.arguments.contains("-gdOpenSettings") { showing = true } }
            #endif
    }
}

extension View {
    func settingsButton() -> some View { modifier(SettingsButton()) }
}
