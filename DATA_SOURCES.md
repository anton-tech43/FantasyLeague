# Data sources: what we trust, and what we do not

GoalDigger states facts about real football to someone who trusts the app. Every one of those facts comes from an upstream feed we do not control. **Not all of them are trustworthy, and the untrustworthy ones do not announce themselves** — they return HTTP 200 with a well-formed, confident, wrong answer.

This file records, field by field, what each feed gets right and what it gets wrong, with the evidence and the date we checked. Read it before you write code that reads a feed, and before you believe a number the app is showing.

The companion process is the `stale-data-audit` skill (`.claude/skills/stale-data-audit/SKILL.md`), which re-checks all of this after every transfer window and season rollover.

## The rule

**Never let a single upstream feed be the last word on a fact a customer would notice being wrong.**

When a feed proves unreliable for a field, that field moves into our own database as a human-verified column with a `*_verified_at` timestamp, every consumer reads our column instead, and the skill owns re-verifying it. That is what `teams.manager_name` is (migration 085). Do not "improve the heuristic" against a feed that has already been shown to omit the answer entirely.

## API-Football (`v3.football.api-sports.io`)

Fetched every 2 hours per club by the `data-fetcher` Edge Function into `raw_fetch_logs` (`source = api_football_*`). Everything below was checked on 2026-09-06 against the live feed and against the web.

### Trusted

| Endpoint | Used for | Why we trust it |
|---|---|---|
| `/fixtures?id=` `?team=&next=` `?team=&last=` | kickoff times, scores, status, results | Drives `match-watcher` every minute. Verified live all season, including in-play status transitions. |
| `/fixtures/events` | scorers and minutes | Backs the live match box and full-time articles. Correct on the matches we watched. |
| `/standings` | league table, position, points, played, form | Verified 2026-09-06: 3 games played, table matched the real one. Occasionally returns an empty array for a few minutes during a nightly cache refresh, so **always walk back to the newest non-empty snapshot** (`buildStandingsCard`, `fetch_team_page.sh`). |
| `/players/squads` | who is at a club, position, photo (not the shirt number: see `official-squads` under Not trusted) | The basis of `sync_players_from_squads()` (migration 084). Cross-checked against transfers we could verify independently; it correctly had Bruno Guimarães at Arsenal after his summer move. Names come abbreviated (`V. Gyökeres`), so **match on surname**, never on the full string. **A squad can carry a name that is not at the club**: on 2026-09-08 Arsenal's payload listed I. Meslier, a Leeds goalkeeper (one stray in 786 rows, and no player was in two squads at once, so it is the feed, not our dedupe). He has no minutes for the club, which is how you catch it — anything customer-facing should read `players` with `minutes > 0`. |
| `/players?team=&season=&page=` | appearances, minutes, starts, goals, assists, cards, saves, nationality, age per player | Fetched once a day (~40 calls), synced by `sync_player_stats_from_raw()` (migration 095) into `players.appearances` / `players.minutes`. Sane on 2026-09-08: Arsenal's four ever-presents at 364 minutes, the bench in double digits. **`statistics` is an array with one entry PER COMPETITION**, not a season total — `statistics[0]` is whatever competition the feed lists first (the Community Shield, for Arsenal), so sum the entries whose `team.id` is the club's. Only players with a stats record come back (22 of Arsenal's 39 squad rows), and `paging.total` is honest. Since migration 100 (2026-09-09) the counting stats are synced too, summed per club; `league_goals`/`league_starts` are league 39 only. **`games.rating` is the feed's own model** (a minutes-weighted mean lands in `players.rating`): show it as "rated 7.3 by the stats feed", never as a fact about form. `games.captain` was false for every Arsenal player on 2026-09-09 including Ødegaard, so a false there proves nothing. |
| `/fixtures/statistics` (**unverified**, added 2026-10-07) | shots, shots on target, possession, expected goals at full time, for Matchday › After's "three numbers" | One call per finished game in match-watcher (`_shared/last-match.ts`). Not yet checked against a broadcaster: treat as unverified until one matchweek has been compared by hand. Missing types are skipped, so a cup tie with no stats still gets a card. **Since 2026-11-01 sampled 4x per covered match** (30', HT, 70', FT; live takes phase 0, stored in `match_status_state.stat_snapshots`), and corners, fouls, yellow/red cards and goalkeeper saves are read too. A count type listed with a `null` value is read as 0 (assumed to be the feed's "none"); a type not listed stays missing. **Still unverified**, the assumption included, until the BBC/Sky comparison in docs/LIVE_TAKES_PLAN.md phase 0 is done. **Since 2026-12-16 also customer-visible for Champions League matches with no English club** (`match-watcher/watch-line.ts`, the stat line on the CL night list, `watch_fixtures.line`): whether the feed fills it mid-match for those games is itself unverified; an empty answer is a silent line, and `pipeline_health` rows `watch_take:<fixture>:<moment>` say which. |
| `/fixtures?ids=` (**unverified**, added 2026-12-25) | cards, missed penalties, ruled-out goals, shootout kicks, possession, passes and shots on target for the match page behind the live card | One call per two minutes for every followed match in play (`match-watcher/live-detail.ts`), stored in `match_status_state.live_detail`. The documentation says events and statistics come inline; not yet seen on a live match of ours, nor compared with a broadcaster. Goals are not read from it: the page uses `goal_events`, which is held to the score. |
| `/injuries` | who is out | Club-correct: every record for a club names that club's own players. See the caveat below on shape. |
| `/predictions?fixture=` | both sides' form and season record (clean sheets, failed to score, biggest win and loss, penalties, formations lined up in), and the previous meetings between the two clubs | Re-enabled 2026-09-23 for the matchup card. The factual half agrees with `/standings` and `/fixtures`: checked for Arsenal v Leeds, Arsenal's form and 3 clean sheets matched the table. **Its `predictions` block is the feed's own model, not a fact** — see below. |

