import SwiftUI

/// Onboarding explainer: three plain-English cards on what the app does best,
/// in the order it matters to her: live (pushes and the lock-screen score),
/// Matchday (Before and After), his club's page and the Feed.
///
/// The push copy must stay true for every tier (PUSH_RULES.md §1): goals and
/// full time reach everyone, kickoff and half-time only Match-fit and Deep.
/// Personalised with `hisName` via AppState.personalise.
///
/// No fetch. Pure static copy.
struct HowItWorksView: View {
    @Environment(AppState.self) var appState
    let onContinue: () -> Void

    private struct Scenario: Identifiable {
        let id = UUID()
        let icon: String
        let title: String
        let body: String
    }

    /// Scenarios use [his name] placeholders rather than inline string
    /// interpolation so empty names fall back to "your partner" via
    /// AppState.personalise (see AppState.swift:100). Same source of truth
    /// as the rest of the app's name-replacement.
    private var scenarios: [Scenario] {
        // "club" for one (the usual case), "clubs" for two follows.
        let clubs = appState.selectedTeams.count > 1 ? "clubs" : "club"
        return [
            .init(
                icon: "bolt.fill",
                title: "Live, on your lock screen",
                body: "The score sits on your lock screen all match, and every goal and the final whistle buzz your phone. Pick more next and kickoff and half-time join in, with a line for the break."
            ),
            .init(
                icon: "sportscourt.fill",
                title: "Matchday: before and after",
                body: "Before: get to know the opponent, the seven words you'll hear, sayings to pick and a line for kickoff.\nAfter: the result, who scored and the line to say now."
            ),
            .init(
                icon: "shield.lefthalf.filled",
                title: "All about \(appState.pPossessive) \(clubs)",
                body: "The club page has the manager, the players to know, fixtures and the table. The Feed has the stories."
            )
        ]
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Here's how\nit works.")
                            .font(.onboardingTitle)
                            .foregroundColor(.textOnDark)
                        Text("We keep you in the loop on \(appState.pPossessive) football, in plain English, so you can jump in whenever.")
                            .font(.onboardingBody)
                            .foregroundColor(.textOnDark.opacity(0.8))
                    }
                    .padding(.top, 24)

                    VStack(spacing: Layout.cardSpacing) {
                        ForEach(scenarios) { scenario in
                            scenarioCard(scenario: scenario)
                        }
                    }
                }
                .padding(.horizontal, Layout.screenPadding)
                .padding(.bottom, 24)
            }

            Button("Sounds useful") {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                onContinue()
            }
            .buttonStyle(PrimaryButtonStyle())
            .padding(.horizontal, Layout.screenPadding)
            .padding(.bottom, 40)
        }
    }

    @ViewBuilder
    private func scenarioCard(scenario: Scenario) -> some View {
        HStack(alignment: .top, spacing: 14) {
            ZStack {
                Circle()
                    .fill(Color.hotRose.opacity(0.15))
                    .frame(width: 40, height: 40)
                Image(systemName: scenario.icon)
                    .font(.system(size: 18))
                    .foregroundColor(.hotRose)
            }
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(scenario.title)
                    .font(.feedHeadline)
                    .foregroundColor(.textPrimaryOnCard)
                    .fixedSize(horizontal: false, vertical: true)
                Text(scenario.body)
                    .font(.jakarta(15, weight: .regular))
                    .foregroundColor(.textSecondaryOnCard)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardStyle()
    }
}
