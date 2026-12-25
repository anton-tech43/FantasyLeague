# Live takes: plan

**Status:** plan agreed with Anton on 2026-10-29. Phase 0 built and deployed
2026-11-01 (dry run: decided and logged, nothing sent). **Phase 1 built and
live 2026-11-03** (Anton: "kör direkt"): `LIVE_TAKES_MODE = "live"`, the take
is the Live Activity note per side at 30', HT and 70' (see "Phase 1 as
built"). Phases 2-3 not built.

Match statistics turned into one line she can say, so she sounds like one of
the lads (memory: she wants to sound smart). It is the "4. stats" item.

## What she gets

| When | Where | What | New push? |
|---|---|---|---|
| ~30' | Live Activity, the `note` line under the score | a take on how it is going | No. A silent update. |
| Half-time | the existing HT push, in the `Say: "…"` slot | the take, instead of the generic saying | No. Same push, better line. |
| HT tap | live card at the top of her club's feed | the take plus "If someone pushes back: …" | No. |
| ~70' | Live Activity `note` | a second-half take | No. Silent. |
| Full time | Matchday › After, the verdict line | the verdict plus a push-back line | No. |

Silence whenever nothing stands out. A dull game gives no note, the generic
HT saying and today's verdict.

## Rules for every line (from the brainstorm)

- Plain pub talk. No word she could not explain in one sentence: no "xG",
  no "low block". Stats stay hidden; one number is fine when saying it is
  the smart thing ("One shot on target and they score").
- An opinion about what should happen, never a verdict on what the squad
  can do. "They need to shoot from the edge of the box more", not "they need
  someone who'll actually shoot".
- At least two stats must agree before a line fires. A single number is
  never enough.
- Conclusions only, never a reaction to one moment. The feed is minutes
  behind.
- Decided in code, deterministic, with no model call (CLAUDE.md, PUSH_RULES).

## Where it already fits (found 2026-10-29)

- `MatchActivityAttributes.ContentState.note` exists, and the widget draws it
  on the lock screen and in the expanded Dynamic Island (2 lines, 12 pt). It
  has been in every build since 2.1 (235c2a9), so 2.2 and 2.3 show it too,
  and no app build is needed for the Live Activity part. Nothing sets it today.
- The HT push body is `periodBody + Say: "<saying>"` (`goal-push.ts`
  `renderHalfTimePush`, `withSaying`). The take replaces the saying from
  `HT_SAY_*`, and `withSaying` already trims to the lock-screen budget.
- An HT push tap opens her club's feed (`AppDelegate`, `pendingOpenFeed`),
  where `LiveMatchCard` (tier 2+) reads `live-brief-current`, which already
  reads `match_status_state`.
- The After verdict is `renderVerdict` in `_shared/last-match.ts`. It is
  stored in `team_pages.content.cards.last_match` and already gets one
  `/fixtures/statistics` call at full time.

## The traps (each one has a fix in the build)

1. **"They" has no owner on the Live Activity.** Updates go to every
   `kind='update'` token for the fixture, home and away followers alike.
   *Fix:* split the update tokens by `team_ids`. A token following exactly
   one side gets that side's note; a token following both sides or neither
   (WC-era `country_ids` rows) gets no note. Lines name the team ("Arsenal
   have had all the ball…"), because the activity shows two teams.
2. **A note vanishes on the next update.** Every update replaces the whole
   ContentState, so a goal update without `note` wipes it. *Fix:* keep the
   current note per side in `match_status_state` and include it in every
   update. A **score change clears it**: a "they're not hurting them" note
   is wrong the moment they score. The HT status change clears it too, and
   the end state never carries one.
3. **Breaking the minute-only logic.** `sig` is `score-status-minute`, and
   `minuteOnly` strips the last segment. Putting the note into `sig` would
   make a note change look like a goal (priority 10). *Fix:* the note gets its
   own `la_note_sig`. A note-only change is sent at priority 5 on a tick with
   no other update; on a tick with one, it rides along.
4. **A silent update must stay silent.** An `alert` on a Live Activity
   update lights up the screen and can buzz. *Fix:* no `alert` on any update
   that carries a note; a test asserts it.
5. **Firing late.** If a deploy or a missed cron tick lands at 41', a "30
   minutes in" line is wrong. *Fix:* windows are 30'–36' in `1H` and 70'–76'
   in `2H`, there is a marker per moment (`TAKE_30`, `TAKE_70`) in
   `briefs_fired`, and an observed window is required, mirroring the HT
   first-observation guard. A missed window is skipped, not caught up.
6. **Holding up the HT push.** *Fix:* the stats call at HT gets a short
   timeout. If it fails or returns nothing, the push goes out with today's
   copy. The HT push never waits for or depends on stats.
7. **Stats that lag or are missing.** Cup ties at small grounds return
   nothing; the feed can trail by a minute or two. *Fix:* any missing input
   means silence for that rule, never a default of 0. (`renderVerdict`
   treats a missing value as 0 today: `?? 0`. Fix that in passing.)
8. **Extra time, penalties, `INT`, `SUSP`, abandoned.** No takes after 90';
   the verdict keeps its `unusualFinish` fallback.
9. **One device following both teams** (a derby between her two clubs).
   No Live Activity note. The HT push keeps whatever `sendPlayingTeamPush`
   does for a two-sided device today, so there is no new behaviour.
10. **Line length.** The note has 2 lines at 12 pt on a narrow phone. *Fix:*
    every line and backup is at most 60 characters, and a test runs over every
    variant.
11. **Trusting the feed.** `/fixtures/statistics` is still marked
    **unverified** in DATA_SOURCES.md. *Fix:* phase 0 below. Nothing reaches a
    phone before it is done.
12. **Repetition.** Seeded by fixture and side (`seededRng`), like the
    existing push copy, so a re-run picks the same line. 2–3 variants per
    situation.

## Build

**Phase 0: data and dry run (backend only)**
- `_shared/match-take.ts`, a pure function:
  `decideTake(moment, mine, theirs, score, htSnapshot?) → {kind, line, backup} | null`.
  The thresholds are constants at the top. Each situation from the brainstorm
  is one rule with its two agreeing conditions; the rest return null.
- `parseFixtureStats` gains `corners`, `fouls`, `yellow` and `red`, plus
  `saves` (goalkeeper saves).
- `match_status_state.stat_snapshots jsonb` holds `{ "30": …, "ht": …, "70": …,
  "ft": … }`, one `/fixtures/statistics` call per moment. That is about 4
  calls per match, or about 40 on a full Premier League Saturday, against the
  7,500 cap. The HT snapshot is what makes "since half-time" lines possible.
- `LIVE_TAKES_MODE = "dry_run"`: decide and log to `pipeline_health` (stage
  `live_take`, target `take:<fixture>:<side>:<moment>`). Nothing is sent.
- Deno tests:
  - Each brainstorm scenario as a fixture: fires, with the right kind.
  - The dull 0–0, missing stats, a single strong stat: silent.
  - Every variant is at most 60 characters.
  - No banned words (xG, expected, low block, …).
- One weekend of dry run. By hand, compare 4–5 matches' 30', HT and FT
  numbers against BBC or Sky, and write the result into DATA_SOURCES.md.
  Anton reads the logged takes and says which ones he would say.

**How to review the dry run** (phase 0 as built, 2026-11-01)
- Code: `_shared/match-take.ts` (rules, thresholds at the top, 20 situations),
  `match-watcher` `liveTakeDryRun` (after the tick's pushes; markers
  `TAKE_30`, `TAKE_HT`, `TAKE_70`, `TAKE_FT`, claimed before the stats call),
  migration 155. `LIVE_TAKES_MODE` in match-watcher is `"dry_run"`.
- Only followed clubs get a row. A silent moment logs `silent | <reason>`
  (`no stats`, `missing …`, `nothing stands out`).
- The weekend's takes per match, side by side with the score at that moment
  and the final score:

  ```sql
  SELECT to_char(m.kickoff_time AT TIME ZONE 'Europe/London', 'Dy HH24:MI') AS ko,
         m.home_team_id || ' v ' || m.away_team_id AS match,
         split_part(p.target, ':', 4) AS moment,
         m.stat_snapshots -> split_part(p.target, ':', 4) ->> 'score' AS score_then,
         m.home_goals || '-' || m.away_goals AS final,
         split_part(p.target, ':', 3) AS side,
         p.message
    FROM pipeline_health p
    JOIN match_status_state m ON m.fixture_id = split_part(p.target, ':', 2)::int
   WHERE p.stage = 'live_take' AND p.created_at > now() - interval '4 days'
   ORDER BY m.kickoff_time, m.fixture_id,
            array_position(ARRAY['30', 'ht', '70', 'ft'], split_part(p.target, ':', 4)), side;
  ```

- The numbers behind them, for the BBC/Sky comparison:

  ```sql
  SELECT m.fixture_id, m.home_team_id || ' v ' || m.away_team_id AS match, s.moment,
         s.snap ->> 'elapsed' AS min, s.snap ->> 'score' AS score, s.snap -> 'home' AS home, s.snap -> 'away' AS away
    FROM match_status_state m, jsonb_each(m.stat_snapshots) AS s(moment, snap)
   WHERE m.kickoff_time > now() - interval '4 days'
   ORDER BY m.kickoff_time, m.fixture_id, array_position(ARRAY['30', 'ht', '70', 'ft'], s.moment);
  ```

- Budget: 3 new calls per match (30', HT, 70'); full time reuses the After
  card's call. A full Premier League Saturday is about 30 calls against the
  7,500 cap.

**Phase 1: Live Activity note (backend only; works on 2.2/2.3/2.4)**
- Traps 1–5 and 9. `LIVE_TAKES_MODE = "live"`.
- Test: `simctl` cannot run a push-driven activity update reliably, so use a
  dev token on a device. Check that a goal clears the note, that a note-only
  change goes at priority 5, and that the other side's follower gets no note.
- Watch `pipeline_health` LA sends per match: priority-10 count unchanged.

**Phase 1 as built** (2026-11-03, migration 158, `_shared/la-notes.ts`)
- `liveTake` (match-watcher) writes each followed side's take for 30', HT and
  70' to `match_status_state.la_takes` `{home, away, score, moment}` (a
  take never outlives the score or period it was decided at); a silent side gets no
  note, which clears an older one. Full time is decided and logged but never
  sent. `pipeline_health` `live_take` rows: `success` = stored for the Live
  Activity, `skipped` = silent or full time, `failure` = the write failed.
- The next tick's Live Activity update carries it (up to a minute later):
  update tokens are split by `team_ids` (exactly one side of the match → that
  side's note; both or neither → none). A note-only change goes at priority
  5, only to the side whose note changed; any other update carries the notes.
  `la_note_sig` is the notes last sent. Cleared by a score change, the change
  to HT, anything but 1H/HT/2H, and 2H past 90'. The end and the sweep never
  carry a take (the shootout note stays as it was). Line ≤ 60 is checked again
  when read back (`parseTakeNotes`).
- Broadcast channels (LA_CHANNELS=on): `la_channels` `{env: {home, away,
  neutral}}`, one channel per audience that has a phone, chosen at
  push-to-start by the token's `team_ids`; each gets its own content-state.
  Logged `la:<fixture>:<event>:p<prio>:channel:<audience>`; token sends that
  carry a note are logged `…:take:<side>`.
- The HT push copy is unchanged (phase 2).
- Watch a match night:

  ```sql
  -- the takes and whether each was stored for sending
  SELECT created_at AT TIME ZONE 'Europe/London' AS at, target, status, message
    FROM pipeline_health WHERE stage = 'live_take' AND created_at > now() - interval '12 hours'
   ORDER BY created_at;
  -- the Live Activity sends per match, by priority and audience (note-only = p5 :take / :channel)
  SELECT split_part(target, ':', 2) AS fixture, split_part(target, ':', 4) AS prio,
         substring(target from ':p[0-9]+:(.*)$') AS route, split_part(target, ':', 3) AS event, count(*), count(*) FILTER (WHERE status = 'success') AS ok
    FROM pipeline_health WHERE stage = 'la_send' AND created_at > now() - interval '12 hours'
   GROUP BY 1, 2, 3, 4 ORDER BY 1, 4, 2, 3;
  -- the notes on the row right now
  SELECT fixture_id, status, elapsed, home_goals || '-' || away_goals AS score, la_takes, la_note_sig, la_channels
    FROM match_status_state WHERE status IN ('1H', 'HT', '2H');
  ```

**The match line, 2026-12-25** (`_shared/match-line.ts`, `match-watcher/match-notes.ts`)
Anton: always a line during the match, never a generic one. The takes were
silent for 96% of sides at 30', 66% at half-time and 52% at 70', and a goal
cleared them. So "silence whenever nothing stands out" no longer holds for the
Live Activity: where there is no take, a line is built from the score, the
scorers, red cards and the facts the club page froze at kickoff
(`next_fixture.say_facts`: table, last meetings, form, derby, cup tie). A take
still wins. The line changes on a goal or a red card and otherwise about every
six to twelve minutes, silently at priority 5. Neutral devices get the home side's
match line, never a take. The activity starts with a line. The end still
carries none. Line ≤ 75 (`MAX_NOTE`); takes keep to 60.

Rewritten the same day after Anton's "why would you say it's a derby, your
partner knows that": a fresh agent judged all ~140 lines as he would hear them
and about 20 survived. The bar is the eight rules at the top of
`match-line.ts` (what just happened: `match-line-moments.ts`); run a cold critic over any new line. A run of meetings must be
under three years old, table lines need a small gap, tactics need the right
minute, and an injured scorer is never named (`isInjured`, which also covers
the "Say this before" line).

**Phase 2: HT push + live card + After (backend + one app build)**
- HT: `renderHalfTimePush` takes an optional take per side. When present it
  replaces the `HT_SAY_*` pick.
- The take and backup are stored on `match_status_state` per side.
  `live-brief-current` returns `take` and `take_backup` (old apps ignore
  unknown keys). `LiveMatchCard` shows the take and, under it, "If someone
  pushes back: …".
- After (Anton, 2026-10-29: "when you open post game you can read how the
  match played out, so you have a good take"). The After card becomes the
  story of the game, and it must agree with what was pushed:
  - The verdict starts from `ftSituation` (`goal-push.ts`), the same
    function that picks the full-time push. Today `renderVerdict` has its own
    rules, so the push can say "comeback" while After says something else.
  - Under it, how the game went by phase. These are the takes we decided at
    30', HT and 70' (stored per side), and the ones that were silent are left
    out. Example: "Had all the ball first half and nothing to show for it.
    Brighton didn't have a shot after the break. Won it in the 88th minute."
  - Then the line to say plus "If someone pushes back: …".
  - `renderVerdict` returns `{line, backup}` and the card stores `story[]`
    and `verdict_backup`. The app shows them when present.
- PUSH_RULES.md: one paragraph saying that the HT line can now come from
  stats and that the Live Activity note is silent. Run
  `verify-push-rules.sh`.

**Phase 3 (later): patterns across matches**
- "Third game running…" needs the last few matches' snapshots per club.
  Read them from the stored `last_match` cards. Not before phases 0–2 have
  run for a few weeks.

## Not doing

- A new push of any kind.
- Reacting to single moments (a goal, a chance, a save).
- Showing the numbers behind a line on the lock screen. The backup line is
  the basis, in words, in the app.