### Not trusted

**`/coachs` — do not use it to decide who manages a club.** Two independent failures, both silent:

1. **It omits sitting managers entirely.** On 2026-09-06 the endpoint had no record of Marco Rose at Bournemouth, Enzo Maresca at Manchester City, Matthias Jaissle at Newcastle or Oliver Glasner at Nottingham Forest. Each man's own `/coachs?id=` record still listed his *previous* club. No query against this feed could have produced the right answer.
2. **It lists assistants and caretakers as open appointments.** Records carry `career[].end = null` for assistant coaches, so "the most recent open stint at this club" resolves to the assistant. That is how the app came to show J. Tindall at Bournemouth, L. Baines at Everton and Bruno Saltor at Spurs as head coaches — six of eighteen manager cards were wrong.

**Instead:** `teams.manager_name`, `teams.manager_photo_url`, `teams.manager_started_on`, `teams.manager_verified_at` (migration 085), verified against `premierleague.com/en/managers` plus one independent source. `team-page-generator`, `fetch_team_page.sh` and `post_team_page.sh` all read that column, and `post_team_page.sh` rejects any payload naming a different manager. The only thing we still take from `/coachs` is the **photo path** — `media.api-sports.io/football/coachs/<id>.png` serves a correct headshot even for a coach whose club record is stale, once you have resolved the id via `/coachs?search=` and confirmed the person.

**Shirt numbers in `/players/squads`.** The pre-launch audit on 2026-10-02 found about 30 wrong (Mitoma 22, officially 7), and youth players listed who are not in the registered squad. **Instead:** the `official-squads` Edge Function (migration 127) runs daily at 05:50 UTC, after the squad sync that would otherwise put the feed's numbers back. It reads the Premier League's own squad list per club, writes the official number to `players.official_number` and over `players.number` (which every reader uses), and sets `players.in_official_squad`; the app leaves a man marked `false` out of its questions. A man with minutes whom the name matcher cannot pair stays unknown rather than marked out.

