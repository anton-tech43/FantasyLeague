// team-page-generator/in-progress.ts — the club's fixture list, with the match being played on it.
//
// API-Football's `/fixtures?team=&next=` drops a match the moment it kicks off.
// A refresh during it moved next_fixture, the matchup and the opponent's
// players on to the following game, so "Get to know Leeds" vanished from
// Matchday while Leeds were on the pitch (Anton, 2026-12-25). The last payload
// that still held the match is one or two fetches back in raw_fetch_logs; its
// item goes back on the front until match-watcher sees the whistle.

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import type { Team } from "../_shared/types.ts";

// deno-lint-ignore no-explicit-any
type Payload = any;

const IN_PLAY = new Set(["1H", "HT", "2H", "ET", "BT", "P", "INT", "SUSP", "LIVE"]);
/// Just kicked off, and match-watcher's row has not caught up yet.
const NS_GRACE_MS = 15 * 60_000;

export function isBeingPlayed(row: { status?: string | null; kickoff_time?: string | null }, now: Date): boolean {
  if (IN_PLAY.has(row.status ?? "")) return true;
  const since = now.getTime() - Date.parse(row.kickoff_time ?? "");
  return row.status === "NS" && since >= 0 && since < NS_GRACE_MS;
}

/// `payloads` newest first. Newest non-empty one wins (an empty answer from the
/// nightly cache refresh is walked past), with `liveId`'s item put back first.
export function withLiveFixture(payloads: Payload[], liveId: number | null): Payload | null {
  const good = payloads.filter((p) => Array.isArray(p?.response) && p.response.length > 0);
  const newest = good[0] ?? null;
  if (!newest || liveId == null) return newest;
  const find = (p: Payload) => p.response.find((i: Payload) => i?.fixture?.id === liveId);
  if (find(newest)) return newest;
  const item = good.slice(1).map(find).find(Boolean);
  return item ? { ...newest, response: [item, ...newest.response] } : newest;
}

export async function latestFixtures(
  supabase: ReturnType<typeof getSupabaseClient>,
  team: Team,
  now = new Date(),
): Promise<{ data: Payload } | null> {
  const [{ data: logs }, { data: states }] = await Promise.all([
    supabase.from("raw_fetch_logs").select("data")
      .eq("team_id", team.id).eq("source", "api_football_fixtures_next")
      .order("fetched_at", { ascending: false }).limit(5),
    supabase.from("match_status_state").select("fixture_id, status, kickoff_time")
      .or(`home_team_id.eq.${team.id},away_team_id.eq.${team.id}`)
      .gte("kickoff_time", new Date(now.getTime() - 4 * 3600_000).toISOString())
      .lte("kickoff_time", now.toISOString()),
  ]);
  const live = (states ?? []).find((s) => isBeingPlayed(s, now));
  const data = withLiveFixture((logs ?? []).map((l) => l.data), (live?.fixture_id as number | undefined) ?? null);
  return data ? { data } : null;
}
