# PUSH_RULES.md — what is allowed to buzz her phone, and why

**Read this before adding, widening or un-pausing any notification.**

A push is the only thing in this product that takes her attention without being
asked for. Everything else waits until she opens the app. That asymmetry is the
whole reason this page exists as its own file instead of a paragraph somewhere:
the rules were correct but spread across five files in two repositories, and
nobody could see the shape of them at once.

> **The default is silence.** A push has to earn its place against a specific
> moment in her evening. "It is interesting" is not that moment.

Same pattern as `BACKFILL_RULES.md`: one dangerous subject, one page, pointed at
from `CLAUDE.md`. **`./scripts/verify-push-rules.sh` fails if the code and this
page drift apart**, so this is a contract rather than a description — see §6.

---

## 1. Everything that can reach a lock screen

| The moment | What decides | Who gets it | Why it may interrupt her |
|---|---|---|---|
| **A goal** | `match-watcher` → `_shared/goal-push-copy.ts` | **every tier, every competition** | The one push nobody is gated out of. It is the most time-critical fact in the product and the least ambiguous. One short fact from where the goal leaves her team (ahead, level, behind), the scorer and minute first. The title carries her club and its score first ("Arsenal 1-0 Liverpool" at Anfield), never "1-1 to Liverpool"; same for half time and full time (2026-11-01). The body never repeats them (see "Say it once" below). |
| **A goal ruled out** | `match-watcher` → `_shared/var-push.ts` (`match-watcher/var-correction.ts`) | **every tier**, every competition: exactly the phones the goal push reached (both sides' followers, the same floor, `var` beside `goal` in `push-tiers.ts`) | She was told "3-0!" and VAR took it back; if she repeats it to him she is wrong in front of him, which is the one thing this product exists to prevent (five such pushes 21 Oct to 1 Nov, bug hunt 2026-11-03 P-C2; Fulham v Newcastle 7 Nov). As time-critical and as unambiguous as the goal it corrects. Built 2026-11-11 (Anton, 2026-11-10). **Two polls**: the first poll below a pushed goal writes `VAR_WAIT:<score>` and sends nothing; a second poll still below it confirms and queues the push, and a score back up cancels it, so a feed blip never buzzes her. Claims `VAR_PUSH:<score>`, at most once per ruled-out goal. Only for a goal whose push went out (its `GOAL_PUSH:<score>` marker), never on first observation, never off the live statuses. Title is the goal push's format with the corrected score and her club first ("No goal: Chelsea 2-0 Man Utd"); body one line ("Estêvão's goal was ruled out by VAR."; "The own goal was ruled out by VAR."; "That goal was ruled out by VAR." when the stored list cannot name him). |
| **Kickoff** | `match-watcher` → `_shared/push-tiers.ts` | **tier 2+**, and not in early cup rounds | She can see he is watching, so it tells her less than a goal does. A second-round League Cup tie at Lincoln is not an occasion, and a push claiming it is teaches her to ignore the next one. Semi-finals and finals go to everyone. Sent at **T−25** ("kicks off in 25 minutes"), moved from T−30 on 2026-11-03 because the lineup landed at T−29 in all three matches that had logged one. **The lineup line** (`LINEUP_PUSH_ENABLED`, approved by Anton 2026-11-03 to switch on after the T−25 deploy): when `fixture_lineups.note` exists for the follower's own side, that line replaces the body, decided in code by `_shared/lineup-notable.ts`: a regular of substance on the bench ("… is on the bench against Spurs. Ask him why."), one missing from the matchday squad ("… isn't even in the squad"; with the reason in plain words when the stored injuries feed lists him as Missing Fixture for this very match, "… (shoulder injury) isn't in the squad", added 2026-11-29; otherwise no reason, never a guess), an outsider starting (a first league start, or a new name), or ≥ 5 changes; never full-backs. The other side's followers keep the plain body, and a device following both sides (a derby) always gets the plain body. Never an extra push: no note, or a lineup after T−25, means today's body. |
| **Half time** | `match-watcher` → `_shared/push-tiers.ts` | **tier 2+** | The clearest purpose of any push here. During play he is not listening and afterwards the moment is gone; half time is a fifteen-minute window and it closes. Ends with a line she can actually use. |
| **Extra time** | `match-watcher` → `_shared/push-tiers.ts` | **every tier**, every round | A one-off cup tie level after 90 (2026-10-29). It lands when she expects the full-time push and tells her the evening runs another half hour. Sent only on the feed's own `ET`, seen on two polls at the same level score and before 100', so it is never a guess from the competition's rules: the League Cup goes straight to penalties and gets nothing here. Not sent when the shootout starts either; the Live Activity shows it kick by kick and the result push follows minutes later. |
| **Full time** | `match-watcher` → `_shared/push-tiers.ts` | **every tier** | How it ended is the single fact that most shapes the next few hours in her house. Worth an interruption whether or not she has paid. Deep also gets where it leaves them in the league ("Up to 4th."), only when no other league game is still being played. A level cup tie the feed calls finished is held until it says PEN or AET (polled up to 14 hours, mig 145); a result that settles after 23:30 London or five hours after kickoff corrects the cards and does not push (`resultStillNews`). |
| **A match she put a bell on** | `match-watcher/watch-night.ts` → `_shared/watch-push.ts` | **only the phone that set the bell**, every tier | She asked for this match by name (Anton, 2026-12-16): the Champions League night list in the app, a bell per match (docs/CL_NIGHT_DESIGN.md). Kickoff (on the whistle, "Kick-off: Inter v Real Madrid"), goals, a goal ruled out (the same two-poll confirmation as above), half time, full time; neutral copy, home side first, competition in the subtitle, scorer and minute or "Half time." / "Full time." in the body. A phone that follows one of the clubs gets the club push instead, never both: it is skipped for every event its tier gets from the club path, so a Light follower still gets kickoff and half time from the bell. At most 6 bells a phone (`save_watch_fixtures`); a finished match leaves every phone. Never on a first observation. A dry run logged to `pipeline_health` until the `WATCH_PUSH_ENABLED` secret is `1`. |
| **A news card** | `post_news.sh` (~60 guards) → `notification-sender` | significance 2: every tier; anything else: tier 2+ | The only route from the model to a lock screen, and the narrowest. Light gets only the big story (2026-11-01). Eight separate reasons downgrade a card to feed-only (§3); most cards never push at all. The bold title must carry the fact (a name or number the story states), or `post_news.sh` sends it back. At most one per club per three hours on any one phone (`notification-sender`, counted from APNs-accepted sends, per tier: after a tier-2+ push, the club's big story still reaches Light phones, and only them), and nothing from 21:00 UTC until 07:00 London: a card written 06:00–07:00 London is held and the 07:15 sweep sends it. |
| **A tournament card** | same path, a `tournament` feed (`champions_league`, `europa_league`, `conference_league`, `fa_cup`) | **tier 2+** | Goes to every device, so it has to be the knockout night itself, not another club's news. Anton, 2026-11-01: Match-fit and Deep only. **The `league_cup` feed never pushes**; it is read in the feed. |
| **The Monday brief** (type `sunday_brief`) | same path as a news card | **tier 2+** | The one piece that sets up her week rather than reacting to something: the weekend that was and the week ahead, Monday 08:00 London (`gd-sunday-brief`, moved from Sunday 2026-11-01). A Monday-night game is called "tonight". |
| **Kickoff time** | `matchday-reminder`, hourly 07:00–19:00 UTC | every tier, **every round of every cup** | The useful fact is not *that* there is a match but *when*, which is only meaningful in her own time zone. Rendered per phone from `device_tokens.timezone`, never once centrally; the title uses the club's short name. **This is the one pre-game push per match**: a tap opens Matchday › Before. The first run sends; later runs retry only today's fixtures with no row in `matchday_reminders_sent`, until an hour before kickoff (mig 152). It replaced `morning-push`, the 08:00 fallback, and the day-before push, whose code and cron were removed 2026-11-01. |
| **The Live Activity appearing** | `match-watcher` push-to-start at the first live tick | every follower with Live Activities on | Not a separate banner: the alert in a push-to-start is what lights the activity up on the lock screen. It is the feature she turned on, so it is not tier-gated. Ended at full time, or by `la-end-sweep` (mig 135/138) if that end fails. Behind `LA_CHANNELS` (mig 157/158) iOS 18+ phones on app build 16 or later (the only build the channel test has proven, 2026-11-03) start on a broadcast channel instead of a per-activity token: one per side of the fixture (home followers, away followers, neutral for both or neither), chosen by the token's `team_ids`; same start alert, and the updates and end go out as one broadcast per channel with the same priority and no alert, so nothing new buzzes. **The live take** (docs/LIVE_TAKES_PLAN.md phase 1, 2026-11-03) is the `note` line under the score at ~30', half-time and ~70': a **silent update**, decided in code (`_shared/match-take.ts`, `_shared/la-notes.ts`), never an alert, sent only to followers of the side it is about (a device following both sides or neither gets none). Where no take holds, the note is the **match line** (`_shared/match-line.ts`, 2026-12-25): a line about this match for home, away and neutral alike, a new one after a goal or red card and otherwise every six to twelve minutes, just as silent. A note change alone goes at priority 5; a goal or the change to HT clears the take, and the end never carries a line. |
| **A Live Activity channel test** | `la-channel-test`, called by hand from SQL | **one named phone** (a push-to-start token prefix) | Not for her. Starts a fake Arsenal v Liverpool card on Anton's phone to learn whether shipped builds accept a channel start (docs/LIVE_ACTIVITY_PLAN.md, "Channel test procedure"). No cron, no fan-out. |
| **The lineups** | `match-watcher` → `_shared/lineup-notable.ts` | **no push of its own**; rides in the kickoff push above when `LINEUP_PUSH_ENABLED` is `1` | Built 2026-10-27. Fetched T−75 to T−10, logs the line (a regular of substance out, an outsider starting, ≥ 5 changes; never full-backs) to `pipeline_health` stage `starting_xi_fire`, target `lineup:<fixture>`, and keeps it in `fixture_lineups.note` (mig 151). With the secret set the line **replaces the T−25 kickoff body** for that side's followers only (`withLineupNotes`, `bodyForDevice`); it never adds a push. With it unset this is a dry run. |
| **A consequence card** (title won, relegated, a place clinched) | `match-watcher` writes it | **nobody — feed only** | 2026-11-01 (LOCK-02-12): the sender skips any row with a `consequence_type`. Where her own club's result leaves it in the table rides on the full-time push instead, for Deep only. |
| **A crash / backend alarm** | `client-error-alert` | a developer phone (`dev_alert_devices`) | Not for her at all. Called by `notification-sender` on an APNs auth failure, and by `check_pipeline_heartbeat()` (every 5 minutes), which since 2026-11-01 includes a live match whose feed has not moved for 8 minutes (mig 153). No model, nothing to do by hand. `dev_alert_devices` was empty until 2026-10-25 — every alarm before then reached nobody. |

Tier names are in `TIERS.md`: `1 = Light`, `2 = Match-fit`, `3 = Deep`. The
integer direction is load-bearing — flipping it silently demotes every device in
production.

**Say it once, and say which competition** (Anton, 2026-12-16: "giving the info
twice, like 2-1 Arsenal vs Bournemouth and then the push starts with the same
line almost"). Every push about one match carries an APNs `subtitle` naming the
competition, `pushSubtitle` in `_shared/league-helpers.ts`: "Premier League",
"Champions League", "League Cup, quarter-final" when the round is known. That is
kickoff, goal, a goal ruled out, half time, extra time, full time (stamped once
in `match-watcher/alerts.ts`), the kickoff-time
reminder, and a `matchday` card from its `league_id`; news cards and the Monday
brief get none, and the retired World Championship none. The Live Activity
start alert gets none either: Apple documents only a title and body there, and
a rejected start push would cost the whole Live Activity. The title keeps the
score and the teams; the body never repeats the title's score or names both
teams. It is the scorer and minute when known, what it means ("Still in front.",
"Out of the League Cup."), and the line to say. The competition is never a
body clause any more; what a cup result means still is.
`_shared/push-copy.test.ts` checks every push type and prints what the lock
screen shows for a fixed set of fixtures.

### What is NOT in this table

There is no model anywhere in a push path. Every line above is either
deterministic code or a card that already passed the guard ladder before it was
allowed near this list.

---

## 2. Published, and deliberately never announced

The interesting half. Each line is a decision that silence serves her better.

| What | Why it never pushes |
|---|---|
| **The full-time article** (`gd-matchday`) | `match-watcher` pushed the result seconds after the whistle. The article is what she opens *from* that push, not a second interruption about the same event. Two alerts for one event is how people turn notifications off. |
| **Small facts** (`gd-insider`) | It exists to make the app worth opening on a quiet day. Pushing it turns a nice surprise into a daily demand on her attention. |
| **The weekend quiz** (`gd-saturday-quiz`) | An invitation to play is a request, not news. |
| **Player cards** (`gd-player-dossier`) | Reference material. Nobody wants to be told reference material was updated. |
| **The club page** (`gd-team-page`) | An alert saying a page changed is an alert about our own maintenance. |
| **The live brief** (`gd-live-brief`) | The app polls it while the match is on. She is already watching. |
| **A follow-up to a story already on her feed** (`post_news.sh` same-story update, 2026-10-29) | The card is rewritten in place and moves to the top of the feed instead of a second card arriving (three Kane cards in a row was the evidence). A story pushes at most once: if the first card pushed, the update is silent and `pushed_at` stays; if it never pushed, the update may push only by passing every downgrade in §3, and otherwise gets `push_eligible=false` so the hourly sweep cannot find the fresh `published_at`. The test is `same_story()` in `goaldigger-routines/fact_checks.py`. |

For the last five of these the absence is structural, not configured: those
routines have **no push path at all**. That is the strongest available form of
"this must not push" — not a rule that could be flipped, an absence of wiring.

---

## 3. The eight downgrades

A card passes every correctness guard, is published to the feed, and still does
not push. These are product judgements, not correctness ones, and every one was
added after a real complaint or a real audit. All eight live in `post_news.sh`
and set `push_eligible=false` before the insert.

| Reason (the literal `force_reason`) | Added because |
|---|---|
| `non-football celebrity reaction` | 2026-05-22: Lewis Hamilton crying at Arsenal, and Prince William drinking with Villa players, both pushed. The prompt-level rule was read and ignored, so it is enforced in the script. |
| `international duty written for a PL club` | Broadened 2026-06-05 after Maguire, Salah, Foden, Palmer, Kulusevski and Son all leaked as pushes on their *club* feed. |
| `speculative transfer/manager rumour` | 2026-05-28, an Arsenal user on three rumour pushes in 36 hours: "Nobody cares. Nothing of value here." Confirmed signings still push. |
| `opaque-teaser headline` | A push that conveys a reaction without the news — "it's already written" — is bait without the payload. |
| `quiet hours (21:00–05:59 UTC, PL clubs)` | The 00:30 run produced 32% of August's PL pushes between 23:37 and 00:03 London, against a store listing that promises "we don't send at 3am". **A downgrade, not a queue:** a delayed push arrives detached from what caused it. The one exception is the last stretch of the morning: a card written between 06:00 UTC and 07:00 London (the 06:30 UTC run, in winter) is held, and the hourly sweep sends it at 07:15 London (2026-11-01). |
| `matchday article (FT push already sent by match-watcher)` | See §2. |
| `matchday preview (the kickoff-time reminder already went)` | 2026-11-30: "Arsenal host City today" pushed at 07:41, 41 minutes after the 07:00 reminder said the same; three such pairs in November (Arsenal 21 + 29 Nov, Newcastle 29 Nov). The reminder is the one pre-game push (§1). Feed-only when a PL club's card (not the Monday brief, which keeps its own push and says "tonight" by design) has push copy saying today, tonight, this afternoon or this evening, a **title** about the match (it says that word, or names today's opponent), and a fixture the reminder covers (league or covered cup, not postponed) kicks off later that London day. Real news that only closes on "tonight" ("Xhaka cleared … They host Brentford tonight") still pushes. A 60-day replay silenced exactly the three pairs and nothing else. |
| `transfer/injury claim on colour sources only` | 2026-10-30: a Spurs injury card sourced to mirror.co.uk alone pushed (bug hunt R-6). The two-source rule asks for a rewrite on attempt 1 but, like every quality rule, publishes on attempt 2, so a signing or an injury that no record host (BBC, the Guardian, the Premier League, a club's own site, Sky except for a transfer) carries among the links the run actually read still reaches the feed and never a lock screen. Two independent colour hosts are enough to publish, not to push (Anton, 2026-11-04). |


---

## 4. Where each decision actually lives

Five files, and nothing else may send a push to her (plus a test harness that reaches one named phone).

| File | Decides |
|---|---|
| `backend/supabase/functions/match-watcher/alerts.ts` | The live-match pushes (full time in `full-time.ts`, the send in `push.ts`), and `var-correction.ts` for a goal ruled out (the two-poll confirmation, queued from `alerts.ts`). `watch-night.ts` sends the Champions League bell, to the phones in `device_tokens.watch_fixture_ids` only. |
| `backend/supabase/functions/_shared/push-tiers.ts` | Which tier and which cup rounds get the framing pushes. A goal, and the correction for a goal ruled out, bypass it. |
| `backend/supabase/functions/notification-sender/index.ts` | The single gate for everything written. Claims before sending, one push per club per three hours per tier (`notification-sender/throttle.ts`), quiet hours, tier filter, skips consequence cards and the League Cup feed, pages past 1,000 rows. |
| `backend/supabase/functions/matchday-reminder/index.ts` | The one scheduled push. |
| `backend/supabase/functions/la-channel-test/index.ts` | Nothing for her: a hand-run Live Activity test that reaches one named phone. |
| `goaldigger-routines/post_news.sh` | The eight downgrades in §3, the fact-in-the-title check, and the morning hold. |

`_shared/apns-client.ts` is the only way to reach APNs, so **"can this file send a
push?" is answerable with one grep**, and §6 does exactly that.

`routine-ingest` (the routines' credential path, 2026-11-04) decides nothing here: its
`notify` action forwards a routine card published in the last hour that has not pushed
to `notification-sender`, exactly as `post_news.sh` did with the service key, and every
rule above still runs there.

---

## 5. Adding a new push

1. **Name the moment.** Not the content — the moment in her evening it lands in.
   If you cannot write that sentence, there is no push here.
2. **Compare it to a goal.** A goal is time-critical and unambiguous. Almost
   nothing else is, which is why almost everything else is gated or silent.
3. **Default it to feed-only** and let evidence argue it up. Every entry in §3 is
   a push that shipped first and was walked back after a complaint.
4. **Decide the tier in code, not in a prompt.** Lesson 77: a soft rule in a
   prompt was read and ignored on its first live fire.
5. **Add the row to §1 and run `./scripts/verify-push-rules.sh`.** It will fail
   until this page knows about your sender.
6. **Run `./scripts/verify-push-eligible.sh` after the next news fire** — any
   `push_eligible=false` item with a `pushed_at` or an `apns_send` row is a
   violation of the contract in §2.

---

## 6. The check that keeps this page honest

```bash
./scripts/verify-push-rules.sh
```

Eighteen root documents in this repo are marked historical because they stopped
matching the code and nothing noticed. This one is checked:

- every Edge function importing `_shared/apns-client.ts` is named in §4
- every `force_reason` string in `post_news.sh` appears verbatim in §3
- the tier floor for each live event in `push-tiers.ts` matches §1
- `notification-sender`'s tier floors (Monday brief, tournament, news by significance) match §1
- `match-watcher/watch-night.ts` selects on `watch_fixture_ids` and never fans out by `team_ids`

If you add a sender, widen a tier or invent a downgrade, the script fails and
names the line. Update this page in the same change — same rule
`MAINTENANCE.md` §5 already applies to `DATA_SOURCES.md`.

_Written 2026-10-08, revised the same day when the dead World-Championship pause was deleted, from `ARCHITECTURE.md` §5, `TIERS.md`, `push-tiers.ts`,
`notification-sender/index.ts` and `post_news.sh`. The shape is Model 4 of the
system map._
