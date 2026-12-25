# ARCHITECTURE: how GoalDigger actually works

**This is the authoritative "how it works" doc** for the code on this branch. If it
disagrees with `docs/archive/PRD.md`, `docs/archive/AGENT_CONTRACTS.md`, `docs/archive/PROMPTS.md`, `docs/archive/PRODUCT_BRIEF_INTEGRATION.md`
or the V1 parts of `RUNBOOK.md`, **this doc wins**; those are historical. What is live on
the App Store, what is only in TestFlight and what is paused: `STATUS.md`. Known bugs:
`AUDIT_FINDINGS.md`.

References name a file and a symbol rather than a line number, because line numbers drift.
If you change the mechanism, change the sentence. Section numbers are referenced from code
and other docs; do not renumber.

---

## 1. Product framing

A relationship companion: someone follows the football their **partner / parent /
sibling / friend** cares about so they can join the conversation. Football is the
medium, not the point. The followed person is referred to by name; the relationship
noun is a fallback. `AppState.relationshipType` = partner|parent|sibling|friend
(default partner), captured in `HisNameView` and not editable after onboarding. Names
(`hisName`/`herName`) are stored **local-only, never sent to the server**
(`Models/AppState.swift`). Display-time substitution and dash stripping happen in
`AppState.personalise()`.

Voice = warm, cheeky best friend. The live voice spec is the routine prompts in the
**separate `goaldigger-routines` repo** (`PROMPT.md`), NOT this repo's `docs/archive/PROMPTS.md`
(which describes the dormant Edge generator).

> **⭐ Brand-voice rule (locked).** The app is for **a girl following her boyfriend/
> partner** — that voice is primary and **goes first; we never dilute or "adapt" the
> tone for the parent/sibling/friend options.** The audience is always "her/she"
> (untouched). Inclusivity is *pronouns only*: when the followed person is NOT a
> partner, the *followed person's* pronoun becomes neutral "they/their/them"; for the
> default `.partner` it stays "he/his/him" (byte-for-byte the original voice). This is
> implemented via `AppState.usesHeVoice` + `pSubject/pPossessive/pObject/pIs/pWill`
> (Models/AppState.swift). `[his name]` placeholders render the name for everyone.
> Do NOT neutralize the brand framing/taglines — only the followed-person pronoun.
> (Bundled My Turn content does not apply this yet; see AUDIT_FINDINGS NEW-9.)

## 2. Entities & scope

- **20 Premier League clubs** (`Models/Team.swift`). A device follows one or two.
- One polymorphic `teams` table: `entity_type` ∈ {club, country, tournament},
  `league_id` (39 = Premier League). `team_id` everywhere is a lowercase slug
  (`^[a-z_]{2,32}$`) and is the FK to `teams(id)`: a club, a country or a competition.
- **Six competitions** (`CUP_COVERAGE_PLAN.md`): Premier League (39), Champions League
  (2), Europa League (3), Conference League (848), League Cup (48), FA Cup (45). Each
  non-league competition has a `tournament` row holding its own table and fixture feed,
  and its slug is the `team_id` for shared-feed cards. **Which of our clubs is in which
  competition is never stored**; it is derived from the fixture feed by `poll_leagues()`
  (migrations 094, 098), because it changes every August and on every knockout night.
  Cup opponents outside the 20 live in `teams` as `is_active=false`, registered on first
  sighting.
- **World Championship: retired.** The 48 country rows are inactive (migration 079), the
  WC screens are deleted, and `CountryFollowing.isEnabled = false` (`Models/Country.swift`)
  hides every country surface. The tournament maths in `_shared/` stays for the next one.
- **House copy rule:** app-visible text says **"World Championship"**, never "World Cup"
  (the App Store *listing* may say "World Cup"), and **"League Cup (Carabao Cup)"** on
  first mention, "League Cup" after, never "Carabao Cup" alone. **No em/en dashes** in
  generated or campaign copy. Cross-team LLM work must be a claude.ai routine, never a
  paid API loop (see §10).

## 3. Follow model

