# The weekly recap page — design note (PLAN_2026-12-16 C)

Anton, 2026-12-15: the Monday brief push is too small for everything that happened, so it
opens a page: the week in three lines, the surprises first, his club's week, the table
movers, then every Premier League match of the week as a row that opens. The whole league,
not only his club. No push is added, widened or retimed: the brief push is unchanged.

## Who computes what

| Piece | Where | How |
|---|---|---|
| Match facts (score, scorers with minutes, how it went) | `_shared/recap-facts.ts`, pure | `match_status_state` rows; "how it went" is `classifyFinish` from the winner's side (home side in a draw), never a second reading |
| "Out of the ordinary" (at most four) | same file | scored candidates: table-gap upset, margin of 3+, comeback / blown lead / late decider (from `classifyFinish`), six goals or more, both sides led in a draw, a league run ending (standings `form`, walked in kickoff order; a run that fills the five-letter form is "at least"; a higher-placed home side's run ending needs a longer run and scores lower), a red card on a side that did not win |
| Table before and after | same file | the latest Premier League standings snapshot in `raw_fetch_logs`; a result is counted in it when the match finished an hour or more before the snapshot was fetched. Before = snapshot minus counted results, after = snapshot plus the rest. Same sort for both (points, goal difference, goals for) |
| Prose: three lines, one line per surprise, one line per match | the `gd-sunday-brief` routine (claude.ai subscription), once a week | written from the facts, after the twenty briefs |
| Prose guard | `post_recap.sh` + `recap_checks.py` (routines repo) | every score, minute, hat-trick and capitalised name in a line must be in the facts for that match (or the week, for the three lines); a failing line is dropped, the rest is written |
| His club's week | the existing `sunday_brief` card | unchanged; the page shows the card it was opened from |

Why routine-ingest and not a new Edge function: the routine's only credential is
`ROUTINE_INGEST_KEY`, and routine-ingest is the one door it opens. Two actions there
(`recap_facts`, `upsert_recap`, in `routine-ingest/recap.ts`) call the pure builder, so the
facts are computed in exactly one place, and the write recomputes them server-side: the
routine sends prose only and can never store a score. No Claude call anywhere in the path.

## Week

`week_of` is the London date of the Monday the brief lands. The week is every Premier League
fixture kicking off after the previous Monday 08:00 London and before this Monday ends.
match_status_state has no row for a game that has not kicked off, so the week's unplayed
fixtures come from the latest cached `api_football_fixtures_next` run in `raw_fetch_logs`
(data-fetcher, every club, `next=30`; no API call). A Monday-night game is in the facts as not
started ("Mon 20:00") and appears again, finished, in next week's recap. A postponed game
shows as postponed only if that cache still lists it. A week with a midweek round shows both rounds.

## Table `weekly_recaps` (migration 174)

```
week_of       date PRIMARY KEY      -- the Monday, London
league_id     integer NOT NULL DEFAULT 39
facts         jsonb   NOT NULL      -- RecapFacts below, written only by routine-ingest
prose         jsonb                 -- null until a guarded prose row lands
generated_at  timestamptz NOT NULL DEFAULT now()
```

RLS on; policy `weekly_recaps_read` for anon, SELECT, `true`; `REVOKE ALL … FROM PUBLIC,
anon, authenticated` then `GRANT SELECT … TO anon`. Writes only by service_role
(routine-ingest). No function is created.

## The JSON

```jsonc
// facts (version 1)
{ "version": 1, "week_of": "2026-12-14", "league_id": 39,
  "window": { "from": "2026-12-07T08:00:00Z", "to": "2026-12-15T00:00:00Z" },
  "matches": [{
    "fixture_id": 1557509, "kickoff": "2026-12-13T16:30:00Z", "status": "FT", "finished": true,
    "home": { "id": "coventry", "name": "Coventry", "rank_before": 15 },
    "away": { "id": "aston_villa", "name": "Aston Villa", "rank_before": 6 },
    "score": { "home": 0, "away": 6 }, "ht": { "home": 0, "away": 2 },
    "goals": [{ "side": "away", "player": "Ollie Watkins", "minute": "12'", "own_goal": false, "penalty": false }],
    "reds": { "home": 0, "away": 0 },
    "how": { "situation": "win_big", "winner": "away", "line": "Aston Villa won by six" } }],
  "surprises": [{ "fixture_id": 1557509, "kinds": ["big_margin", "goals"], "score": 11,
                  "fact": "Aston Villa won 6-0 at Coventry", "why": "Biggest margin of the week" }],
  "table": { "as_of": "…", "rows": [{ "id", "name", "rank", "rank_before", "points", "played", "gd" }],
             "climbers": [ … ], "fallers": [ … ] } }   // table is null when no snapshot

// prose (all optional; a line is absent when the guard dropped it)
{ "three_lines": ["…", "…", "…"],
  "surprises": [{ "fixture_id": 1557509, "line": "…" }],
  "matches":   [{ "fixture_id": 1557509, "line": "…" }] }
```

## The routine step

`SUNDAY_BRIEF_PROMPT.md` step 4, after the briefs (and also when 0b finds every brief done):
`bash post_recap.sh --facts > /tmp/recap_facts.json` asks routine-ingest for the facts; if
`has_prose` is true it stops (a retry slot). Otherwise it writes the prose JSON from those
facts only and pipes it to `bash post_recap.sh`, which re-reads the facts, drops any line the
guard rejects, and sends `upsert_recap`. A run that writes no prose still sends the facts
(prose `null`), so the page has its facts.

## The app

A tap on a `sunday_brief` card, from the push or the feed, goes through `RecapGate`
(`Views/Recap/`): it loads the card (push taps have none in hand), then the recap row for the
card's London Monday. Row found: `WeeklyRecapView`, with section (c) from the card. No row,
not a brief, or any error: `ContentDetailView` exactly as before. `recap_opened` (`source`
push|feed, `club`) is logged when the page appears (migration 173).

## Fallbacks

- No prose: three lines are hidden, surprises show the computed fact line, match rows show
  scorers and "how it went" without the extra line.
- No standings snapshot: `table` is null, no movers section, surprises without the table gap.
- No recap row (routine failed, or a brief from before this shipped): the article view.

## Limits

`upsert_recap` has no hourly limit: it upserts one row keyed by a Monday no more than eight
days old (never a future one), with facts computed server-side, so a runaway can only rewrite
two rows. Prose is plain text: `<`, `>`, links and markdown links are refused. The standings
are read whole (`data->parameters->>league=eq.39`), with no array index in the PostgREST URL.
