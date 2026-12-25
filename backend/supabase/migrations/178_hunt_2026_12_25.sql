-- 178_hunt_2026_12_25.sql — three functions from the bug hunt of 2026-12-25.
-- Bodies are the live definitions with only the change named here.
--  * get_pipeline_diagnostics: no longer returns the first characters of the
--    cron key (they ended up in public maintenance reports).
--  * sync_player_stats_from_raw: age from the birth date; a player's numbers
--    are the ones he made for the club he is at (January movers).
--  * seed_watch_fixtures: a postponed Champions League match follows its new date.
BEGIN;

CREATE OR REPLACE FUNCTION public.get_pipeline_diagnostics()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    result JSONB;
    cron_jobs JSONB;
    cron_runs JSONB;
    vault_secret_present BOOLEAN;
    accessor_present BOOLEAN;
    recent_http JSONB;
    http_health JSONB;
    key_prefix TEXT;
    key_len INT;
    key_shape_ok BOOLEAN;
BEGIN
    -- Cron job bodies (sanitized: only first 400 chars of command).
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'jobname', jobname,
        'schedule', schedule,
        'active', active,
        'command_excerpt', LEFT(command, 400)
    ) ORDER BY jobname), '[]'::jsonb)
    INTO cron_jobs
    FROM cron.job
    WHERE jobname IN ('match-watcher-1min', 'notification-sweep',
                      'goaldigger-cron-heartbeat-check', 'goaldigger-daily-pipeline');

    -- Last 20 runs of match-watcher-1min (pg_cron-level status — necessary
    -- but not sufficient; see http_responses below for actual HTTP outcome).
    SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.start_time DESC), '[]'::jsonb)
    INTO cron_runs
    FROM (
        SELECT jrd.start_time, jrd.end_time, jrd.status, jrd.return_message
        FROM cron.job_run_details jrd
        JOIN cron.job j ON j.jobid = jrd.jobid
        WHERE j.jobname = 'match-watcher-1min'
        ORDER BY jrd.start_time DESC
        LIMIT 20
    ) r;

    -- Last 20 actual HTTP responses (the layer cron.job_run_details misses).
    -- A 401 here while cron.job_run_details says "succeeded" is the exact
    -- silent-failure pattern that killed pushes for 6 days.
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', id,
        'status_code', status_code,
        'content_preview', LEFT(content::text, 200),
        'created', created
    ) ORDER BY id DESC), '[]'::jsonb)
    INTO recent_http
    FROM (
        SELECT id, status_code, content, created
        FROM net._http_response
        ORDER BY id DESC
        LIMIT 20
    ) h;

    -- Rolling 24h health summary — at-a-glance "what fraction of cron
    -- invocations are actually reaching the function".
    SELECT COALESCE(jsonb_object_agg(status_code::text, n) FILTER (WHERE status_code IS NOT NULL), '{}'::jsonb)
    INTO http_health
    FROM (
        SELECT status_code, COUNT(*) AS n
        FROM net._http_response
        WHERE created > NOW() - INTERVAL '24 hours'
        GROUP BY status_code
    ) s;

    -- Vault secret existence + KEY SHAPE CHECK. If the Vault contains a
    -- non-JWT-shape key the gateway will 401 on every cron tick. JWT shape
    -- starts with `eyJ` (the base64 of `{"alg":...`) and is ~219 chars.
    SELECT EXISTS (
        SELECT 1 FROM vault.secrets WHERE name = 'cron_service_key'
    ) INTO vault_secret_present;

    BEGIN
        SELECT LEFT(public.get_cron_service_key(), 3) INTO key_prefix;
        SELECT LENGTH(public.get_cron_service_key()) INTO key_len;
        key_shape_ok := (key_prefix = 'eyJ' AND key_len > 100);
    EXCEPTION WHEN OTHERS THEN
        key_prefix := NULL;
        key_len := NULL;
        key_shape_ok := FALSE;
    END;

    -- SECURITY DEFINER accessor existence
    SELECT EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'get_cron_service_key'
    ) INTO accessor_present;

    result := jsonb_build_object(
        'cron_jobs', cron_jobs,
        'match_watcher_recent_runs', cron_runs,
        'recent_http_responses', recent_http,
        'http_health_summary_24h', http_health,
        'vault_secret_cron_service_key_present', vault_secret_present,
        'get_cron_service_key_function_present', accessor_present,
        'key_shape_check', jsonb_build_object(
            'length', key_len,
            'is_jwt_shape', key_shape_ok
        ),
        'snapshot_at', NOW()
    );

    RETURN result;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.get_pipeline_diagnostics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pipeline_diagnostics() TO service_role;