A device follows **up to 2 clubs** (and up to 2 countries while `CountryFollowing` is on).
Original design: `docs/archive/V2.2_DESIGN_MULTI_TEAM.md` (historical).

- **Data model = ARRAY columns on one row per device**, not a row per entity:
  `device_tokens.team_ids` / `country_ids` (migration 069), `live_activity_tokens`
  (070). `UNIQUE(apns_token)` and `UNIQUE(token)` are **deliberately preserved**.
- **Registration** goes through SECURITY DEFINER RPCs keyed on the token:
  `rpc/register_device_token` and `rpc/register_la_token` (migration 071; payload caps
  in 129, rate limits log-only since 160), called from `Services/APIClient.swift`. One row per device
  makes a double push structurally impossible, even when a device follows both sides of
  a fixture, and keeps token expiry and Delete My Data simple.
- **Scalar back-compat:** the legacy scalar `team_id`/`country_id` mirror `array[0]`.
  Every push read matches **scalar OR array**, so old and new clients both resolve. GIN
  indexes back the `&&`/`@>` filters.
- **iOS source of truth:** `AppState.selectedTeams: [Team]` (≤2). `selectedTeam` is a
  `.first` accessor whose setter REPLACES the array; multi-select call sites assign the
  array. The Feed's club switcher (`ContextSwitcherView`) only switches between followed
  clubs; adding or removing a club happens in onboarding or Settings.

## 4. Content pipeline

**Live content is produced by claude.ai ROUTINES (subscription-billed), not the Edge
`content-generator`.**

- The Edge `content-generator` + `content-reviewer` are **dormant**: `data-fetcher` only
  triggers them when the `CONTENT_GENERATOR_ENABLED` secret is `"true"`, which it is not.
- Routines live in `anton-tech43/goaldigger-routines` (locally
  `/Users/anton/goaldigger-routines`); its README section "Schedules, in one place" is
  the schedule. Each is `PROMPT*.md` + `fetch_*.sh` + `post_*.sh`. The `post_*.sh`
  scripts apply deterministic guards (dash strip, length caps, voice rejects, house copy
  substitutions, `push_eligible`) before posting to Supabase. Every Supabase call they
  make goes through `sb.sh`: to the Edge function **`routine-ingest`** when the routine
  environment holds `ROUTINE_INGEST_KEY` (allowlisted reads, the specific writes,
  routine-owned rows only, caps and an hourly rate limit; the service key stays
  server-side), and to PostgREST with `SUPABASE_SERVICE_KEY` only until then (bug hunt
  R-1, 2026-11-04; switch steps in goaldigger-routines `REBUILD.md`). Current routines:
  `gd-news`, `gd-insider`, `gd-season-state`, `gd-content-review`, `gd-europe`,
  `gd-domestic-cups`, `gd-team-page`, `gd-saturday-quiz`, `gd-sunday-brief`,
  `gd-player-dossier`, `gd-heartbeat`. **`gd-matchday`** (full time) and
  **`gd-live-brief`** (in play) are fired by `match-watcher`, not a schedule.
  `gd-maintenance` runs from `MAINTENANCE.md`.
- **`data-fetcher`** (`goaldigger-daily-pipeline`, every 2 h, 06:00 to 22:00 UTC) pulls
  RSS + API-Football per active club into `raw_fetch_logs`, computes pressure flags into
  `team_context`, and triggers `team-page-generator` in **`dynamic_only`** mode (no
  Claude) to refresh the deterministic team-page cards. Friendlies are filtered out of
  "next up" and form.
- **Players:** `goaldigger-players-sync` and `goaldigger-player-stats-sync` (daily) fill
  `players`; `official-squads` (daily, migration 127) overrides shirt numbers and squad
  membership from the Premier League's own list.
- **Content type → origin → consumer:**

  | Type | Origin | Where she sees it | Push |
  |---|---|---|---|
  | news, sunday_brief | routine | Feed | yes when `push_eligible` (T2+ for Sunday Brief) |
  | matchday (full-time article) | `gd-matchday`, fired by match-watcher | Feed | **no**: the FT push already went out |
  | live brief | `gd-live-brief` + deterministic score | live box on the club feed (T2+) | no |
  | insider | `gd-insider` → `team_insider_items` | His Team (T2+) | no |
  | Saturday quiz | `gd-saturday-quiz` → `saturday_quiz_items` | Feed card (T3) | no |
  | team page prose | `gd-team-page`, `gd-season-state` | His Team | no |

