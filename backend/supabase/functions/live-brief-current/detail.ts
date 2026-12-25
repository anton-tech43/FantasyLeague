// live-brief-current/detail.ts — the `detail` block behind the live card: the
// timeline and the numbers for the in-app match page. Pure.
//
// Goals come from goal_events (held to the score, the same list the card's
// scorers are built from, so the two can never disagree); cards, missed
// penalties, ruled-out goals and the shootout from live_detail
// (match-watcher/live-detail.ts).

import { formatMinute, type StoredGoalEvent } from "../_shared/goal-push.ts";
import type { SideStats } from "../_shared/last-match.ts";

interface StoredDetail {
  stats_at?: string | null;
  api?: { home: number; away: number } | null;
  events?: Array<{ side: "home" | "away"; kind: string; player: string | null; minute: number | null; extra: number | null }>;
  stats?: { home?: SideStats; away?: SideStats } | null;
}

export interface MatchDetailInput {
  home_team_id: string;
  away_team_id: string;
  home_goals: number | null;
  away_goals: number | null;
  goal_events: StoredGoalEvent[] | null;
  live_detail?: StoredDetail | null;
}

/// Past this a reading is not "now" any more: possession from 30' under an 85'
/// clock is a wrong number, so the page shows none.
const STATS_MAX_AGE_MS = 10 * 60_000;

const clock = (e: { kind: string; minute: number | null; extra: number | null }) =>
  // The shootout is after everything, whatever minute the feed stamps on it.
  (e.kind.startsWith("shootout") ? 1e6 : 0) + (e.minute ?? 0) * 100 + (e.extra ?? 0);

export function buildDetail(state: MatchDetailInput, nameOf: (id: string) => string, now = new Date()) {
  const goals = (Array.isArray(state.goal_events) ? state.goal_events : [])
    .filter((g) => g.side === "home" || g.side === "away")
    .map((g) => ({
      side: g.side,
      kind: g.isOwnGoal ? "own_goal" : g.isPenalty ? "penalty" : "goal",
      // The feed names an own goal's scorer from the other side: never shown.
      player: g.isOwnGoal ? null : g.player?.trim() || null,
      minute: g.minute,
      extra: g.extra,
    }));
  const stored = state.live_detail;
  const events = [...goals, ...(Array.isArray(stored?.events) ? stored.events : [])]
    .map((e, i) => ({ e, i }))
    .sort((a, b) => clock(a.e) - clock(b.e) || a.i - b.i)
    .map(({ e }) => ({ side: e.side, kind: e.kind, player: e.player, minute: e.kind.startsWith("shootout") ? "" : formatMinute(e.minute, e.extra) }));

  const old = !!stored?.stats_at && now.getTime() - Date.parse(stored.stats_at) > STATS_MAX_AGE_MS;
  const h = old ? null : stored?.stats?.home, a = old ? null : stored?.stats?.away;
  // Both sides or nothing: a bar with one number on it says nothing.
  const pair = (k: keyof SideStats) =>
    typeof h?.[k] === "number" && typeof a?.[k] === "number" ? { home: h[k] as number, away: a[k] as number } : null;
  return {
    home: { id: state.home_team_id, name: nameOf(state.home_team_id), api_id: stored?.api?.home ?? null, goals: state.home_goals ?? 0 },
    away: { id: state.away_team_id, name: nameOf(state.away_team_id), api_id: stored?.api?.away ?? null, goals: state.away_goals ?? 0 },
    events,
    possession: pair("possession"),
    passes: pair("passes"),
    shots_on_target: pair("onTarget"),
  };
}