CREATE OR REPLACE FUNCTION public.sync_player_stats_from_raw()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  n integer;
BEGIN
  WITH latest AS (
    SELECT DISTINCT ON (r.team_id) r.team_id, t.api_football_id, r.data
    FROM public.raw_fetch_logs r
    JOIN public.teams t ON t.id = r.team_id
    WHERE r.source = 'api_football_players_stats'
      AND t.is_active
      AND jsonb_array_length(COALESCE(r.data->'response', '[]'::jsonb)) > 0
    ORDER BY r.team_id, r.fetched_at DESC
  ),
  rows_ AS (
    -- One row per player per competition, for THIS club only.
    SELECT (e->'player'->>'id')::int AS api_player_id,
           l.team_id,
           e->'player'->>'nationality'            AS nationality,
           -- The feed's own age is a year low for most players; the birth
           -- date in the same payload is right (bug hunt 2026-12-25).
           COALESCE(CASE WHEN e->'player'->'birth'->>'date' ~ '^\d{4}-\d\d-\d\d$'
                         THEN date_part('year', age(current_date, (e->'player'->'birth'->>'date')::date))::int END,
                    NULLIF(e->'player'->>'age', '')::int) AS age,
           (s->'league'->>'id')::int               AS league_id,
           COALESCE(NULLIF(s->'games'->>'appearences', '')::int, 0) AS apps,
           COALESCE(NULLIF(s->'games'->>'minutes', '')::int, 0)     AS minutes,
           COALESCE(NULLIF(s->'games'->>'lineups', '')::int, 0)     AS starts,
           NULLIF(s->'games'->>'rating', '')::numeric               AS rating,
           COALESCE((s->'games'->>'captain')::boolean, false)       AS captain,
           COALESCE(NULLIF(s->'substitutes'->>'in', '')::int, 0)    AS sub_in,
           COALESCE(NULLIF(s->'goals'->>'total', '')::int, 0)       AS goals,
           COALESCE(NULLIF(s->'goals'->>'assists', '')::int, 0)     AS assists,
           COALESCE(NULLIF(s->'goals'->>'saves', '')::int, 0)       AS saves,
           COALESCE(NULLIF(s->'goals'->>'conceded', '')::int, 0)    AS conceded,
           COALESCE(NULLIF(s->'cards'->>'yellow', '')::int, 0)      AS yellow,
           COALESCE(NULLIF(s->'cards'->>'red', '')::int, 0)         AS red
    FROM latest l,
         jsonb_array_elements(l.data->'response') e,
         jsonb_array_elements(e->'statistics') s
    WHERE e->'player'->>'id' ~ '^[0-9]+$'
      AND (s->'team'->>'id')::int = l.api_football_id
  ),
  per_club AS (
    SELECT api_player_id, team_id,
           MAX(nationality) AS nationality,
           MAX(age)         AS age,
           SUM(apps)        AS appearances,
           SUM(minutes)     AS minutes,
           SUM(starts)      AS starts,
           SUM(sub_in)      AS sub_appearances,
           SUM(goals)       AS goals,
           SUM(assists)     AS assists,
           SUM(saves)       AS saves,
           SUM(conceded)    AS conceded,
           SUM(yellow)      AS yellow_cards,
           SUM(red)         AS red_cards,
           BOOL_OR(captain) AS captain,
           -- Minutes-weighted mean of the feed's per-competition rating.
           CASE WHEN SUM(CASE WHEN rating IS NOT NULL THEN minutes ELSE 0 END) > 0
                THEN ROUND(SUM(rating * minutes) FILTER (WHERE rating IS NOT NULL)
                           / SUM(minutes) FILTER (WHERE rating IS NOT NULL), 2)
                ELSE NULL END AS rating,
           SUM(goals)  FILTER (WHERE league_id = 39) AS league_goals,
           SUM(starts) FILTER (WHERE league_id = 39) AS league_starts
    FROM rows_
    GROUP BY 1, 2
  ),
  -- A player who changed club: the numbers he made elsewhere are not this
  -- club's, so he starts at zero until its own feed has him.
  moved AS (
    UPDATE public.players p
       SET appearances = 0, minutes = 0, starts = 0, sub_appearances = 0, goals = 0, assists = 0,
           saves = 0, conceded = 0, yellow_cards = 0, red_cards = 0, rating = NULL, captain = false,
           league_goals = 0, league_starts = 0, stats_updated_at = now()
     WHERE EXISTS (SELECT 1 FROM per_club c WHERE c.api_player_id = p.api_player_id)
       AND NOT EXISTS (SELECT 1 FROM per_club c WHERE c.api_player_id = p.api_player_id AND c.team_id = p.team_id)
  ),
  upd AS (
    UPDATE public.players p
       SET appearances      = b.appearances,
           minutes          = b.minutes,
           starts           = b.starts,
           sub_appearances  = b.sub_appearances,
           goals            = b.goals,
           assists          = b.assists,
           saves            = b.saves,
           conceded         = b.conceded,
           yellow_cards     = b.yellow_cards,
           red_cards        = b.red_cards,
           rating           = b.rating,
           captain          = b.captain,
           nationality      = COALESCE(b.nationality, p.nationality),
           age              = COALESCE(b.age, p.age),
           league_goals     = COALESCE(b.league_goals, 0),
           league_starts    = COALESCE(b.league_starts, 0),
           stats_updated_at = now()
      FROM per_club b
     WHERE p.api_player_id = b.api_player_id AND p.team_id = b.team_id
    RETURNING 1
  )
  SELECT count(*) INTO n FROM upd;
  RETURN n;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.sync_player_stats_from_raw() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_player_stats_from_raw() TO service_role;

