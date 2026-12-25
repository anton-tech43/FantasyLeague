-- 177: the in-app match page (Anton, 2026-12-25).
--
-- match_status_state.live_detail: what a followed match looks like right now,
--   written about every two minutes by match-watcher/live-detail.ts:
--   { "at": iso, "api": {home, away}, "events": [{side, kind, player, minute, extra}],
--     "stats": { "home": SideStats, "away": SideStats } }.
--   Goals are not in it: they stay in goal_events, which is held to the score.
-- Service-only like the rest of the row (RLS, no anon grant); the app reads it
-- through live-brief-current. No function is added, so nothing to revoke.
-- Apply BEFORE deploying match-watcher and live-brief-current.

ALTER TABLE public.match_status_state ADD COLUMN IF NOT EXISTS live_detail jsonb;