**A level "FT" in a cup tie that must have a winner.** On 2026-10-27 Fleetwood v Arsenal (League Cup, last 16, single leg) came back as `status.short = "FT"`, "Match Finished", elapsed 90, 1-1, `score.penalty` null — for a tie Arsenal lost on penalties. The shootout never appeared in the payload we polled. match-watcher trusted it: the full-time push, the club page's post-match card and Matchday › After all said "drew 1-1" and "a point away from home". **Instead:** match-watcher holds a level FT in a single-leg tie (`isSingleLegTie`) as a break — no full-time push or card, polling continues — until the feed says PEN or AET; if it never does, nothing claims a result. The news routine, reading the press, had it right. Our own two-hourly fetches show the rest: still "FT" 1-1 at 22:00, "PEN" with `score.penalty` 5-3 (home first) by the 06:00 fetch, nothing between. Since 2026-10-29 the held row is polled every tenth minute for up to 14 hours (mig 145) so the cards are right by morning, and a result that arrives after 23:30 London corrects them without a push.

**A level score on a PEN fixture is not a draw.** `recent_results` and `recent_by_competition` carry `result` (W/D/L, the shootout's) and `pen_team`/`pen_opp` (`sideResult`); `fetch_team_page.sh` gives the routine the same. Fleetwood v Arsenal 1-1 was an Arsenal loss, and the calendar said D.

**When we did not see the end, we do not say how it ended.** `match_status_state` used to file every row still unfinished four hours after kickoff as `ABD`; three games played during the 24 Oct scheduler outage became "abandoned". `reap_stuck_matches()` (migration 147, daily 05:00 UTC) copies the end from the clubs' own `fixtures_last` snapshots, and writes `NOBS` (not observed) only when the feed has none either, then looks again each morning for 14 days.

**Does `score.penalty` move live during a shootout? Unknown.** API-Football stamps no wall-clock time on a shootout kick (the events carry elapsed 120 and the comment "Penalty Shootout", nothing else), so the only evidence is what each poll saw. match-watcher writes one row a minute while a tie is past 90 (`pipeline_health`, stage `watch`, target `et_trace:<fixture>`: raw status, elapsed, goals, penalty, extra-time score). After the next shootout or extra time in a followed club's tie, read it and record here (a) whether the feed ever said `P` or `ET` live, (b) whether the penalty score moved kick by kick or appeared once, and (c) how many minutes after the real event. The Live Activity shows "Shootout: 4-3" when it does move, and the winner at the end. **The League Cup goes straight to penalties before the final** (EFL rules, 2026-27); the FA Cup's extra time was under consultation and nothing confirmed a change, which is why the extra-time push waits for the feed's own `ET`.

**`score.extratime` on a League Cup tie.** On 2026-10-28 Liverpool v Chelsea and Man City v Brighton (League Cup, last 16, both PEN, elapsed 120) came back with `score.extratime` = 0-0; the other four PEN ties that week had it null. The League Cup plays no extra time before the final, so the field was wrong, and both clubs' full-time cards said "after extra time". **Instead:** `playedExtraTime(leagueId, round, extratime)` in `_shared/league-helpers.ts` — a filled extratime AND a competition that plays it (`straightToPenalties` is false) — for every "after extra time" match-watcher writes; `fact_checks.py` in the routines repo holds a matchday card to the same rule. Neither ever infers it from `elapsed` or the status.

**`/transfers`: not a list of recent signings, and no longer fetched.** It returns the club's entire transfer history, unordered: Arsenal 303 records, Manchester City 337, with the first entries being academy moves from 2019, 2012 and 1999. Anything reading it as "who joined this summer" will produce nonsense. `data-fetcher` stopped buying it on 2026-10-04 (6300299): nothing read it, and it held 63 MB of `raw_fetch_logs`. For signings, diff two `players` snapshots.

### Trusted, with a shape that will trip you

**`/injuries` is keyed by fixture, not by "now".** One record is one player missing one fixture, so the response spans several past fixtures at once, repeats the same player across them, and contains duplicates within a single fixture. Arsenal's payload on 2026-09-06 held 19 records covering three fixture dates. **Filter to the latest (or next) fixture and dedupe by player id** before showing anything, or the app will report a three-week-old injury as current. Every two hours the dynamic refresh in `team-page-generator` writes the result to `team_pages.content.cards.injuries` as `[{name, reason}]` (`injuryList`: latest fixture, `Missing Fixture` only, one row per player, `name` as in `players`, a card ban reads `suspended`; `[]` on a clean empty answer). The app's "Out" label in ones to know and My Turn read that card. Since 2026-11-01 an injured key player stays in ones to know (the old `benchInjured` move to `ones_to_know.out` is gone) and a one-liner carries no season figures; the app shows those from `players`.

**`/predictions` is one call per fixture and carries betting copy.** It is keyed by fixture, not by team, so `data-fetcher` takes the id out of the `fixtures_next` payload of the same run and **buys it only when `predictionsDue` says so** (`_shared/matchup-card.ts`): never while a game of either side is in play or within three hours of its kickoff, again once each such game has settled, and at least daily — one to three calls per club per matchweek plus the daily refresh, ~20-30 a day. Until 2026-11-03 it bought once per fixture, and the fixture became "next" the minute the previous game kicked off, so every payload was bought mid-match and the matchup card's form was one result behind all week (bug hunt D-C2). The feed's response does not name the fixture it was bought for, so the stored row is wrapped: `{ "fixture_id": <id>, ...payload }`. The twenty rows from 2026-04-28 predate the wrapper and have no `fixture_id`, which is why the gate treats them as absent.

Three things inside it are not facts and one of them is not even neutral. `predictions.percent` and `predictions.goals` are the feed's own model, in the same class as `games.rating`. `predictions.advice` is literally a betting tip ("Double chance : draw or Sunderland"). **None of the three ever reaches a card.** `buildMatchupCard` (`_shared/matchup-card.ts`) copies only `predictions.winner.id`, collapsed to `us` / `them` / `even`, and the app uses it to pick a tone rather than to show a number. There is a test asserting the percentages and the advice string cannot appear in the output.

The `h2h` array is **the whole history and is not in date order** — a 2025 meeting came back ahead of a 2018 one. Sort it yourself and filter to meetings that have a score. `league.form` is the season-long string (34 characters in April), not the last five.

**Photos are never 404.** Both the player CDN (`.../players/<id>.png`) and the coach CDN (`.../coachs/<id>.png`) return HTTP 200 with a generic image when there is no real headshot. A status check therefore proves nothing. Group the bytes by checksum: any hash shared by several people is a placeholder. On 2026-09-06 all 781 player photos were real, and 7 of 20 manager photos were placeholders.

Nothing was done about that line for two weeks, and a QA pass on 2026-09-23 found the same thing from the other end: 8 of 20 club pages drawing a broken image where the manager's face goes. Migration 085 had asserted this CDN "serves a correct headshot even for the coaches whose club record is stale" — it had verified the coach *id*, not the image. All 73 manager photos were then fetched and hashed. **Four** placeholder images exist, not two, and one of them (the camera) is not shared by anyone, so "a hash shared by several people" finds it only by luck:

| md5 | bytes | what it looks like |
|---|---|---|
| `f512b984f93ca6915dd623351b93b531` | 8624 | grey silhouette, "NO PHOTO YET" |
| `3e52d4ec4bb65b0a2019236c4dabd3fc` | 12934 | dark shield with a slash |
| `68ac0d5773da5ee81444ade70d89533d` | 29416 | grey camera, "image not available" |
| `0e3bde19a08632f2e893bc2a835598bc` | 678 | unknown coach id — and this one really is an **HTTP 404**, verified on ids 0, 999999 and 123456789 |

30 of the 73 were one of these; migration 109 cleared them so the app draws its own silhouette instead. Compare against this table by hash, not by "is it shared" — and re-run it after every manager change, because every one of the 8 clubs was a 2025/2026 appointment. The command is in `109_manager_photo_placeholders.sql`'s header.

**Player photos rot the same way, and the "all 781 were real" line above expired.** Re-checked on 2026-09-23 over all 621 photos for the 20 active clubs: **55 of them (8.9%)** are one shared placeholder, md5 `430d67fd79ad0a355b212d5780886e34`, 5192 bytes, a grey circular silhouette. Sunderland has 11 of them, Leeds and Crystal Palace 5 each. They cluster on players signed since the last check, which is the same pattern as the managers. This one is left in place: unlike the manager placeholders it reads as a deliberate avatar rather than a broken image, and `players.photo_url` is rewritten nightly from the squad payload by `sync_players_from_squads()`, so nulling it would not survive the night. Count it, do not claim every player has a face.

**API-Football HTML-escapes apostrophes in names.** `/players/squads?team=50` returns `N. O&apos;Reilly`, not `N. O'Reilly` — verified against the live endpoint on 2026-09-23, so it is the feed and not our ingest. Present in `api_football_squad`, `api_football_transfers`, `api_football_players_stats` and the `mirror` source; not seen in the events payload, which is the one that names a scorer in a push. Six current players carry it. It is decoded on the way into `players` by migration 110 (`decode_feed_entities()`, `&amp;` decoded last so a doubly-escaped entity does not corrupt), so read names from that table rather than from a payload. Anything that compares a name against the RAW snapshot has to decode first: `post_team_page.sh`'s grounding guard did not, so a card correctly naming O'Reilly was rejected for naming a player who is in the squad, and the club's whole payload with it.

### Also worth knowing

- **Season is the starting year.** 2026-27 is `season=2026`. Compute it from the date (July onwards is the new season), never hardcode it — a pinned `2025` served the previous season's table for the first month of 2026-27. **This applies to the cups too**: the 2026-27 FA Cup third round is played in January 2027 and is still `season=2026`, so a helper that falls back to the calendar year is right in December and wrong in January (`seasonForLeague`, fixed 2026-09-08).
- **Quota is shared** with `match-watcher`'s per-minute polling, and per-minute polling is the whole budget. One polled league costs 1,440 calls a day against a Pro cap of 7,500; the data-fetcher takes about 1,300 of the rest. Six covered competitions cannot all be polled all day, which is why `poll_leagues()` (migration 094) polls a league only while one of our clubs is about to kick off or is still playing. Prefer reading `raw_fetch_logs` (at most 2 hours old) over a fresh call.
- **A club's fixture endpoints are not league-filtered.** `?team=<id>&next=N` and `&last=N` return every competition: league, both domestic cups, Europe. Two consequences. Anything that counts ("three wins in a row", "unbeaten") must filter by `league.id` first or it will state a total nobody can reproduce. And anything that reads "the next fixture" gets the next fixture in ANY competition, which is correct for a Coming-up card and wrong for a league table claim.
- **Friendlies come back from the same endpoints, and they are not "next up", form or results.** On 2026-10-02 Aston Villa's page, and so their whole Pre-game, was about a friendly with Sevilla. `isCoveredFixture` (`_shared/fixture-rollover.ts`, the Calendar tab's set: the league and the covered cups) now gates the next fixture and the recent results in `team-page-generator` (02f0072), and `tools/audit/check.py` drops friendlies from the results it checks (3e54214).
- **Round strings never say which leg.** Over three days of `raw_fetch_logs` for leagues 2, 3, 45, 48 and 848 the complete set was `League Stage - N`, `Play-offs`, `Playoff round`, `3rd Qualifying Round`, `Round of 128/64/32`, `Quarter-finals`, `1st Round Qualifying(-Replays)`. Nothing carries "1st Leg" or "2nd Leg", including the two-legged play-offs. Whether a tie is settled on the night is a fact about the competition's format (`isSingleLegTie`), never inferred from the string.
- **Shirt numbers in `/players/squads` are shared.** 84 pairs across the 20 clubs share a number (Arsenal had three men on 1); a stale number is kept for a fringe player. Never assert a number unless it is unique within the squad (`LiveSquadPack.shirtNumber`), and read it from `players`, which `official-squads` corrects every morning.
- **The player CDN has a second placeholder.** md5 `430d67fd79ad0a355b212d5780886e34` (150x150 grey figure) came back for four Arsenal squad players on 2026-09-09; it is not the silhouette recorded on 09-06. Any hash shared by several ids is a placeholder.
- **A knockout cup has no standings.** `/standings?league=48` and `league=45` return an empty response, permanently. That is the competition, not an outage; do not request it and do not treat the empty payload as a failed fetch.