- **Newsworthiness:** the routine editorial bar (PROMPT.md GOLDEN RULE) produces 0 items on
  quiet days; the club feed then shows its empty state ("Quiet on his end", or an insider
  card at T2+). `matchday-reminder`'s deterministic build-up feed item exists for
  countries only, so it is dormant while countries are inactive.

## 5. Push & live-match pipeline (deterministic Edge + pg_cron)

File by file: `backend/supabase/functions/match-watcher/MAP.md`, `backend/supabase/functions/_shared/MAP.md` (and `team-page-generator/MAP.md` for §4).

> **What may buzz her phone, who gets it and why: `PUSH_RULES.md`.** That page is
> the contract and is checked against the code by `scripts/verify-push-rules.sh`.
> This section is the mechanism; that page is the reasoning.

There is **no** content → review → send chain in production for pushes. The live paths:

- **`match-watcher`** (`match-watcher-1min`, every minute). A tick lease (migration 103)
  stops overlapping ticks. It polls API-Football for the leagues `poll_leagues()` says are
  playing today (plus a yesterday "hangover" pass), upserts `match_status_state` keyed on
  `fixture_id`, and handles each fixture in isolation so one bad fixture cannot abort the
  tick. It sends **kickoff, goal, half-time and full-time pushes** to the followers of
  both clubs (`sendPlayingTeamPush`), each gated by `_shared/push-tiers.ts`: a goal
  reaches every tier in every competition, and so does its correction when VAR takes it
  back (`var-correction.ts`: the score must stay below the pushed goal for two polls); kickoff and half-time need tier 2; early
  League Cup and FA Cup rounds get no kickoff or half-time push; semi-finals and finals
  go to everyone. Half-time and full-time pushes end with a line to say. It also fills
  goal scorers (`goal_events`), drives Live Activity start/update/end (always with a line
  under the score: the live take, else `_shared/match-line.ts`), and fires
  `gd-matchday` / `gd-live-brief`. Idempotency = `briefs_fired` markers, claimed before
  sending, plus score advancement in the end-of-tick upsert. Every send writes an
  `apns_send` row to `pipeline_health`.
- **`notification-sender`** (`notification-sweep`, hourly at :15, plus an on-demand path
  from `post_*.sh`): the single APNs gate for `content_items`. Requires
  `push_eligible=true`; claims the item before sending; one push per club per three
  hours; quiet 21:00 UTC to 07:00 London; tier filter (Light only significance-2 news,
  tournaments and the Monday brief Match-fit up); skips consequence cards and the
  League Cup feed; matches tokens across scalar and array follows; pages past 1,000
  rows. PUSH_RULES.md §1 is the contract.
- **`matchday-reminder`** (`goaldigger-matchday-reminder`, hourly 07:00–19:00 UTC,
  migration 152): the one pre-match push, for every active club and every cup round,
  kickoff rendered in the device's timezone (`device_tokens.timezone`, migration 082).
  The first run sends; later runs retry today's fixtures with no
  `matchday_reminders_sent` row until an hour before kickoff. `morning-push` and the
  day-before push were removed 2026-11-01.
- **Dead tokens:** every sender uses `isTokenDead` (`_shared/supabase-client.ts`): only
  410, `Unregistered`, `BadDeviceToken` and `DeviceTokenNotForTopic` deactivate a token;
  other 400s are payload problems and leave tokens alone. Deactivation is batched.
- **APNs**: environment is **per token** (`apns_environment`, set from the build's
  `#if DEBUG`). One ES256 provider JWT is cached in `apns_jwt_cache` (migration 064).
  Alert and Live Activity pushes use different `apns-push-type`/topics
  (`_shared/apns-client.ts`).
