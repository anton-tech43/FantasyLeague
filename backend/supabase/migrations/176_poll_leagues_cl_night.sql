-- 176: poll_leagues() branch E, a Champions League night with no English club
-- (docs/CL_NIGHT_DESIGN.md §2). Needs 175 (watch_fixtures).
--
-- Kept apart so the poll can be switched on on its own day: until this is
-- applied match-watcher only sees league 2 when one of our clubs plays, and
-- the watch path handles whatever league-2 fixtures that tick fetched.
--
-- Branch E: every watch fixture not yet over, from 30 minutes before kickoff
-- to four hours after. Branch A uses 35 minutes for the T-25 kickoff push; the
-- bell's kickoff push is on the whistle, so 30 is enough. Cost: one league-2
-- call a minute while any is in the window, about 285 on a night with no
-- English club (17:45 and 20:00 kickoffs), about 130 more than today when one
-- of ours plays at 20:00. 7,500 a day is the cap.
--
-- Body copied from the live definition (pg_get_functiondef, 2026-12-16); only
-- branch E is new.
--
-- Check after applying:
--   SELECT has_function_privilege('anon', 'public.poll_leagues(timestamptz)', 'EXECUTE');  -- f
--   SELECT * FROM public.poll_leagues('<a CL kickoff>'::timestamptz);  -- includes (2, that date)

BEGIN;

CREATE OR REPLACE FUNCTION public.poll_leagues(at timestamp with time zone DEFAULT now())
 RETURNS TABLE(league_id integer, poll_date date)
 LANGUAGE sql
 STABLE
AS $function$
  WITH covered AS (
    SELECT DISTINCT t.league_id FROM teams t
    WHERE t.is_active AND t.league_id IS NOT NULL AND t.entity_type <> 'tournament'
    UNION
    SELECT unnest(ARRAY[2, 3, 848, 48, 45])
  ),
  latest AS (
    -- Newest fixture feed per active CLUB or COUNTRY. A tournament row's feed
    -- is every club's fixtures in that competition, so it is excluded by
    -- entity_type, not by whether it happens to have a league_id.
    SELECT DISTINCT ON (r.team_id) r.team_id, r.data, r.fetched_at
    FROM raw_fetch_logs r
    JOIN teams t ON t.id = r.team_id
      AND t.is_active
      AND t.league_id IS NOT NULL
      AND t.entity_type <> 'tournament'
    WHERE r.source = 'api_football_fixtures_next'
      AND r.fetched_at > at - INTERVAL '3 days'
      -- A rate-limited 200 is stored too, with response []. Taking it as the
      -- newest feed hid that club's next match from branch A, and since 133
      -- an empty result means match-watcher is not called at all (138).
      AND jsonb_typeof(r.data->'response') = 'array'
      AND jsonb_array_length(r.data->'response') > 0
    ORDER BY r.team_id, r.fetched_at DESC
  ),
  upcoming AS (
    SELECT (f->'league'->>'id')::int AS league_id,
           (f->'fixture'->>'id')::int AS fixture_id,
           (f->'fixture'->>'date')::timestamptz AS kickoff
    FROM latest, LATERAL jsonb_array_elements(latest.data->'response') f
    WHERE f->'league'->>'id' ~ '^[0-9]+$'
      AND f->'fixture'->>'date' IS NOT NULL
  )
  SELECT DISTINCT league_id, (kickoff AT TIME ZONE 'UTC')::date AS poll_date FROM (

    -- A. Kicking off, or should be under way, per the fixture feed.
    SELECT u.league_id, u.kickoff
    FROM upcoming u
    WHERE u.league_id IN (SELECT c.league_id FROM covered c)
      AND u.kickoff BETWEEN at - INTERVAL '4 hours' AND at + INTERVAL '35 minutes'
      AND NOT EXISTS (
        SELECT 1 FROM match_status_state s
        WHERE s.fixture_id = u.fixture_id
          AND s.status IN ('FT','AET','PEN','PST','CANC','ABD','AWD','WO')
      )

    UNION ALL

    -- B. Already observed and not finished.
    SELECT s.league_id, s.kickoff_time
    FROM match_status_state s
    WHERE s.status NOT IN ('FT','AET','PEN','PST','CANC','ABD','AWD','WO')
      AND s.kickoff_time BETWEEN at - INTERVAL '6 hours' AND at + INTERVAL '35 minutes'
      AND s.league_id IN (SELECT c.league_id FROM covered c)

    UNION ALL

    -- D. (145) A level cup tie held as 'BT' after the feed called it finished
    --    (match-watcher levelSingleLegFt). The shootout result can land hours
    --    later: Fleetwood v Arsenal still read "FT 1-1" at 22:00 and "PEN 5-3"
    --    by 06:00. Past branch B's six hours, look every tenth minute until
    --    fourteen hours after kickoff, about 50 calls, so the cards are right
    --    by morning. match-watcher decides whether it is still worth a push.
    SELECT s.league_id, s.kickoff_time
    FROM match_status_state s
    WHERE s.status = 'BT'
      AND s.kickoff_time BETWEEN at - INTERVAL '14 hours' AND at - INTERVAL '6 hours'
      AND extract(minute FROM at)::int % 10 = 0
      AND s.league_id IN (SELECT c.league_id FROM covered c)

    UNION ALL

    -- E. (176) A Champions League night: every league-2 fixture of the
    --    evening, ours or not, for the watch list and its bells
    --    (match-watcher/watch-night.ts). watch_fixtures is seeded from
    --    the cached feed by seed_watch_fixtures(); the poll keeps status.
    SELECT 2, w.kickoff_time
    FROM watch_fixtures w
    WHERE w.status NOT IN ('FT','AET','PEN','PST','CANC','ABD','AWD','WO')
      AND w.kickoff_time BETWEEN at - INTERVAL '4 hours' AND at + INTERVAL '30 minutes'

    UNION ALL

    -- C. Degrade per club whose fixture feed is stale.
    SELECT t.league_id, at
    FROM teams t
    WHERE t.is_active AND t.league_id IS NOT NULL AND t.entity_type <> 'tournament'
      AND NOT EXISTS (
        SELECT 1 FROM raw_fetch_logs r
        WHERE r.team_id = t.id
          AND r.source = 'api_football_fixtures_next'
          AND r.fetched_at > at - INTERVAL '3 days'
      )
  ) x;
$function$;

REVOKE EXECUTE ON FUNCTION public.poll_leagues(timestamptz) FROM PUBLIC, anon, authenticated;

COMMIT;