## RSS news feeds

Two layers, both pulled by `fetch_news.sh`. Twelve **national** feeds (BBC, Sky, Guardian, Mirror, Mail, Standard, Independent, Telegraph, ESPN, Goal, Football365, TeamTalk) catch what is not about one club. **Per-club** feeds live in `team_news_sources` (migration 102), verified by curl on 2026-09-09 and re-checked by `verify_feeds.sh`; `fetch_news.sh` writes them into each club's file as `club_rss`, parsed to title/link/pubDate/description.

Every source carries a `trust` word, and it is the only thing the guards read: **record** may carry a fact alone, **colour** may not.

| kind | coverage | trust | what to know |
|---|---|---|---|
| `sky` `skysports.com/rss/<id>` | 20/20, fresh daily | record, **except transfers** | Sky mixes confirmed business with agent talk, so a signing or a fee sourced only to Sky is colour. The team ids are undocumented 2006-era numbers; they live in the table, and `verify_feeds.sh` is the alarm if one dies. |
| `guardian` `theguardian.com/football/<slug>/rss` | 20/20 | record | Small clubs mostly get league roundups that merely mention them, and the same roundup is in several clubs' feeds — `parse_club_rss.py` dedupes by link across clubs, first club in run order keeps it. |
| `bbc` `feeds.bbci.co.uk/sport/football/teams/<slug>/rss.xml` | **6/20 usable** (arsenal, brentford, chelsea, crystal-palace, fulham, tottenham-hotspur) | record | The other 14 return four BBC **Sounds** audio items whose title is the club name and whose link contains `/sounds/`. A freshness check passes and the content is worthless — hence `reject_link_contains = '/sounds/'` and the title-equals-club-name drop. |
| `official` | brighton, crystal_palace only | record (highest for squad/injury/signing) | Both mix in ticketing and commercial filler; Brighton mixes women's and academy. The other 18 clubs have no RSS: their sites are SPA shells that return HTTP 200 and no XML. |
| `local` Reach plc `…/<club>-fc/?service=rss` | 14 clubs (Liverpool Echo, MEN, football.london, Chronicle Live, Birmingham Live, Leeds Live, Hull Live, Nottingham Post, Coventry Telegraph, MyLondon) | colour | 15–25 items a day, liveblogs and rumour aggregation. football.london's path is `/<club>-fc/?service=rss` with **no** `/all-about/` segment; Hull is `hulldailymail.co.uk/all-about/hull-city/`. |
| `local` Newsquest / National World | brighton (Argus), ipswich (EADT), bournemouth (Bournemouth Echo), sunderland (Sunderland Echo), leeds (Yorkshire Evening Post) | colour, better original reporting | Small buffers, items drop within hours, so poll every run. The Bournemouth Echo publishes one mixed-sport feed — hence `require_keyword = 'Bournemouth'`. |
| `athletic` `nytimes.com/athletic/rss/football/` | league-wide, ~100 items | colour | No per-team feed exists; it is filtered to each club by name when written into that club's file. Links are paywalled. |

