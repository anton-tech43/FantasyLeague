---
name: stale-data-audit
description: Audit and refresh every surface in GoalDigger that carries football facts which rot — clubs, managers, squads, player cards, team-page prose, season labels, hardcoded lists and store copy. Run after a transfer window closes, at a season rollover, after a promotion/relegation change, when a manager is sacked, or whenever a user reports the app stating something out of date.
---

# Stale-data audit

GoalDigger states facts about real football. Facts rot on a schedule the code does not know about: a transfer window closes, a manager is sacked, three clubs go down. Nothing in the app fails when that happens. It keeps serving May's truth in September, confidently, to someone who paid for it.

This skill is the checklist that catches that. Work through every section. Report what was stale, what you fixed, and what only a human can decide.

**When to run it**
- A transfer window closes (early February and early September in England).
- A season rolls over (mid-June to mid-August).
- Promotion and relegation are decided (late May).
- A manager change is reported anywhere.
- A user says the app told them something wrong.
- Nothing above happened but it has been a month.

**The rule that generated this skill:** never trust a single upstream feed for a fact a human would notice being wrong. API-Football is right about scores and squads and wrong about managers. Where a feed cannot be trusted, the truth lives in a column in our database with a `*_verified_at` date, and this skill is what refreshes it.

**`/DATA_SOURCES.md` is the field-by-field record** of what each feed gets right and wrong, with evidence. Read it before this checklist, and update it in the same change whenever a check here uncovers a new upstream failure.

## 0. Setup

```bash
cd /Users/anton/FantasyLeague
set -a && source backend/.env && set +a
P=/opt/homebrew/opt/libpq/bin/psql
```

Routines repo: `/Users/anton/goaldigger-routines`. Edge deploy: `cd backend && supabase functions deploy <name> --project-ref cwgpsmbunrocrofziqad --no-verify-jwt`.

Never fix cross-team data by looping a `callClaude()` Edge Function. Read `/BACKFILL_RULES.md` and the hard rule in `CLAUDE.md` first: SQL, then a claude.ai routine, then nothing else.

## 1. Which clubs are in the league

The one that breaks everything downstream. A club that is in `teams` but not in the league gets content nobody reads; a club in the league but not in `teams` gets an empty app.

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select id,display_name,api_football_id,is_active from teams where league_id=39 order by is_active desc,id"
```

Check the 20 active rows against the current Premier League table on the web (`premierleague.com`, or a search for the season's promoted and relegated clubs). Then:

- A promoted club needs a `teams` row with the right `api_football_id`, `is_active=true`, and a `team_pages` row (section 4 creates it).
- A relegated club gets `is_active=false`. Do not delete it; its history and its `players` rows still resolve.
**`api_football_id` is not unique.** The four competition rows (`champions_league`, `europa_league`, `fa_cup`, `league_cup`, `entity_type = 'tournament'`) store their LEAGUE id in that column, and two collide with real clubs: FA Cup is league 45 and Everton is team 45, League Cup is 48 and West Ham is 48. Any query that maps `api_football_id` to a slug must exclude tournaments, or the last row wins and a club's fixtures resolve to a cup (found live in `detect-consequences` on 2026-09-23). Check nothing new has grown one:

```bash
$P "$SUPABASE_DB_URL" -c "select id, entity_type, api_football_id from teams where api_football_id in (select api_football_id from teams group by 1 having count(*)>1) order by api_football_id"
grep -rn "api_football_id" backend/supabase/functions/ | grep -v node_modules   # every map builder needs the filter
```

- The iOS `Team` enum must match exactly: `ios/GoalDigger/Models/Team.swift`, plus `displayName`, `shortName` and any crest asset. A club missing here cannot be picked in onboarding, and this needs an App Store build, so it is the long pole. Check it early.

```bash
diff <($P "$SUPABASE_DB_URL" -At -c "select id from teams where league_id=39 and is_active order by id") \
     <(sed -n '/enum Team/,/^}/p' ios/GoalDigger/Models/Team.swift | grep -oE '= "[a-z_]+"' | tr -d '= "' | sort)