- **Fan-out is bounded concurrency** (`_shared/concurrency.ts::mapWithConcurrency`,
  `PUSH_CONCURRENCY=100`), with one aggregate `pipeline_health` row per item or fixture.
  See `SCALING_50K.md`.
- **Live Activities:** `ios/GoalDigger/LiveActivity/*` + a Widget Extension target, for
  followed clubs' matches in all six competitions (migration 083). One push-to-start
  token per device, per-activity update tokens by `fixture_id`. Registered only after
  onboarding (`LiveActivityManager`), with a 150-minute stale date and a local end.
  The minute runs on the phone from `clockStart` (2.4+), so match-watcher sends a
  priority-10 update only on a goal or status change; minute-only updates, still needed
  by 2.2/2.3's fixed minute, go at priority 5, which iOS does not count against the
  update budget (2026-10-29).
  `live-match-current` / `live-brief-current` serve the in-app live box (the latter also its
  `detail`: the timeline and possession, passes and shots on target for the match page behind the card); score, minute and
  scorers are always deterministic from `match_status_state`, and the routine only
  supplies prose.
- **Cron auth:** every cron `net.http_post` sends `Bearer get_cron_service_key()` (a
  SECURITY DEFINER accessor reading Vault `cron_service_key`; migrations 019/020).
  Functions deploy `--no-verify-jwt` and check the caller in code with
  `_shared/require-service-auth.ts` (constant-time comparison against the Edge secrets
  `CRON_AUTH_KEY`, sent by pg_cron and manual ops, and `SERVICE_KEY`, sent by
  inter-function calls and, until they switch to `routine-ingest`, the routines).
  `routine-ingest` is the one function with its own secret (`ROUTINE_INGEST_KEY` in
  `x-routine-key`); it refuses every call while that secret is unset. The cron key is a random secret, never a JWT: `IOS_GOTCHAS.md` §14,
  `scripts/verify-cron-auth.sh`, `scripts/rotate-cron-key.sh`. Never add the `net` schema
  to PostgREST's exposed schemas.

## 6. iOS app structure

File by file: `ios/GoalDigger/Views/MAP.md`, `ios/GoalDigger/Services/MAP.md`, `ios/GoalDigger/Models/MAP.md`. This section says how it behaves; the maps say where it lives.