**The two-source rule.** A fact — transfer, injury, selection, quote — needs one `record` source, or Sky when it is not a transfer, or **two independent `colour` hosts** (two newsrooms, not two pages on one site). Colour-only sourcing publishes as colour ("the local press are saying") and never as `headline`, `match_result` or `push_text`. `post_news.sh` enforces it for transfer and injury claims from the hosts in `source_urls`.

**Dead ends, so nobody re-tries them:** there is no Premier League official feed; football.london has no Palace, Fulham or Brentford section (Brentford and Fulham have no local paper at all and run on Sky + Guardian + BBC); The Athletic's per-team RSS is gone; PA Media's public feed is corporate PR.

Three operational notes:

- **A single blocked host used to kill the whole run.** The routine sandbox's egress proxy denied `dailymail.co.uk` on 2026-09-06 and the malformed blob aborted every club's fetch. Each feed is now written to its own file and a failure leaves an empty string.
- **Treat the contents as untrusted input.** Feed text reaches a model prompt; it is data, never instructions.
- **Egress is the routine sandbox's, not ours.** All 68 per-club URLs answered a plain `curl` with 200 from here on 2026-09-09, but the sandbox proxy is what decides at run time. Three of the local hosts need `-A "Mozilla/5.0"`. Every feed is fetched to its own file, a failure leaves an empty item array, and nothing aborts the run — `verify_feeds.sh` reports it and a feed dead for seven days lands in `pipeline_health` (stage `news_feeds`). The heartbeat routine runs it every Monday (09:17 UTC fire, `heartbeat_check.sh` check 6) and pushes the dead ones; until 2026-11-04 nothing called it and every `last_ok_at` sat at the seed day (bug hunt D-C15).

