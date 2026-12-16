-- 175: Champions League night, the data half (docs/CL_NIGHT_DESIGN.md).
--
-- On a Champions League night the app lists every league-2 match of the
-- evening with a stat line and a bell. This migration holds what that needs;
-- the poll itself (poll_leagues branch E) is the next migration, so it can be
-- applied on its own day.
--
--   * watch_fixtures: one row per league-2 fixture of the night, English
--     clubs' included. Separate from match_status_state on purpose: that table
--     has FKs to teams and ~20 consumers, and none of them change. Public
--     columns are readable by the app (column grant, RLS true); markers,
--     stat_snapshots and goal_events are service-only.
--   * seed_watch_fixtures(): pg_cron 10 6-22/2, ten minutes after data-fetcher
--     wrote the champions_league fixture feed. No API calls.
--   * device_tokens.watch_fixture_ids + save_watch_fixtures(): the bell. At
--     most 6; unknown or finished ids are dropped; shares 169's counter.
--     register_device_token's upsert does not name the column, so a
--     re-register keeps her bells.
--   * claim_watch_marker(), merge_watch_markers(), release_watch_fixture():
--     match-watcher's once-only claims, its marker merge (never a whole-array
--     write), and the bell cleared at a terminal status. Service only.
--   * purge_stale_rows(): live body (pg_get_functiondef, 2026-12-16) plus the
--     DELETE of watch rows older than 7 days and their ids off every phone.
--
-- Checks after applying (each must say what the comment says):
--   SELECT has_table_privilege('anon', 'public.watch_fixtures', 'SELECT');                -- f (columns only)
--   SELECT has_column_privilege('anon', 'public.watch_fixtures', 'line', 'SELECT');       -- t
--   SELECT has_column_privilege('anon', 'public.watch_fixtures', 'markers', 'SELECT');    -- f
--   SELECT has_table_privilege('anon', 'public.watch_fixtures', 'INSERT,UPDATE,DELETE');  -- f
--   SELECT has_function_privilege('anon', 'public.save_watch_fixtures(text,integer[])', 'EXECUTE');     -- t
--   SELECT has_function_privilege('authenticated', 'public.save_watch_fixtures(text,integer[])', 'EXECUTE'); -- f
--   SELECT has_function_privilege('anon', 'public.seed_watch_fixtures(timestamptz)', 'EXECUTE');      -- f
--   SELECT has_function_privilege('anon', 'public.claim_watch_marker(integer,text)', 'EXECUTE');       -- f
--   SELECT has_function_privilege('anon', 'public.release_watch_fixture(integer)', 'EXECUTE');         -- f
--   SELECT has_function_privilege('anon', 'public.merge_watch_markers(integer,text[],text[])', 'EXECUTE'); -- f
--   SELECT has_function_privilege('anon', 'public.purge_stale_rows()', 'EXECUTE');                     -- f
--   SELECT public.seed_watch_fixtures();  -- a number; 0 on a night with no CL match within 48 h

BEGIN;

-- watch_fixtures --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.watch_fixtures (
  fixture_id     integer PRIMARY KEY,
  league_id      integer NOT NULL DEFAULT 2,
  round          text,
  kickoff_time   timestamptz NOT NULL,
  status         text NOT NULL DEFAULT 'NS',
  elapsed        integer,
  home_api_id    integer NOT NULL,
  away_api_id    integer NOT NULL,
  home_name      text NOT NULL,
  away_name      text NOT NULL,
  home_goals     integer,
  away_goals     integer,
  -- The stat line ("3rd v 21st" before kickoff, then match-take's line at
  -- 30', HT, 70', FT) and which moment wrote it. NULL is silence.
  line           text,
  line_moment    text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  -- Service only: once-only claims (WATCH_KICK, WATCH_GOAL:1-0, TAKE_HT,
  -- POLLED, ...), the statistics at each moment, the goal list.
  markers        jsonb NOT NULL DEFAULT '[]'::jsonb,
  stat_snapshots jsonb,
  goal_events    jsonb
);
CREATE INDEX IF NOT EXISTS watch_fixtures_kickoff_idx ON public.watch_fixtures (kickoff_time);

ALTER TABLE public.watch_fixtures ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS watch_fixtures_public_read ON public.watch_fixtures;
CREATE POLICY watch_fixtures_public_read ON public.watch_fixtures FOR SELECT USING (true);
-- Supabase grants ALL on a new table to anon and authenticated by default.
REVOKE ALL ON public.watch_fixtures FROM PUBLIC, anon, authenticated;
GRANT SELECT (fixture_id, league_id, round, kickoff_time, status, elapsed,
              home_api_id, away_api_id, home_name, away_name, home_goals, away_goals,
              line, line_moment, updated_at)
  ON public.watch_fixtures TO anon;