- **Tabs** (`App/GoalDiggerApp.swift`, `AppTab`): Feed · Matchday · {active club's name,
  or "His Team"} · Study (called My Turn until 2026-12-25, and still `MyTurn*` in code and
  `my_turn` in analytics; until 2.3 the fourth tab was Settings and Pre-game lived there).
  Matchday needs a followed club and the club tab an entity to show; each
  hides otherwise. Settings is a sheet behind a gear in the navigation bar of Feed and the
  club page (`SettingsButton` in `Views/Settings/SettingsView.swift`). ATT is asked once,
  1.5 s after the tabs first appear. A push whose `content_id` starts `myturn-prep` opens
  Matchday › Before, `live-ft-<fixture>` (match-watcher's full-time push) opens Matchday ›
  After, and article pushes open the detail view on the Feed tab. The tab view also owns
  the refresh of the club caches (`LiveClubPackService`, `LiveSquadService`) that Matchday
  and Study read.
- **`AppState`** (`@Observable`, `Models/AppState.swift`): the central store (follows,
  names, tier, flags, `activeContext`). `persistNow()` force-flushes UserDefaults at
  load-bearing moments.
- **Feed** (`Views/Feed/FeedView.swift`): immersive full-screen cards only (the classic
  list was removed). Keys everything off `appState.activeContext` (`.team` or
  `.everyoneTalking`, the cross-club "Football" feed); a first run lands on the first
  followed club. Pinned above the feed when notifications are off (denied, or never asked
  after onboarding): a banner with "Turn them on" and "Not now" (hides it for 14 days).
  Above the cards: the live box (T2+, club feed only, polled every 60 s) and the Saturday
  Quiz card (T3, weekend window). Each card is the visible feed's height plus the strip
  behind the tab bar, and its rose half carries a line to say above that strip; the detail view (`Views/Detail/ContentDetailView.swift`) has "Good to know", "Things
  to say", the backstory and, for matchday articles, "After the match" and "Ones to watch".
- **Team page** (`Views/Team/TeamPageView.swift`, keyed with `.id(teamId)`): cache-first
  from `team_pages.content`; three tabs (Info, Calendar, Table with a League/Europe
  switcher). Info cards: coming up or post-match (on the first followed club's page its
  "Pre-game ›" footer opens Matchday › Before; elsewhere "The preview ›" expands the
  card in place), mood, this week, the basics, the manager (portrait), ones to know,
  rivalry, form, season so far, insider (T2+), freshness.
- **Caching:** `CacheService` (SwiftData, feed items) + `TeamPageCache` (UserDefaults
  JSON, 24 h) + a shared `URLCache` for crests.
- **Matchday** (`Views/Matchday/MatchdayView.swift`, 2.4): two sections. It opens on
  **After** for 24 hours after the whistle unless the next kickoff is inside that day,
  otherwise on **Before** (`MatchdaySection.opening`, a gold dot marks an unseen After).
  While his match is on, the live card sits on top and the sections are **Ongoing** (the
  opponent on the pitch) and **Before {next}** (`MatchContext+Live.swift`); After waits
  for the whistle.
  - **After {opponent}** lays out `team_pages.content.cards.last_match`, written once per
    side at full time by match-watcher (`_shared/last-match.ts`: deterministic, no model,
    one `/fixtures/statistics` call per game, kept seven days). A rounded result card (rose
    for a win or a loss, blush for a draw; the score in League Spartan Bold, a
    one-sentence verdict in Plus Jakarta Sans on two rows), then square rose-outlined
    boxes: "Say this now" (`_shared/say-lines.ts`: a catalogue of 54 situations,
    each a strict detector over the goals, half-time score, stats, when a red card is
    known to have happened, the club's results and the league table before kickoff, read
    from rows already logged, never a new API call; the score-only talking point is the
    last fallback), "Goal scorers" (every goal of the game, both sides, one at a
    time: the bundled sticker when there is one, the official shirt number, the score it
    made, one line) and "Three numbers
    that matter". Then "The full story" (the matchday article by `match_id`, hidden when
    there is none) and the next game.
  - **Before {next}** is Pre-game (below), always about the next game
    (`MatchContext(preferBefore:)`).
- **Study** (`Views/MyTurn/`): three segments (`MyTurnModule`): Say This, Lingo, Quiz.
  Pre-game is `OpponentPrepView`, in Matchday › Before. Bundled content is four versioned JSON files under `Resources/MyTurn/`
  (quiz, lingo, saythis, hype), refreshed from `my_turn_content` when a newer
  `contentVersion` exists (`MyTurnContentService`). All of her state is one
  tolerant-decoded JSON blob in `MyTurnStore`.
  - **Pre-game** needs a followed club and always uses the first one, whatever the Feed
    switcher shows. It is always called "Pre-game" (the club page footer and back
    buttons). It shows one
    thing: **"Get to know {opponent}"**, a short lesson and then a two-option quiz built on
    the phone by `LiveClubPack`, only for the 20 Premier League clubs; the card shrinks to
    a small row once done. For any other opponent it is a box with the page's
    `next_fixture.preview`, no quiz. The "Say this before" line, "7 words for the game" and
    "Prepare some sayings for the game" went on 2026-12-25. A slip of sayings saved by an
    earlier build still shows in Say This until its game is played, and still uploads with
    `rpc/save_match_calls` (`MyTurnStore.uploadMatchCalls`).
  - **Quiz:** three options per question; bundled packs plus "His club, right now" and "His
    squad", built on the phone from the cached team page. The opponent quiz lives only in
    Pre-game.
  - **Lingo:** a 158-term dictionary in four groups (word counts, no progress counters)
    plus a seven-word Overheard practice round (two options).
  - **Say This:** situations with Safe/Bold lines and a practice mode. Its "Your lines" is
    the one list of kept lines: a slip saved by an earlier build for the game ahead first,
    then lines she saved in Say This. One verb everywhere: "Save".
  - Rules and the validator: `tools/myturn/CONTENT_PRINCIPLES.md`,
    `tools/myturn/validate_content.py`. No streaks and no dailies by design: she did not
    choose this hobby. The one reminder is the day-before push (§5).