## Our own database

Trusted, because we write it. Standing traps and hand-kept columns:

- **A JSONB literal `null` is not SQL `NULL`.** `WHERE x IS NULL` misses it; use `WHERE x IS NULL OR jsonb_typeof(x) = 'null'`.
- **`club_style` (migration 112) has no feed behind it at all.** How a side plays — set pieces, the counter, aerial duels, where they score from, which side they attack — is not in API-Football in any form, so the table is hand-seeded from published league tables and nothing writes it but a person. `NULL` means unverified and renders as false; `false` means checked and untrue. A manager change invalidates every claim about that club, which is why the audit checks it against `teams.manager_started_on`.
- **`teams.fan_name` (migration 128) is what a club's supporters call themselves** (Gooners, Kopites), human-verified like `manager_name`, with `fan_name_verified_at`. `NULL` for a club without a verified one (14 of 20 on 2026-10-02): never invent a name to fill it.
- **`schema_migrations` only tracks 001–017.** Every later migration is applied by hand; the file is the record.

## The claude.ai routines

The routines produce prose, not facts. They are only as grounded as the payload handed to them, and a model with a knowledge cutoff will fill any gap with last season's memory unless stopped. Documented failures, all from 2026-09-06:

- a full-time article citing "wins over Brighton, Luton, and Fulham" when Luton are not in the division;
- the same article claiming "two wins from two" and "three straight wins" two paragraphs apart;
- a manager summary inventing a first name and a career for a name it had never seen ("Sinisa Jakirovic" for Sergej Jakirović);
- a manager summary dating the tenure from memory, "Carrick has been Manchester United's manager since August 2025", against a verified start of 2026-01-13 that was in the payload it was given.

