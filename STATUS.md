# GoalDigger: status

What is true on **2026-12-25**. How it works: [ARCHITECTURE.md](./ARCHITECTURE.md). Known issues: [AUDIT_FINDINGS.md](./AUDIT_FINDINGS.md). Rules for anyone working here, agents included: [CLAUDE.md](./CLAUDE.md). Keep this file to one page; history goes to git.

## Before that: 2.2 (12)

- Released 2026-09-19 (Apple's lookup feed). Free, no in-app purchase. iPhone, iOS 17+.
- Scope: the 20 Premier League clubs, up to two followed per device. Matches covered in the Premier League, Champions League, Europa League, Conference League, League Cup and FA Cup. The World Championship is retired (countries inactive, `CountryFollowing.isEnabled = false`).
- Content comes from claude.ai routines (schedule: the goaldigger-routines README, "Schedules, in one place"). The `gd-maintenance` routine checks the system on Tuesdays and Fridays ([MAINTENANCE.md](./MAINTENANCE.md)).
- **The claude.ai account that runs every routine is closing (noted 2026-10-07).** When it goes, all content and gd-maintenance stop and `match-watcher`'s routine URLs go dead. Every routine's config and the rebuild steps are in goaldigger-routines `REBUILD.md` + `triggers/`.
- Server-side, so 2.2 users already have it:
  - live kickoff, goal, half-time and full-time pushes for followed clubs in all six competitions, gated per tier (`_shared/push-tiers.ts`); half-time and full-time end with a line to say;
  - Live Activities for club matches and cup ties;
  - official squad numbers (migration 127) and fan names (128);
  - the 2026-10-04 backend QA fixes (migration 129: payload caps, registration rate limits, retention sweeps), and the server functions' caller check narrowed to the cron key and the service key (2026-10-07).
- Known in 2.2, fixed in 2.3: changing "Your Mode" in Settings never reaches the server, so push volume does not change.

## Live on the App Store: 2.4 (21)

Released 2026-11-14, 18:20 UTC (Apple's lookup feed), the day it was submitted. Privacy label updated (Product Interaction and Device ID: tracking yes, not linked), carrd policy updated, new screenshots and search asset (`goaldigger-marketing/.../concepts/appstore/`).

## Before that: 2.3 (16)

Replaced by 2.4 on 2026-11-14. Submitted 2026-10-07 (builds 13 to 16 went to TestFlight from 2026-09-30).

- **Pre-game** in My Turn, opened once per new fixture: "Get to know {opponent}" (a two-option quiz), "7 words for the game" (an Overheard round) and "Prepare some sayings for the game" (a slip of up to seven lines, marked "came up" after full time).
- Lingo: Overheard rounds with two options, plus a 158-word dictionary.
- His Team: manager portraits, a ones-to-know carousel, shirt numbers.
- First run lands on the followed club's feed. The paywall and the football-knowledge step are gone from the code.
- 2026-10-04 QA app fixes: privacy manifest (`PrivacyInfo.xcprivacy`), a push token request on every launch, Live Activities only after onboarding and with a stale date, a complete Delete My Data, Dynamic Type and VoiceOver fixes.

## In a PR, not merged: 2.4 (17), Matchday tab

Branch `claude/matchday-tab`. Nothing deployed until the PR is kept.

- Tabs: Feed · Matchday · his club · My Turn. Settings is a gear on Feed and the club page.
- Matchday › After: the game just played, from a `last_match` card match-watcher writes at full time (needs the match-watcher deploy). Matchday › Before: Pre-game, moved out of My Turn.
- The full-time push opens After; the day-before push and "Pre-game ›" open Before.

## 2026-11-01 to 11-04: council decisions, live features, first bug hunt

Server and routine changes are live; app changes shipped in 2.4 (live 2026-11-14).

- **App council round 2** (113 decisions): Matchday follows the switcher's club and shows the live score; club page trimmed (After card moved to Matchday, injured key players marked "Out", form letters, season inside "How they're doing"); My Turn order Say This · Lingo · Quiz with "More packs"; offside explained one way everywhere; skeletons with shimmer while pages load; "Before the match" stamp on pre-match cards; shootouts count as W/L.
- **Pushes**: goal and full-time copy per side with no lines about him; Light gets only big news; tournaments (not the League Cup) to Match-fit and Deep; nothing before 07:00 London; one push per club per 3 h; the matchday reminder for every cup round; the Monday brief at 08:00 London; "kickoff soon" at T−25 with the lineup line on.
- **Live Activity**: status in words, a dimmed score with "No update since …" when stale, broadcast channels on iOS 18+ (build 16 and later, per side), live takes as a silent note at 30', half-time and 70' (rules tuned on real Champions League matches), a frozen-feed alarm.
- **Portraits**: 111 manager and player portraits re-rendered at 900 px.
- **Bug hunt** (`.claude/skills/bug-hunt/`, first run 2026-11-03): findings were reproduced and fixed the same week; the report is kept outside this public repo. Lessons for others: [OUTAGE_LESSONS.md](./OUTAGE_LESSONS.md) part 2.

## 2.4 (18), TestFlight 2026-11-04 (now live as 2.4 (21))

Uploaded 2026-11-04 from 37f402b (this week's work included). App Group verified on the app
and the notification extension in the archive.

- Usage tracking: 23 events into `app_events` (migrations 142–144), weekly digest
  `scripts/tracking-digest.sh`, Meta `activated` event. Plan and status:
  [docs/TRACKING_PLAN.md](./docs/TRACKING_PLAN.md).
- `push_delivered` from a new Notification Service Extension: shows push-only users
  (active / passive / quiet per week). Verify on a phone: the simulator never runs it.
- Onboarding's notifications step shows an example push and the live score.
- Server side, already live: Live Activity minute-only updates at priority 5.
- Before submitting: App Store Connect privacy answers (Product Interaction: Analytics +
  Third-Party Advertising, tracking yes) and the policy paragraph on carrd (TRACKING_PLAN
  "Step 3").

## On the branch for the next build

- Feed cards end at the bottom of the screen, so "Your move" no longer runs under the iOS 26 tab bar.
- A Feed banner when notifications are off ("Not now" hides it for two weeks).
- Onboarding shows his team, the manager and how it works before asking for the mode, notifications and the calendar.
- One name, "Pre-game", for the section; "Pre-game ›" on His Team opens it.
- My Turn: one "Your lines" list for slip lines and saved Say This lines; "Get to know {opponent}" only in Pre-game; no "X of Y got" counters in Lingo.
- The tracking prompt says "free", not "free to try".

## 2026-12-16: pushes, club history, weekly recap, Champions League night

- **Live on the server:** every match push carries the competition as its subtitle and no longer repeats the title (PUSH_RULES §1). Migrations 172–175 applied. `match-watcher` deployed with the Champions League watch path; bell pushes are a DRY RUN until the secret `WATCH_PUSH_ENABLED=1` is set.
- **Routines main:** gd-sunday-brief writes a facts-only `weekly_recaps` row before the briefs push (step 0a2). The prose step is off until `recap_checks.py` is an allowlist. `routine-ingest` deployed 16 Dec.
- **In the code, needs an app build:** club history page (Arsenal only, `Resources/ClubHistory/`), weekly recap page (`Views/Recap/`), Champions League night section and bells (`Views/Matchday/ChampionsNightSection.swift`).
- **25 Dec, live on the server:** migration 177 (`match_status_state.live_detail`), and the club page stays on a match while it is played, so "Get to know" keeps the right opponent (every build). **Needs the app build:** the tab reads Study, Before is only "Get to know {opponent}", the live card opens a match page, and during a match Matchday shows "Ongoing" and "Before {next}" (After waits for the whistle). Before that build, compare `live_detail` from one real match with BBC (`DATA_SOURCES.md`, `/fixtures?ids=` is unverified live).
- **25 Dec, bug hunt before the next build** (report local, `docs/bug-hunt/`). **Live:** migrations 178 and 179 (ages from birth dates, January movers start at zero, postponed Champions League games come back; Ipswich's caretaker, Arsenal as champions, Joshua King's age, six form lines). Migration 180 (the Ipswich card about Anthony Barry). `match-watcher` and `live-brief-current` deployed 09:16 UTC: a goal push never names the previous scorer when the feed lags. Routines `main` at 37ad5b1. App fixes ride in the next build.
- **25 Dec, always a line on the Live Activity** (`_shared/match-line.ts`, docs/LIVE_TAKES_PLAN.md "The match line"): every build, no app update. Deployed 25 Dec 11:45 UTC; all 20 club pages hold `say_facts`. Not yet seen in a real match: first is Aston Villa–Leeds, 26 Dec 12:30 UTC.
- **Finding code:** `WHERE.md` (feature to files) and a `MAP.md` in every code folder, both checked by `verify-maps.sh`.
- **Before that build:** apply migration 176 (polls league 2 on nights with no English club; from then deploys are refused about 17:15–23:00 UTC on CL nights), run bug-hunt, the other 19 club histories, Codex job `2026-12-16-hist1` (19 stickers, not claimed yet).
- **First real CL night:** 19 Jan 2027. Check `pipeline_health` for `watch_*` rows before setting the secret. Whether `/fixtures/statistics` fills mid-match for non-English games is unverified (DATA_SOURCES.md).
- Design notes: `docs/PLAN_2026-12-16.md`, `docs/CL_NIGHT_DESIGN.md`, `docs/RECAP_DESIGN.md`.

## 2026-11-08: Anton's bug report

- The narrower `gd-env` allowlist (11-06) blocked RSS and API-Football; gd-news and gd-matchday wrote nothing for 56 h while every run read SUCCEEDED. The allowlist is restored; a blocked fetch now exits 3 and the heartbeat alerts on it, on a news-only silence and on a fire with no card after 45 min.
- Live in routines (38deca0): gaps copied from `table_position`, streak and venue checks, talking points that are lines she says, headlines never trimmed, quotes need a source.
- Live on the server: After cards tell comebacks and blown leads, the say line comes from the goals, no "Ask him" lines in the templates (all 20 current cards recomputed); the standings card carries the API's date and clubs on fewer games; migration 170.
- 2026-11-10: the say line comes from 54 situations (`_shared/say-lines.ts`; score-only fallback 67% → 9% on 60 days of matches). Shot, save, xG and red-card situations read `/fixtures/statistics`, which DATA_SOURCES.md still lists as unverified.
- In 2.4 (19), uploaded to TestFlight 2026-11-10 from b3b90f2: the goal list on the first Matchday screen, the table caption, "Monday brief", and the feed card back to the full-screen 65/35 split (build 18's smaller dark zone was not asked for).

## 2026-11-10: code made for agents

- Live (match-watcher v127 and five more, 13:49 UTC): `classifyFinish` (`_shared/finish.ts`) is the one reading of a finished match for the FT push, the After card, the say line and Called it. The comeback leads before the late winner, stoppage time reads "in stoppage time", nothing claims a comeback after extra time or penalties (0 disagreements on 224 sides, from 14). Three After cards recomputed.
- match-watcher (3,666 → 41-line `index.ts` plus modules) and team-page-generator split as pure moves; TeamPageView (1,747 → 344) ships in the next build.
- `./scripts/check.sh` runs every check; no new code file over 400 lines and listed big files may only shrink (`verify-file-size.sh`, pre-commit); a `MAP.md` in six code folders (`verify-maps.sh`); agents by job in `.claude/agents/` (rules in CLAUDE.md).
- First real match after the deploy: compare the FT push text with the After card.

## 2026-11-10 evening: Anton's Matchday and club-page feedback

- Live on the server: "Say this before" (`_shared/pre-say-lines.ts`, written to `next_fixture.talking_point` by team-page-generator, no model call); `call_outcomes` on the `last_match` card so goal and half-time sayings can show "came up"; `routine-ingest` stores `manager.question` and drops `talking_point` (routines main 910c57e asks for the question; all 20 seeded by hand); migration 171 (`matchday_action`).
- In the next build: crests per goal on After; Spartan Black + Jakarta only (Cormorant removed, no italics in the boxes); stickers fade at the bottom and 132 got the top of their outline back (`tools/portraits/cap_top_outline.py`), four wrong stickers removed; quiz answer box restyled, Previous/Next review; the seven words open on two about the game; sayings name the opponent (`lineTemplate`); "Ask him:" on the manager card, bigger portrait; Likely loss on Before; Out chip in "Get to know"; calendar label on two rows; Coming up header stays put; onboarding How it works rewritten.
- Before the next build: publish the My Turn content (`lingo.json` 2026-11-10.1 carries the templates) and run bug-hunt.

## 2026-11-11: 2.4 (20) in TestFlight, bug-hunt fixes

- **Uploaded** 2.4 (20) from e98f71f after the bug hunt (`docs/bug-hunt/BUG_HUNT_2026-11-10.md`, local) and its fixes: quiz Next double-tap gate, answer box scrolls at large text, "Le Fée", clean-sheet tag, plus everything in the 2026-11-10 evening section. gd-reviewer: SHIP.
- **Uploaded** 2.4 (21) from b6dc396: build 20 plus the four re-rendered stickers (Edward, E. Martínez, D. Phillips, M. Ellborg; Codex PR #40). This is the one to submit.
- **Live:** server fixes (one favourite per page, manager change nulls the question, scorer tie-break).
- **Waiting on Anton:** `git push origin fix/hunt-2026-11-10:main` in goaldigger-routines (tenure shapes, position/form checks on team page prose, question guards, post_news enum + 900-char log, "white." rule; 327/327 guard tests). The VAR correction push is live (seen since 20 Nov). Title format open: keep "No goal:" first?
- **Open for Anton:** remove worktree `distracted-hypatia-a88d73` (one untracked plan file). Stickers to re-render: Alysson Edward (Villa #47), Emiliano Martínez (Chelsea GK #1), D. Phillips (Hull GK #12), M. Ellborg (Sunderland GK #31).
- **Low notes left:** a correction can follow a goal push whose send failed after its marker was claimed (rare, still true); iOS surname particles lack El/Dos/Del/Mc.
- **Watch** 2026-11-21, the first match on the split match-watcher: the first `watch` row, `fixtureErrors`, FT push vs After card, `call_outcomes`, any VAR correction.

## Paused, and why

- **Lineup line in the kickoff push** (LOCK-02-14): the push moved from T−30 to T−25 on 2026-11-03 (the lineup landed at T−29 in the first three matches that logged one). Behind the `LINEUP_PUSH_ENABLED` secret; Anton approved switching it on after the T−25 deploy. A derby follower always gets the plain body.
- `content-generator` and `content-reviewer` Edge Functions: dormant by design. All live content comes from routines.
- `gd-news-wc` is off and `gd-champions-league` is retired (Europe is `gd-europe`).
- **Meta ads**: every ad paused since 2026-12-04, no budget. When budget returns: run on installs 1-2 weeks, then switch the goal to `activated` (about 50 a week needed).

## Open

- No full-time articles since 2026-09-20 because no followed club has played since then: the international window runs to the weekend of 10 October. Not a fault.
- `gd-season-state` last wrote `team_season_state` on 2026-09-07 and that table still lists last season's fixtures. The app only reads it for country follows (switched off) and the unreachable season primer; the "season so far" card comes from the team page. Retire the routine or point it at 2026-27.
- The `gd-maintenance` cloud environment (`m-gd-env`) reaches PostgREST and the photo CDN but not raw Postgres (HTTPS-only proxy), so its `cron.*` and catalog checks stay blocked.
- My Turn copy says he/him for every relationship type (deferred, NEW-9).
- Privacy policy: new text in [docs/PRIVACY_POLICY_DRAFT.md](./docs/PRIVACY_POLICY_DRAFT.md), not published; Settings opens the site's home page.

## Next

1. Rotate the DB password (goaldigger-routines REBUILD.md, "Switching to routine-ingest", step 4); the service key is done. Then update `SUPABASE_DB_URL` in the gd-maintenance environment `m-gd-env`, which holds it.
2. Publish the My Turn content (2026-11-04) with `tools/myturn/publish_content.sh`.
3. Publish the privacy policy at its own URL and match the App Store privacy label to the privacy manifest.
4. Decide `gd-season-state`: retire it or move it to 2026-27.

## History

Until 2026-10-07 this file was a running log; read it with `git show 62403dd:STATUS.md`. Do not act on the recovery steps in that version: the cron key rule changed (IOS_GOTCHAS.md §14). Phase log to 2026-06-12: [IMPLEMENTATION_PROGRESS.md](./IMPLEMENTATION_PROGRESS.md). Security history: [CHANGELOG_SECURITY.md](./CHANGELOG_SECURITY.md).