GRANT ALL ON public.watch_fixtures TO service_role;

-- the bell --------------------------------------------------------------------
-- ponytail: no GIN index; device_tokens is ~120 rows and match-watcher reads
-- it with one overlap filter per tick. Add one past ~20k tokens.
ALTER TABLE public.device_tokens
  ADD COLUMN IF NOT EXISTS watch_fixture_ids integer[] NOT NULL DEFAULT '{}';

-- seed_watch_fixtures ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seed_watch_fixtures(at timestamptz DEFAULT now())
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
  -- A moved kickoff is picked up while the match has not started; once
  -- match-watcher has polled it, the poll owns the row.
  ON CONFLICT (fixture_id) DO UPDATE
     SET kickoff_time = EXCLUDED.kickoff_time, updated_at = now()
   WHERE w.status = 'NS' AND w.kickoff_time IS DISTINCT FROM EXCLUDED.kickoff_time;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.seed_watch_fixtures(timestamptz) FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('watch_fixtures_seed', '10 6-22/2 * * *', 'SELECT public.seed_watch_fixtures()');

-- claim_watch_marker: claim_fixture_marker for watch rows ---------------------
CREATE OR REPLACE FUNCTION public.claim_watch_marker(p_fixture_id integer, p_marker text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.watch_fixtures
     SET markers = COALESCE(markers, '[]'::jsonb) || to_jsonb(p_marker)
   WHERE fixture_id = p_fixture_id
     AND NOT (COALESCE(markers, '[]'::jsonb) @> to_jsonb(ARRAY[p_marker]));
  RETURN FOUND;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.claim_watch_marker(integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_watch_marker(integer, text) TO service_role;

-- merge_watch_markers: merge_fixture_markers for watch rows ------------------
-- match-watcher never writes the whole markers array (a claim made since its
-- read would be lost): it adds and removes, like the live merge_fixture_markers.
CREATE OR REPLACE FUNCTION public.merge_watch_markers(p_fixture_id integer, p_add text[], p_remove text[] DEFAULT '{}'::text[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  UPDATE public.watch_fixtures
     SET markers = (
       SELECT COALESCE(jsonb_agg(DISTINCT m), '[]'::jsonb)
       FROM (
         SELECT jsonb_array_elements_text(COALESCE(markers, '[]'::jsonb)) AS m
         UNION
         SELECT unnest(p_add)
       ) x
       WHERE m <> ALL (p_remove)
     )
   WHERE fixture_id = p_fixture_id;
$function$;
REVOKE EXECUTE ON FUNCTION public.merge_watch_markers(integer, text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_watch_markers(integer, text[], text[]) TO service_role;

-- release_watch_fixture: a finished match leaves every phone's bells ----------
CREATE OR REPLACE FUNCTION public.release_watch_fixture(p_fixture_id integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  n integer;
BEGIN
  UPDATE public.device_tokens
     SET watch_fixture_ids = array_remove(watch_fixture_ids, p_fixture_id)
   WHERE watch_fixture_ids @> ARRAY[p_fixture_id];
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.release_watch_fixture(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_watch_fixture(integer) TO service_role;

-- save_watch_fixtures: the app's bell -----------------------------------------
-- Replaces the whole set. Modelled on save_match_calls (169): same token check,
-- same "unknown device", same per-token counter (skip identical at 100,
-- refuse at 300). Only live or upcoming watch fixtures are kept: an unknown or
-- finished id is dropped, not refused, so a phone sending a stale list (a bell
-- on a match that just ended) still saves the new bell, and the column never
-- holds a number match-watcher would not recognise.
CREATE OR REPLACE FUNCTION public.save_watch_fixtures(p_apns_token text, p_fixture_ids integer[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  c_max_bells      CONSTANT integer := 6;
  c_skip_identical CONSTANT integer := 100;
  c_refuse         CONSTANT integer := 300;
  v_ids   integer[];
  v_calls integer;
  v_same  boolean;
BEGIN
  IF p_apns_token IS NULL OR p_apns_token !~ '^[a-fA-F0-9]{64}$' THEN
    RAISE EXCEPTION 'invalid apns_token';
  END IF;
  IF COALESCE(array_ndims(p_fixture_ids), 1) > 1
     OR cardinality(COALESCE(p_fixture_ids, ARRAY[]::integer[])) > c_max_bells THEN
    RAISE EXCEPTION 'at most 6 fixture_ids';
  END IF;
  IF array_position(p_fixture_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'fixture_ids may not contain null';
  END IF;
  -- Stored sorted and distinct, so "identical" below means the same set.
  SELECT COALESCE(array_agg(DISTINCT x ORDER BY x), ARRAY[]::integer[])
    INTO v_ids
    FROM unnest(COALESCE(p_fixture_ids, ARRAY[]::integer[])) AS x
   WHERE EXISTS (
     SELECT 1 FROM public.watch_fixtures w
      WHERE w.fixture_id = x
        AND w.status NOT IN ('FT','AET','PEN','PST','CANC','ABD','AWD','WO')
   );

  SELECT CASE WHEN dt.rpc_window_start > now() - interval '1 hour' THEN dt.rpc_calls ELSE 0 END,
         dt.watch_fixture_ids = v_ids
    INTO v_calls, v_same
    FROM public.device_tokens dt
   WHERE dt.apns_token = p_apns_token;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown device';
  END IF;
  IF v_calls >= c_skip_identical AND v_same THEN
    RETURN;  -- already saved, nothing to change
  END IF;
  IF v_calls >= c_refuse THEN
    RAISE EXCEPTION 'too many calls for this device, try again later';
  END IF;

  UPDATE public.device_tokens
     SET watch_fixture_ids = v_ids,
         rpc_calls         = v_calls + 1,
         rpc_window_start  = CASE WHEN v_calls = 0 THEN now() ELSE rpc_window_start END
   WHERE apns_token = p_apns_token;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.save_watch_fixtures(text, integer[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_watch_fixtures(text, integer[]) TO anon, service_role;

-- purge_stale_rows: live body plus watch_fixtures -----------------------------
CREATE OR REPLACE FUNCTION public.purge_stale_rows()
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  n_la_update   bigint;
  n_la_pts      bigint;
  n_dt_inactive bigint;
  n_errors      bigint;
  n_matches     bigint;
  n_watch       bigint;
  n_bells       bigint;
BEGIN
  DELETE FROM public.live_activity_tokens
   WHERE kind = 'update' AND updated_at < now() - interval '3 days';
  GET DIAGNOSTICS n_la_update = ROW_COUNT;

  DELETE FROM public.live_activity_tokens
   WHERE kind = 'push_to_start' AND updated_at < now() - interval '90 days';
  GET DIAGNOSTICS n_la_pts = ROW_COUNT;

  DELETE FROM public.device_tokens
   WHERE is_active = false
     AND COALESCE(updated_at, created_at) < now() - interval '90 days';
  GET DIAGNOSTICS n_dt_inactive = ROW_COUNT;

  DELETE FROM public.client_errors
   WHERE created_at < now() - interval '90 days';
  GET DIAGNOSTICS n_errors = ROW_COUNT;

  DELETE FROM public.match_status_state
   WHERE status IN ('FT', 'AET', 'PEN')
     AND kickoff_time < now() - interval '180 days';
  GET DIAGNOSTICS n_matches = ROW_COUNT;

  -- 175: a Champions League night is over within the day.
  DELETE FROM public.watch_fixtures
   WHERE kickoff_time < now() - interval '7 days';
  GET DIAGNOSTICS n_watch = ROW_COUNT;

  -- ...and a bell on a fixture that no longer has a row comes off the phone.
  UPDATE public.device_tokens dt
     SET watch_fixture_ids = ARRAY(
           SELECT x FROM unnest(dt.watch_fixture_ids) AS x
            WHERE EXISTS (SELECT 1 FROM public.watch_fixtures w WHERE w.fixture_id = x)
            ORDER BY x)
   WHERE EXISTS (
     SELECT 1 FROM unnest(dt.watch_fixture_ids) AS x
      WHERE NOT EXISTS (SELECT 1 FROM public.watch_fixtures w WHERE w.fixture_id = x));
  GET DIAGNOSTICS n_bells = ROW_COUNT;

  RETURN jsonb_build_object(
    'la_update',          n_la_update,
    'la_push_to_start',   n_la_pts,
    'device_tokens_dead', n_dt_inactive,
    'client_errors',      n_errors,
    'match_status_state', n_matches,
    'watch_fixtures',     n_watch,
    'watch_bells',        n_bells
  );
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.purge_stale_rows() FROM PUBLIC, anon, authenticated;

COMMIT;
