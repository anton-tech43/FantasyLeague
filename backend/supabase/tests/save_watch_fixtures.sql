-- save_watch_fixtures.sql — the runnable check for the bell RPC
-- (docs/CL_NIGHT_DESIGN.md §4, migration 175).
--
--   ./scripts/sql.sh -f backend/supabase/tests/save_watch_fixtures.sql
--
-- One transaction, ROLLED BACK. Calls the RPC as anon, the way a phone does,
-- and raises on the first wrong answer. Nothing is written. Run it against a
-- database the migration has been applied to; not run against production by
-- the agent that wrote it.
BEGIN;

-- Fixtures: seven live or upcoming watch rows, one finished; one known device.
INSERT INTO public.watch_fixtures (fixture_id, kickoff_time, status, home_api_id, away_api_id, home_name, away_name)
SELECT 990000000 + i, now() + interval '1 hour', 'NS', 1, 2, 'Home', 'Away' FROM generate_series(1, 7) i;
INSERT INTO public.watch_fixtures (fixture_id, kickoff_time, status, home_api_id, away_api_id, home_name, away_name)
VALUES (990000099, now() - interval '2 hours', 'FT', 1, 2, 'Home', 'Away');
INSERT INTO public.device_tokens (apns_token, team_ids, country_ids, tier, apns_environment, is_active)
VALUES (repeat('ab', 32), '{}', '{}', 1, 'production', true);

-- A refusal helper: the call must raise with this message.
CREATE FUNCTION pg_temp.refused(p_token text, p_ids integer[], p_msg text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM public.save_watch_fixtures(p_token, p_ids);
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM = p_msg, format('expected "%s", got "%s"', p_msg, SQLERRM);
    RETURN;
  END;
  RAISE EXCEPTION 'expected "%" for %, call succeeded', p_msg, p_ids;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.refused(text, integer[], text) TO anon;

SET LOCAL ROLE anon;
-- The happy path: six bells, duplicates folded, stored sorted.
SELECT public.save_watch_fixtures(repeat('ab', 32), ARRAY[990000003, 990000001, 990000002, 990000004, 990000005, 990000001]);
-- Caps and shapes.
SELECT pg_temp.refused(repeat('ab', 32), ARRAY[990000001, 990000002, 990000003, 990000004, 990000005, 990000006, 990000007], 'at most 6 fixture_ids');
SELECT pg_temp.refused(repeat('ab', 32), ARRAY[990000001, NULL], 'fixture_ids may not contain null');
SELECT pg_temp.refused(repeat('ab', 32), ARRAY[[990000001], [990000002]], 'at most 6 fixture_ids');
-- Wrong or unknown token.
SELECT pg_temp.refused('not-a-token', ARRAY[990000001], 'invalid apns_token');
SELECT pg_temp.refused(NULL, ARRAY[990000001], 'invalid apns_token');
SELECT pg_temp.refused(repeat('cd', 32), ARRAY[990000001], 'unknown device');
-- anon reads the public columns and nothing service-only.
SELECT fixture_id, status, line FROM public.watch_fixtures WHERE fixture_id = 990000001;
RESET ROLE;

DO $$
DECLARE v integer[];
BEGIN
  SELECT watch_fixture_ids INTO v FROM public.device_tokens WHERE apns_token = repeat('ab', 32);
  ASSERT v = ARRAY[990000001, 990000002, 990000003, 990000004, 990000005],
    format('expected the five distinct ids sorted, got %s', v);
  ASSERT NOT has_function_privilege('anon', 'public.merge_watch_markers(integer,text[],text[])', 'EXECUTE'), 'anon can merge markers';
  ASSERT NOT has_column_privilege('anon', 'public.watch_fixtures', 'markers', 'SELECT'), 'anon can read markers';
  ASSERT NOT has_table_privilege('anon', 'public.watch_fixtures', 'INSERT'), 'anon can insert watch rows';
  ASSERT NOT has_function_privilege('authenticated', 'public.save_watch_fixtures(text,integer[])', 'EXECUTE'),
    'authenticated can call save_watch_fixtures';
  ASSERT NOT has_function_privilege('anon', 'public.claim_watch_marker(integer,text)', 'EXECUTE'), 'anon can claim markers';
  ASSERT NOT has_function_privilege('anon', 'public.release_watch_fixture(integer)', 'EXECUTE'), 'anon can release bells';
END $$;

-- An unknown id and a finished one are dropped, the new bell is kept (a stale
-- list on the phone must not lose the bell she just set).
SET LOCAL ROLE anon;
SELECT public.save_watch_fixtures(repeat('ab', 32), ARRAY[990000099, 123, 990000006]);
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT watch_fixture_ids FROM public.device_tokens WHERE apns_token = repeat('ab', 32)) = ARRAY[990000006],
    'unknown or finished ids were not dropped, or the new bell was lost';