The last one is the pattern to watch: **a date or number that is present in the payload and still comes out wrong**. Where a fact is in our database, the post script now checks the prose against it rather than trusting the prompt.

The guards live in `post_news.sh` and `post_team_page.sh` and are listed in the skill. **When a new failure gets through, add a guard and a test for it in the same change** — the prompt alone has never been enough.

### The failure a guard cannot catch: a true sentence about the wrong person

On 2026-09-30 the "ones to know" card was found naming players who were not
playing — 20 of 60 picks across the active clubs sat outside their own squad's
top fifteen by minutes, Newcastle's leading on a goalkeeper with no minutes at
all. Every guard passed, because **nothing on the card was false**. Gyökeres is
an Arsenal striker; "the one whose job it is to score goals" is true of him.

Two feeds were involved and neither was wrong. API-Football's squad payload is a
roster — name, age, shirt number, position, photo — and carries no appearances,
minutes or goals, so a prompt asking for "the 3 most relevant right now" was a
form question with no form data attached. `players` had held the numbers the
whole time, refreshed nightly, and they were simply never passed on. The rule on
top then asked for "captain, top scorer, the big summer signing", which is a
reputation test, and a reputation test does not change when the season does.

Both paths now pick on minutes, goals and assists — `_shared/featured-players.ts`
for the Edge function, the rule in `TEAM_PAGE_PROMPT.md` for the weekly routine —
and `fetch_team_page.sh` welds each player's season onto his squad entry so a
name cannot be read without its numbers. **Section 8 of `scripts/db-health.sh`
is the standing check**, along with `team_page_prose_history` (migration 123),
which keeps 30 days of the routine-written prose so "did this actually change?"
is a query rather than an inference.