```

## 2. Managers

**API-Football cannot be trusted here and never could.** Verified on 2026-09-06: its `/coachs?team=` payload omitted four sitting Premier League managers entirely (their own `/coachs?id=` record still named their previous club), and it listed assistants and caretakers with open stints, so "the most recent open stint" resolved to Bournemouth's assistant, Everton's assistant and Spurs' assistant.

The truth lives in `teams.manager_name` / `manager_photo_url` / `manager_started_on` / `manager_verified_at` (migration 085). Everything downstream reads that column: `team-page-generator` in `dynamic_only` mode, `fetch_team_page.sh`, and `post_team_page.sh`, which rejects any payload naming a different manager.

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select id,manager_name,manager_started_on,manager_verified_at::date from teams where league_id=39 and is_active order by id"
```

Check every row against two independent web sources. `premierleague.com/en/managers` is authoritative and carries start dates; a second list (a news outlet's season manager guide) catches the case where the official page lags an appointment by a day. Be careful with lists that still name last season's clubs — that is how you can tell a page is stale.

To update, edit and re-run a copy of `backend/supabase/migrations/085_manager_override.sql` with the new values, or:

```sql
UPDATE teams SET manager_name='...', manager_photo_url='https://media.api-sports.io/football/coachs/<id>.png',
       manager_started_on='YYYY-MM-DD', manager_verified_at=now() WHERE id='<club>';
```

Find `<id>` (API-Football's coach id, which is also the photo path) even when the feed still has the manager at their old club:

```bash
curl -sS -H "x-apisports-key: $API_FOOTBALL_KEY" "https://v3.football.api-sports.io/coachs?search=<surname>" \
  | jq -r '.response[]? | "\(.id) | \(.firstname) \(.lastname) | \(.nationality)"'
```

Confirm the id is the right person before using it (`?id=<id>` returns their career). A wrong id publishes another man's face.

After updating, push the change into the pages and blank the prose that described the old manager, so the routine rewrites it:

```sql
UPDATE team_pages tp SET content = jsonb_set(tp.content, '{cards,manager}',
  COALESCE(tp.content->'cards'->'manager','{}'::jsonb)
    || jsonb_build_object('name', t.manager_name, 'photo_url', t.manager_photo_url,
                          'updated_at', to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    || CASE WHEN tp.content->'cards'->'manager'->>'name' IS DISTINCT FROM t.manager_name
            THEN jsonb_build_object('summary','', 'question', NULL, 'summary_stale', true)
            ELSE '{}'::jsonb END, true), updated_at = now()
FROM teams t WHERE t.id = tp.team_id AND t.manager_name IS NOT NULL;
```

### 2a. The style bank a manager change invalidates

`club_style` (migration 112) is hand-verified style of play — set pieces, the counter, aerial duels, goals from range and from close in, the side of the pitch they attack. No feed carries any of it, nothing automated writes it, and it is read straight onto the team page as `cards.matchup.style`. The editorial reference behind it is `tools/myturn/OPPONENT_STYLE_NOTES.md`.

**A manager change invalidates every claim about that club.** The manager decides whether a side rehearses corners, so a club that changes one has no usable history until the new one has a season. Run this straight after updating a manager above:

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select s.team_id,t.manager_started_on,s.set_piece,s.counter,s.aerial,s.long_range,s.close_range,s.attacks_side,s.verified_at from club_style s join teams t on t.id=s.team_id where t.manager_started_on > s.verified_at - interval '13 months' and (s.set_piece or s.counter or s.aerial or s.long_range or s.close_range or s.attacks_side is not null)"
```

Anything it returns is a claim resting on a season the current manager did not manage. Clear it:

```sql
UPDATE club_style SET set_piece=NULL, counter=NULL, aerial=NULL, long_range=NULL, close_range=NULL,
       attacks_side=NULL, verified_at=current_date, source_note='Cleared: <manager> appointed <date>.' WHERE team_id='<club>';
```

Three columns, three meanings: `NULL` = not verified (renders as false, claims nothing), `true` = safe to say, `false` = checked and untrue, recorded so nobody writes the line again. A promoted club has no Premier League baseline and gets a row with nothing set.

Re-read the notes file at midwinter as well, when the season is twenty games old and can carry a claim on its own. It is a read of a published league table, not a pipeline — nothing refreshes it but a person.

## 3. Squads, players and photos

`players` (api_player_id, team_id, name, position, photo_url) backs scorer faces in the live match box and the full-time articles. It is synced from API-Football's squad payload, which IS reliable, by `sync_players_from_squads()` (migration 084) on the `goaldigger-players-sync` cron at 05:30 UTC.

```bash
$P "$SUPABASE_DB_URL" -At -c "select public.sync_players_from_squads()"
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select team_id,count(*),count(photo_url),max(updated_at)::date from players where team_id in (select id from teams where league_id=39 and is_active) group by 1 order by 1"
```

Expect 25 to 50 players per club and a photo for every one. A club stuck on an old date means `data-fetcher` is not storing squads for it: check `raw_fetch_logs` for `api_football_squad`.

Spot-check that the photos resolve, and watch for placeholders: API-Football serves a generic silhouette rather than a 404, so a "working" URL can still be a grey outline. Group by checksum, and any hash shared by several people is a placeholder.

```bash
$P "$SUPABASE_DB_URL" -At -c "select photo_url from players order by random() limit 20" \
  | while read -r u; do echo "$(curl -sS --max-time 15 "$u" | md5) $u"; done | sort | uniq -c -w 32
```

Do the same for the 20 manager photos, and **hash against the table in `DATA_SOURCES.md` rather than looking for a shared hash** — one of the four manager placeholders is used by a single club, so "any hash shared by several people" walks straight past it (2026-09-23). Placeholders are a known upstream gap, not a bug to chase, but say so in the report rather than claiming every player and manager has a face.

**Names come HTML-escaped.** The feed sends `N. O&apos;Reilly` in the squad, transfer and player-stats payloads. `players.name` is decoded on ingest by `decode_feed_entities()` (migration 110), so read names from that table. Anything comparing a name against a RAW payload has to decode first, or it rejects a correct name — that is what `post_team_page.sh`'s grounding guard did until 2026-09-23.

```bash
$P "$SUPABASE_DB_URL" -At -c "select count(*) from players where name like '%&%'"   # expect 0
```

### 3a. Shirt numbers and portraits

- **Shirt numbers come from the Premier League, not API-Football.**
  - The feed's squad numbers were wrong for ~30 players (2026-10-02).
  - `official-squads` (cron 05:50 UTC, migration 127) reads the PL's own squad list per club. It sets `players.official_number` and `in_official_squad`.
  - The app shows only official numbers and asks number questions only about players in the squad.
- **Check:** `select team_id, count(*) filter (where in_official_squad), max(official_checked_at)::date from players group by 1`. Every club should be checked today.
- **After a window, re-cut the portraits.**
  - A portrait (`bw-<club>-<surname>`) of a player who left still shows in the squad quiz, under the old club.
  - Re-run `tools/portraits/import_sheet.py` on new sheets, or delete the leaver's imageset (see `tools/audit/README.md`).

## 4. Team pages

`team_pages.content.cards` mixes three lifetimes, and only the first refreshes itself.

| Card | Written by | Cadence | Rots? |
|---|---|---|---|
| `form`, `next_fixture`, `standings`, `upcoming_fixtures`, `manager.name`, `manager.photo_url` | `team-page-generator` `dynamic_only` | every 2h via `goaldigger-daily-pipeline` | no |
| `manager.summary`, `form_summary`, `season.summary`, `next_fixture.preview`, `ones_to_know` | `gd-team-page` routine | Mondays 02:30 UTC | yes, this is the section that went five months stale |
| `basics`, `rivalry` | hand-seeded (migration 004), never overwritten | never | `last_title`, `last_season` and `pl_since` every June; stadium renames |

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select c.key, count(*), min(left(c.value->>'updated_at',10)), max(left(c.value->>'updated_at',10)) from team_pages tp join teams t on t.id=tp.team_id, jsonb_each(tp.content->'cards') c where t.league_id=39 and t.is_active group by 1 order by 3"
$P "$SUPABASE_DB_URL" -At -c "select id from teams where league_id=39 and is_active and id not in (select team_id from team_pages)"
```

### 4b. `basics.fun_fact` has never been checked by anything

Read all twenty fun facts out loud, against a source, at every rollover. Nothing
else will: `basics` is hand-seeded (migration 004), every writer is built to
*preserve* it, and no automated check had ever read its prose until 2026-10-02.
On that day five of the twenty were wrong, and they had been wrong since April.

| Club | Claimed | Actually |
|---|---|---|
| Arsenal | "an entire 49-game Premier League season unbeaten" | The season was **38** games; the 49-game run spanned three seasons |
| Leeds | Two titles "in the early 70s" | 1968-69 and 1973-74 — one in the sixties, one mid-decade |
| Leeds | "back in 2020" beside `pl_since` of 2025 | Both true (up 2020, down 2023, up 2025) and irreconcilable for a newcomer |
| Sunderland | "the longest title drought among former champions" | False — Huddersfield 1926, Newcastle 1927, Sheffield Wednesday 1930 all wait longer. **Our own Newcastle row says 1926-27** |
| Brighton | "this gorgeous stadium by the sea" | The Amex is five miles inland, built into the South Downs |

**Why a nightly check is the wrong tool for this surface.** Static text that
nothing rewrites produces the same verdict every night forever: either silence
or a permanent red line you learn to scroll past. What `db-health.sh` section 8
checks instead is the part that genuinely *drifts* — a fun fact whose promotion
year disagrees with the `pl_since` beside it, which will happen again every May
that a club goes down and comes back. The prose itself needs a dated human pass,
and this is it.

The Sunderland one is the lesson worth carrying: it was a **superlative about
other clubs**, and we hold no data about other clubs' histories, so nothing
could have settled it from inside the database. A claim whose subject is outside
our own data is a claim we cannot check — treat one in curated copy as a defect
waiting to happen, however confident it sounds.

`basics.last_season` and `basics.last_title` go stale the day a season ends and nothing rewrites them. Read all twenty at once; the set is self-checking, because the PL positions must be 1 to 20 with the relegated three missing and no duplicates, the points must fall with the rank, and the promoted clubs must say something Championship-shaped:

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select tp.team_id, tp.content->'cards'->'basics'->>'last_season' from team_pages tp join teams t on t.id=tp.team_id where t.league_id=39 and t.is_active order by 1"
```

Do not trust `basics.updated_at` as a freshness signal — on 2026-09-23 it read `2026-04-07` on rows whose content described a season that had not finished on that date, so it was edited later without being bumped.

Check the Calendar tab explicitly — its first fixture must be in the future. It was written only by the paid `full` mode until Sept 2026, so every club's calendar sat on May's run-in for four months, naming opponents who had since been relegated:

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select tp.team_id, jsonb_array_length(coalesce(tp.content->'cards'->'upcoming_fixtures','[]')), left(tp.content->'cards'->'upcoming_fixtures'->0->>'date',10), tp.content->'cards'->'upcoming_fixtures'->0->>'opponent' from team_pages tp join teams t on t.id=tp.team_id where t.league_id=39 and t.is_active order by 3 nulls first"
```

Two hardcoded calendars live in the app and rot once a year. `ios/GoalDigger/Services/LingoDeck.swift` holds the transfer-window dates (summer and January) that decide when Lingo deals the "window" words; check them against the FA's published window each summer. The same file's derby test compares `next_fixture.opponent` with `rivalry.rival`, so a rival renamed or newly promoted (migration 091 seeds them) shows up as a derby that never fires.

Anything in the prose row older than about six weeks is stale. **A routine that reports success is not evidence it wrote anything.** `gd-team-page`'s "has today's run already landed?" check keyed on `team_pages.updated_at` until 2026-09-23 — a column the Edge function rewrites every two hours — so from 06:00 UTC it answered "all 20 already done" every day, exited in two minutes and reported success, and the second slot was never once a retry. Compare the CARD's own `updated_at` with the run log, and treat a run much shorter than the ~45 minutes below as a no-op until proven otherwise:

```
RemoteTrigger action=list_runs trigger_id=trig_015wVs1ZDsEaMYd7c99Fcy34   # durations, not just statuses
```

Fire the routine and watch it:

```
RemoteTrigger action=run trigger_id=trig_015wVs1ZDsEaMYd7c99Fcy34   # gd-team-page
RemoteTrigger action=list_runs trigger_id=trig_015wVs1ZDsEaMYd7c99Fcy34
RemoteTrigger action=get_run_log session_id=<cse_...>
```

It takes roughly 45 minutes for 20 clubs. Then read the output as a customer would, not as a diff:

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select team_id, content->'cards'->'manager'->>'name', left(content->'cards'->'season'->>'summary',110), (select string_agg(p->>'name',', ') from jsonb_array_elements(content->'cards'->'ones_to_know'->'players') p) from team_pages tp join teams t on t.id=tp.team_id where t.league_id=39 and t.is_active order by 1"
```

Read for tense and for last season's storylines: "two games left", "the title on the line", "Champions League final", a European place that was decided in May. Check every `ones_to_know` name is still at that club:

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select tp.team_id, p->>'name', (select string_agg(pl.name,',') from players pl where pl.team_id=tp.team_id and lower(regexp_replace(pl.name,'^.*[. ]','')) = lower(regexp_replace(p->>'name','^.*[. ]',''))) from team_pages tp join teams t on t.id=tp.team_id, jsonb_array_elements(tp.content->'cards'->'ones_to_know'->'players') p where t.league_id=39 and t.is_active order by 1"
```

An empty third column means that player has left. Compare on surname: the squad feed abbreviates first names (`V. Gyökeres`), the cards spell them out.

### 4a. Still at the club is not the same as still playing

The check above asks whether a name has left. It cannot ask whether he plays, and
that is the question this card is actually about — so run both. On 2026-09-30 every
name on every card passed the departure check and **20 of 60 picks were outside
their own squad's top fifteen by minutes**: Newcastle led on a goalkeeper with zero
minutes, Arsenal on a striker with two starts and no goals, Palace on a winger with
24 minutes. Nothing was false. `ones_to_know` had been regenerated two days earlier
and the stats synced the night before. The cause was that `top_players` was picked
from a roster with no numbers on it, under a rule that asked for "captain, top
scorer, the big summer signing" — a reputation test, which does not change when the
season does, so a weekly rewrite returned the same three every Monday.

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "
with card as (select tp.team_id, jsonb_array_elements(tp.content->'cards'->'ones_to_know'->'players')->>'name' n
              from team_pages tp join teams t on t.id=tp.team_id where t.league_id=39 and t.is_active),
     ranked as (select team_id, name, minutes, row_number() over (partition by team_id order by minutes desc nulls last) rk
                from players where minutes is not null)
select c.team_id, c.n, r.minutes, r.rk from card c left join ranked r on r.team_id=c.team_id and r.name=c.n
where r.rk is null or r.rk > 12 order by r.rk desc nulls first"
```

Expect no rows. Anything returned is a player the card is telling her to watch for
who is not on the pitch. Both the routine (`TEAM_PAGE_PROMPT.md`) and the Edge
function (`_shared/featured-players.ts`) now pick on minutes, goals and assists, so a
row here means one of those two regressed — check which surface wrote the card before
assuming both did. A `rk` of null means no stats row at all, which is the
`minutes IS NULL` case the pickers treat as unproven, not as a zero.

The wider lesson for this skill: **an audit that only tests truth will pass a card
that is useless.** The same gap sat in `content-audit`, which checks a title claim
against the table and would happily approve a true sentence about a player nobody
has seen since August. When you add a surface here, ask what a customer would notice
about it, not only what would be false.

## 5. Player dossiers

`player_cards` (T3 bottom sheet) is written by `gd-player-dossier` for whoever is in `ones_to_know`, so it lags a change there by one run and keeps rows for players who have left.

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select pc.team_id,pc.player_name,pc.position,pc.updated_at::date from player_cards pc join teams t on t.id=pc.team_id where t.league_id=39 and t.is_active order by pc.updated_at limit 30"
```

Re-run `gd-player-dossier` (`trig_018j7fTzZ9Zt62yctyhiLJhG`) after section 4, and delete rows for players no longer in the squad and no longer in `ones_to_know`.

## 6. Season state, insider items, quiz

Same shape: LLM prose keyed to a moment in the season.

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select team_id,phase,left(state_line,40),generated_at::date from team_season_state order by generated_at limit 25"
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select team_id,count(*),max(created_at)::date from team_insider_items group by 1 order by 3 limit 25"
```

`phase` must match the calendar: `pre_season` in July, `mid_season` from late August, `run_in` from April, `off_season` in June. A phase that disagrees with the date means `gd-season-state` (`trig_01TES8jphjFvp8Qf9e87bDoF`) has not run.

**My Turn, end to end:** run `tools/audit/` (README there). It dumps every question for all 20 clubs from the simulator, today and after the next match, and fact-checks them against the raw feed. A friendly as "next up" (Villa v Sevilla, 2026-10-02) and a ground or photo gone stale were caught this way and nowhere else.

## 7. Hardcoded lists and season labels

Grep for last season's clubs and for a hardcoded year. Both have bitten us: the routines iterated the previous season's 20 clubs for the first month of 2026-27, so Coventry and Hull had literally no content, and `SEASON` was pinned to `2025`.

```bash
grep -rn "west_ham\|wolves\|burnley\|leicester\|southampton" /Users/anton/goaldigger-routines/*.md /Users/anton/goaldigger-routines/*.sh | grep -v backfill_ | grep -v non_pl=
grep -rn "2025-26\|2025/26\|SEASON=\"2025\"\|season=2025" /Users/anton/goaldigger-routines backend/supabase/functions --include=*.md --include=*.sh --include=*.ts
```

Every club list must come from the `teams` table at runtime (`fetch_news.sh` writes `/tmp/_teams.txt`), and every season must be computed from the date (July onwards is the new season). A literal list in a prompt is acceptable only as an illustration alongside the sentence naming `/tmp/_teams.txt` as authoritative.

Also check the relegated clubs are not still receiving content:

```bash
$P "$SUPABASE_DB_URL" -At -F' | ' -c "select team_id,count(*) from content_items where created_at>now()-interval '7 days' and team_id not in (select id from teams where is_active) group by 1"
```

## 8. Grounding guards

These stop a model writing last season's memory into today's article. Confirm they are present, and add a case whenever a new failure appears.

- `post_news.sh`: rejects a results clause naming a non-Premier-League club (unless the sentence is about a cup tie); a bracket token iOS does not substitute (it knows only `[his name]`, `[her name]` and their capitalised and possessive forms, per `AppState.personalise`); and any placeholder at all in `push_title`, `push_text`, `headline`, `immersive_headline` or `everyone_talking_headline`, because nothing personalises those. If you add a surface that renders content text, check whether it calls `personalise()` and update that field list.
- Update the `non_pl` club list at a promotion or relegation.
- `post_team_page.sh`: rejects players outside the current squad, a manager who is not `teams.manager_name`, a tenure year that disagrees with `teams.manager_started_on`, last-season phrasing, fan voice, `?`/`!`, and placeholders other than `[his name]`.
- `MATCHDAY_PROMPT.md`: results, season record and a player's club come only from the fetched payloads.

Test a guard rather than trusting it, using the sentence that got through last time. The routines repo needs its own env names:

```bash
cd /Users/anton/goaldigger-routines
set -a && source /Users/anton/FantasyLeague/backend/.env && set +a
export SUPABASE_SERVICE_KEY="$SUPABASE_SERVICE_ROLE_KEY"
cat > /tmp/t.json <<'EOF'
{"team_id":"chelsea","type":"news","headline":"Chelsea beaten","body":"It is Chelsea first loss of the season, snapping wins over Brighton, Luton, and Fulham.","push_text":"Chelsea lost the derby.","push_title":"Two good minutes","talking_points":["a","b","c"]}
EOF
bash post_news.sh /tmp/t.json 2>&1 | grep -E "^ERROR|found:"   # expect the non-PL rejection
```

A payload that clears every guard fails at the POST with `HTTP 401` on this machine (the local REST keys have been dead since 2026-05-11), which is how you tell "validators passed" from "validators rejected" without writing to production.

## 9. Store copy and marketing

The listing is the promise a paying customer measures the app against, and no cron touches it.

```bash
grep -rn "Arsenal, Manchester United, or West Ham\|3am\|spam" docs/archive/APP_STORE_STRATEGY.md docs/archive/APP_STORE_V2.0_COPY.md 2>/dev/null
```

Club names, club counts, feature claims and screenshots all go stale. Anything the app no longer does must come out of App Store Connect. This one needs Anton; list it, do not edit the listing yourself.

### 9a. The TikTok quiz series

`goaldigger-marketing/account-1-goaldigger/render/src/tiktok/quiz.json` holds 60 hand-written
football facts, and the whole brand promise is that we explain football correctly. Nothing checks
them: the lint enforces voice and length, not truth.

```bash
Q=~/goaldigger-marketing/account-1-goaldigger/render/src/tiktok/quiz.json
python3 -c "
import json,sys
for x in json.load(open(sys.argv[1])):
    for q in x['questions']: print(x['slug'], '|', q['q'], '->', q['options'][q['correct']])
" \$Q
```

Read the list and check it against the current laws and competition rules. The ones that rot are
anything with a **number** (subs allowed, teams in the league, matches played, points for a win) and
anything about a **competition format**. One was already caught this way: "a replay happens when the
tie is drawn" was true when it was written and false by the time it rendered, because the FA Cup
abolished replays from the first round proper.

A wrong answer here is worse than a stale team page. It is a video, it lives on somebody's phone, and
it is us being wrong about the one thing we claim to be for. Re-render any quiz you change:
`cd ~/goaldigger-marketing/account-1-goaldigger/render && npx remotion render Quiz-NN out/tiktok/quiz/NN-<slug>.mp4`

## 10. iOS constants

```bash
grep -rn "hideAfter\|WCSeason" ios/GoalDigger/Models/FeedContext.swift
```

`WCSeason.hideAfter` is a hardcoded date that hides the World Championship surfaces. Any date, country list or club list compiled into the app needs a build and a release, so raise it as its own task with the lead time called out.

### 10a. Club history pages

```bash
ls ios/GoalDigger/Resources/ClubHistory/ && python3 tools/myturn/validate_club_history.py
```

Each `<club>.json` is bundled and hand-verified (`verified_at`). After a season ends: add the finish, any honour (count and year), and the manager's era line; after a manager change: close the era's years. Lines that rank a person ("more than anyone else", "top of the club's scoring list") rot when a record falls, so re-check them against the club's own records page. The validator checks shape only, never a fact.

## Reporting

Write the result into `SJALVRANNSAKAN_2026-09.md` (or the current audit report) as a numbered finding: the evidence with the query that produced it, what a customer would have seen, what you changed, and what is left. Update `MEMORY.md` if a routine, trigger id or table changed.

## Extending this skill

**Whenever you add a surface that holds a manually-maintained or slowly-rotting fact, add it here in the same pass.** A new surface is one of:

- a new column or table a human fills in by hand (add it with a `*_verified_at` timestamp, and add a section here saying which web source verifies it),
- a new LLM-written card, item type or feed surface (add a freshness query and say who rewrites it and how often),
- a new hardcoded list, date or season label in a prompt, script, Edge Function or Swift file (add it to the grep in section 7),
- a new external feed (say in one line which of its fields we trust and which we do not, the way section 2 does for managers).

The test for whether a surface belongs here: if it were six months out of date, would a paying customer notice? If yes, it belongs here, with a command that shows its age.