- **Tiers** (`Models/TierGating.swift`), chosen by her in onboarding and Settings ("Your
  Mode"): T2+ adds the live box, insider and Sunday Brief items; T3 adds only the
  Saturday Quiz card. Gated features are simply absent (no padlocks). Push volume per
  tier: §5.
- **Attribution:** Meta `FacebookCore` (app events + SKAdNetwork, no Login) auto-logs app
  activation from launch (`App/AppDelegate.swift`); `Services/AttributionService.swift`
  asks ATT. `PrivacyInfo.xcprivacy` declares tracking. Meta gets one custom event,
  `activated` (her first pre-game card, once per install, never from DEBUG).
- **Usage analytics** (2026-10-29, `docs/TRACKING_PLAN.md`): `Services/Analytics.swift`
  queues 23 named events in UserDefaults and sends them in batches to the `log_events`
  RPC (`app_events`, migrations 142–144), keyed by a random install id rotated by Delete
  My Data. A Notification Service Extension (`NotificationService/`, its own target)
  logs `push_delivered` for every alert push iOS shows, so a user who only reads pushes
  on the Lock Screen still counts; it reads the install id and common props from the
  App Group `group.com.goaldigger.app` (`Services/SharedAnalytics.swift`). Every query
  reads the `analytics_events` view (production only, blackout windows out, Arsenal vs
  other). Weekly digest: `scripts/tracking-digest.sh` (MAINTENANCE.md A9); drift check:
  `scripts/verify-tracking-plan.sh`.

## 7. Onboarding flow (current order)

`welcome → herName → hisName (+ relationship) → plTeamOptional (required club, up to 2)
→ meetTeam → meetManager → howItWorks → tierSelection → notificationPrompt → calendar`
(`OnboardingFlow.OnboardingStep`, ten steps, none skipped): what she gets comes before
what we ask for. `completeOnboarding()` sets
`hasCompletedOnboarding=true`, points the feed at the first club, marks the season primer
as seen and calls `NotificationService.reregisterForFollowChange()` (the single
canonical registration path). `SeasonPrimerView` is therefore unreachable.
`notificationPrompt` shows what she is agreeing to: an example match-day push (the real
copy) and the live score as it looks on the Lock Screen, in her club's name, plus one line
asking her to allow Live Activities when iOS asks. iOS has no permission dialog for Live
Activities that the app can trigger.

## 8. Tiers & monetization

The app is **free**, with no StoreKit code: `PurchaseManager` and `PaywallView` were
deleted. Tiers are self-chosen and control feature visibility (§6) and live-push volume
(§5). Design and what is still unbuilt: `TIERS.md`.

## 9. Data layer

Migrations 001 to 144, **applied by hand** with psql. `schema_migrations` records only
001 to 017; numbers 027, 072, 089, 107 and 119 are unused and 112, 117 and 124 are each
used twice, so `supabase db push` cannot be used.

Key tables: `teams`, `team_pages`, `team_season_state`, `team_context`,
`team_insider_items`, `team_news_sources`, `team_page_prose_history`, `club_style`,
`players`, `player_cards`, `content_items`, `content_reviews`, `saturday_quiz_items`,
`live_match_briefs`, `my_turn_content`, `device_tokens`, `live_activity_tokens`,
`match_status_state`, `watch_fixtures` (Champions League night, anon reads public columns),
`match_watcher_ticks`, `matchday_reminders_sent`,
`prep_reminders_sent`, `raw_fetch_logs`, `pipeline_health`, `client_errors`,
`dev_alert_devices`, `apns_jwt_cache`, `app_events`, `app_events_daily`,
`analytics_blackouts`. Human-verified facts live in our own columns
(`teams.manager_name`, migration 085; `teams.fan_name`, 128), per `DATA_SOURCES.md`.

**Access posture:**
- The app's publishable key can call exactly six RPCs: `register_device_token`,
  `register_la_token`, `save_match_calls`, `save_watch_fixtures` (the Champions League
  bell, at most 6 live or upcoming fixtures, docs/CL_NIGHT_DESIGN.md), `log_events` (write-only, capped; since 159 a
  prop key must be `^[a-z_]{1,32}$` and one event's props ≤ 1 KB, else that event is
  dropped) and `delete_app_events` (deletes only the caller's own random install id's
  rows, migration 148; Delete My Data needs it, never revoke it). It has no access to the
  token tables (migrations 106, 120) and reads published content only. `./scripts/db-health.sh`
  §7 fails on any other anon-executable function, matched by full signature.
- Token registration is never refused for volume (migration 160): a global hourly cap
  locked real installs out during a flood, so it now only logs (`pipeline_health`
  `token_register`), and db-health §4 warns on new tokens a day. A per-IP cap waits on
  confirming that `x-forwarded-for` is set by Supabase's gateway, not the caller.
- Every new function needs its own `REVOKE ... FROM PUBLIC, anon, authenticated`
  (CLAUDE.md). Retention sweeps run nightly (`*_retention_sweep` cron jobs; migration 129
  adds inactive tokens and stale Live Activity rows after 90 days).
- Secrets: Vault for the cron key; APNs `.p8` and API keys in the Edge runtime env.
- match-watcher needs only `API_FOOTBALL_KEY`. The routine pairs (`MATCHDAY_ROUTINE_URL/TOKEN`,
  `LIVE_BRIEF_ROUTINE_URL/TOKEN`) are optional: without one, that routine is not fired and
  every live push and Live Activity carries on (a missing matchday pair leaves one
  `matchday_fire` row per side, `status=skipped`, `error_class=not_configured`). Until
  2026-11-03 a missing matchday pair returned 500 for the whole tick.
- JSONB-null trap: `WHERE x IS NULL` misses a JSONB literal `null` (use
  `jsonb_typeof(x)='null'`).

## 10. Cost discipline

Hard rule (CLAUDE.md / BACKFILL_RULES.md): never loop a paid Anthropic API call across
teams. No scheduled job spends the API balance. The only Edge function that can is
**`team-page-generator`** in `full` mode, which requires a single `team_id`; the weekly
prose comes from the `gd-team-page` routine instead.

## 11. Ops / deploy

- When the app looks broken: `./scripts/db-health.sh` first (the `db-health-check` skill
  explains the output), then `RUNBOOK.md`'s push SOP.
- iOS: `xcodebuild -project ios/GoalDigger.xcodeproj -scheme GoalDigger -destination 'platform=iOS Simulator,name=iPhone 17 Pro' build`
- Edge deploy: `cd backend && supabase functions deploy <name> --project-ref cwgpsmbunrocrofziqad --no-verify-jwt`
- DB: `set -a && source backend/.env && set +a && /opt/homebrew/opt/libpq/bin/psql "$SUPABASE_DB_URL"`
- Routines: edit in `goaldigger-routines`, push to GitHub; they run on RemoteTrigger
  schedules (claude.ai subscription).
- Cron key: `scripts/verify-cron-auth.sh`, `scripts/rotate-cron-key.sh` (§5).

## 12. Deeper references

| Doc | For |
|---|---|
| `STATUS.md` | what is live, in TestFlight, paused, open |
| `DATA_SOURCES.md` | which feed fields we trust |
| `TIERS.md` | tier and push-volume design |
| `CUP_COVERAGE_PLAN.md` | how the five cups were added |
| `tools/myturn/CONTENT_PRINCIPLES.md`, `LINGO_OVERHEARD_BRIEF.md` | My Turn editorial rules |
| `IOS_GOTCHAS.md` | iOS and infrastructure traps |
| `RUNBOOK.md`, `DB_BASICS.md`, `MAINTENANCE.md` | recovery, database basics, routine upkeep |
| `AUDIT_FINDINGS.md`, `CHANGELOG_SECURITY.md` | known issues, security history |
| `MAP.md` in each code folder | one line per file, what must not change, which tests cover it (`scripts/verify-maps.sh`) |

Full doc map: `README.md`.