END $$;

-- An empty set clears the bells.
SET LOCAL ROLE anon;
SELECT public.save_watch_fixtures(repeat('ab', 32), ARRAY[]::integer[]);
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT watch_fixture_ids FROM public.device_tokens WHERE apns_token = repeat('ab', 32)) = '{}'::integer[],
    'an empty set did not clear the bells';
END $$;

-- The shared 169 counter: from 100 calls an identical set is skipped, from 300
-- a change is refused.
UPDATE public.device_tokens SET rpc_calls = 150, rpc_window_start = now() WHERE apns_token = repeat('ab', 32);
SET LOCAL ROLE anon;
SELECT public.save_watch_fixtures(repeat('ab', 32), ARRAY[]::integer[]);
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT rpc_calls FROM public.device_tokens WHERE apns_token = repeat('ab', 32)) = 150,
    'an identical call past 100 was counted';
END $$;
UPDATE public.device_tokens SET rpc_calls = 300 WHERE apns_token = repeat('ab', 32);
SET LOCAL ROLE anon;
SELECT pg_temp.refused(repeat('ab', 32), ARRAY[990000001], 'too many calls for this device, try again later');
RESET ROLE;

-- release_watch_fixture takes a finished match off every phone.
UPDATE public.device_tokens SET watch_fixture_ids = ARRAY[990000001, 990000002] WHERE apns_token = repeat('ab', 32);
DO $$ BEGIN
  ASSERT public.release_watch_fixture(990000001) = 1, 'release touched the wrong number of devices';
  ASSERT (SELECT watch_fixture_ids FROM public.device_tokens WHERE apns_token = repeat('ab', 32)) = ARRAY[990000002],
    'release did not remove the fixture';
END $$;

-- merge_watch_markers adds and removes without touching anything else.
UPDATE public.watch_fixtures SET markers = '["POLLED","WATCH_GOAL:1-0"]' WHERE fixture_id = 990000002;
SELECT public.merge_watch_markers(990000002, ARRAY['VAR_WAIT:1-0:home:X'], ARRAY['WATCH_GOAL:1-0']);
DO $$ BEGIN
  ASSERT (SELECT markers FROM public.watch_fixtures WHERE fixture_id = 990000002) @> '["POLLED","VAR_WAIT:1-0:home:X"]'
     AND NOT (SELECT markers FROM public.watch_fixtures WHERE fixture_id = 990000002) @> '["WATCH_GOAL:1-0"]',
    'merge_watch_markers did not add and remove';
END $$;

-- purge_stale_rows takes a purged fixture's id off every phone.
UPDATE public.watch_fixtures SET kickoff_time = now() - interval '8 days' WHERE fixture_id = 990000002;
UPDATE public.device_tokens SET watch_fixture_ids = ARRAY[990000002, 990000003] WHERE apns_token = repeat('ab', 32);
SELECT public.purge_stale_rows();
DO $$ BEGIN
  ASSERT (SELECT watch_fixture_ids FROM public.device_tokens WHERE apns_token = repeat('ab', 32)) = ARRAY[990000003],
    'the purge left a bell on a deleted fixture';
END $$;

SELECT 'save_watch_fixtures: all checks passed' AS result;
ROLLBACK;
