-- 174: weekly_recaps, one league-wide row per week behind the recap page that
-- the Monday brief opens (docs/PLAN_2026-12-16.md C, docs/RECAP_DESIGN.md).
--
-- `facts` is computed by routine-ingest (recap.ts → _shared/recap-facts.ts) from
-- match_status_state, teams and the standings snapshot, on every write: the
-- routine sends prose only. `prose` is the gd-sunday-brief routine's three lines
-- and one line per surprise and per match, already checked line by line against
-- the facts by post_recap.sh; null until a run lands it.
--
-- The app reads it with the publishable (anon) key; nothing else may. Writes
-- come only from routine-ingest's service key. No function is created.

BEGIN;

CREATE TABLE IF NOT EXISTS public.weekly_recaps (
  week_of      date        PRIMARY KEY,               -- the Monday the brief lands, London
  league_id    integer     NOT NULL DEFAULT 39,
  facts        jsonb       NOT NULL,
  prose        jsonb,
  generated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT weekly_recaps_monday CHECK (extract(isodow FROM week_of) = 1),
  CONSTRAINT weekly_recaps_facts_object CHECK (jsonb_typeof(facts) = 'object'),
  CONSTRAINT weekly_recaps_prose_object CHECK (prose IS NULL OR jsonb_typeof(prose) = 'object')
);

ALTER TABLE public.weekly_recaps ENABLE ROW LEVEL SECURITY;
-- ALL, not SELECT: PG17's MAINTAIN is invisible in role_table_grants (115/116).
REVOKE ALL ON TABLE public.weekly_recaps FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.weekly_recaps TO anon;
GRANT ALL ON TABLE public.weekly_recaps TO service_role;

DROP POLICY IF EXISTS weekly_recaps_read ON public.weekly_recaps;
CREATE POLICY weekly_recaps_read ON public.weekly_recaps FOR SELECT TO anon USING (true);

COMMIT;

-- Check after applying (the results, not the statements):
--   SELECT has_table_privilege('anon', 'public.weekly_recaps', 'SELECT');           -- t
--   SELECT has_table_privilege('anon', 'public.weekly_recaps', 'INSERT');           -- f
--   SELECT has_table_privilege('anon', 'public.weekly_recaps', 'UPDATE');           -- f
--   SELECT has_table_privilege('anon', 'public.weekly_recaps', 'DELETE');           -- f
--   SELECT has_table_privilege('anon', 'public.weekly_recaps', 'MAINTAIN');         -- f
--   SELECT has_table_privilege('authenticated', 'public.weekly_recaps', 'SELECT');  -- f
--   SELECT has_table_privilege('service_role', 'public.weekly_recaps', 'INSERT');   -- t
--   SELECT relrowsecurity FROM pg_class WHERE oid = 'public.weekly_recaps'::regclass;  -- t