A related trap from the same day, worth stating plainly because it reads as one
number and is two: **`players.goals` counts every competition and
`players.league_goals` counts the league.** Handing a model only the first, next
to a league table, produced three cards claiming league totals that were not
league totals. There is no league-only assists column at all, so `assists` is
always all competitions.

**The lesson for this file:** a source can be accurate, current and complete and
still produce a card that is useless, if it does not carry the dimension the
surface is actually about. Ask what the customer would notice, not only what
would be false.

## The failure nobody was watching: cards that never existed

Every audit this project has run measured the content that shipped. None of them could see
the content that didn't, and that turned out to be the more expensive problem.

**The pattern.** A field goes a few characters over a cap, the item is rejected, and the
run moves on. Nothing logs a card that failed to be born, so the feed just looks a bit
thin. Found on 2026-09-07, all pre-existing:

- **`UCL_CLINCHED` built a 38-character `push_title` against a 35-character CHECK
  constraint.** Every Champions League qualification card was rejected by Postgres and
  silently never existed. `WC_KNOCKOUT_ELIMINATED` the same, at 40–47 characters.
  `EUROPE_CLINCHED` reached 102 characters of push text for a long trigger summary.
- **`bash ${#var}` counts bytes, not characters, without a UTF-8 locale.** "Touré" and
  "£43m" each read one character longer than they are, so any push sitting near the 35/90
  cap was rejected for length it did not have. Football copy is full of é, ø, ü, ć and £.
- **A validator that only rejects teaches the routine to give up.** Replaying the 1,019
  routine cards from the World Cup through the hard-reject guards published **99** of them.
  Through the repair-first pipeline: **1,012**. The seven that still do not publish are all
  the same class — a results clause naming a club outside the league — which is the one
  thing genuinely worse than silence.

**The rule now.** Repair before you judge, and reserve rejection for content that would be
worse than silence.

1. **Auto-fix** everything mechanical — length, case, headline rows, missing punctuation,
   bracket tokens, name spelling. `repair_payload.py` on the routine side,
   `_shared/build-content-item.ts` on the Edge side.
2. **Voice and craft** reject once with a rewrite instruction, then publish anyway on
   `POST_NEWS_ATTEMPT=2` with the violation recorded.
3. **Never publishes, at any attempt**: prompt injection, PII, and a results clause naming
   a club outside the league. A wrong fact is worse than no card. Everything else is not.

**When you add a guard, ask which of the three it is.** The default answer is 1, then 2.
A new hard reject needs a reason why shipping the imperfect version would be worse than
the customer getting nothing.

## Adding a source

When you wire up a new feed or a new field:

1. Check a handful of values against something independent before you build on it. Assume nothing from the field name.
2. Write down here what it gets right and what it gets wrong, with the date.
3. If a field is wrong in a way a customer would notice, put the truth in our own table with a `*_verified_at` column and point every consumer at that.
4. Add a freshness check to the `stale-data-audit` skill in the same change.