CREATE OR REPLACE FUNCTION public.seed_watch_fixtures(at timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  n integer;
BEGIN
  WITH latest AS (
    -- data-fetcher's champions_league tournament feed (next=20). A rate-limited
    -- 200 is stored with response [], so take the newest non-empty one.
    SELECT r.data
      FROM public.raw_fetch_logs r
     WHERE r.team_id = 'champions_league'
       AND r.source = 'api_football_fixtures_next'
       AND r.fetched_at > at - interval '3 days'
       AND jsonb_typeof(r.data->'response') = 'array'
       AND jsonb_array_length(r.data->'response') > 0
     ORDER BY r.fetched_at DESC
     LIMIT 1
  ),
  f AS (
    SELECT (x->'fixture'->>'id')::int              AS fixture_id,
           x->'league'->>'round'                   AS round,
           (x->'fixture'->>'date')::timestamptz    AS kickoff_time,
           COALESCE(x->'fixture'->'status'->>'short', 'NS') AS status,
           (x->'teams'->'home'->>'id')::int        AS home_api_id,
           (x->'teams'->'away'->>'id')::int        AS away_api_id,
           left(x->'teams'->'home'->>'name', 64)   AS home_name,
           left(x->'teams'->'away'->>'name', 64)   AS away_name
      FROM latest, LATERAL jsonb_array_elements(latest.data->'response') x
     WHERE x->'league'->>'id' = '2'
       AND x->'fixture'->>'id' ~ '^[0-9]{1,9}$'
       AND x->'teams'->'home'->>'id' ~ '^[0-9]{1,9}$'
       AND x->'teams'->'away'->>'id' ~ '^[0-9]{1,9}$'
       AND x->'teams'->'home'->>'name' IS NOT NULL
       AND x->'teams'->'away'->>'name' IS NOT NULL
       AND x->'fixture'->>'date' IS NOT NULL
  )
  INSERT INTO public.watch_fixtures AS w
    (fixture_id, round, kickoff_time, status, home_api_id, away_api_id, home_name, away_name)
  SELECT fixture_id, round, kickoff_time, status, home_api_id, away_api_id, home_name, away_name
    FROM f
   WHERE kickoff_time BETWEEN at - interval '4 hours' AND at + interval '48 hours'
      -- A match already on the list follows its new date however far away.
      OR EXISTS (SELECT 1 FROM public.watch_fixtures o WHERE o.fixture_id = f.fixture_id)
  -- A moved kickoff is picked up while the match has not started; once
  -- match-watcher has polled it, the poll owns the row. A postponed one opens
  -- again when the feed gives it a new, later date.
  ON CONFLICT (fixture_id) DO UPDATE
     SET kickoff_time = EXCLUDED.kickoff_time, updated_at = now(), status = 'NS',
         markers = CASE WHEN w.status = 'NS' THEN w.markers ELSE '[]'::jsonb END
   WHERE w.kickoff_time IS DISTINCT FROM EXCLUDED.kickoff_time
     AND (w.status = 'NS'
          OR (w.status IN ('PST', 'CANC', 'ABD') AND EXCLUDED.status IN ('NS', 'TBD') AND EXCLUDED.kickoff_time > w.kickoff_time));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.seed_watch_fixtures(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seed_watch_fixtures(timestamptz) TO service_role;

COMMIT;
