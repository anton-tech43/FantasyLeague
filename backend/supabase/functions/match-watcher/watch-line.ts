// match-watcher/watch-line.ts — the Champions League night stat line (docs/CL_NIGHT_DESIGN.md §3).
//
// One line per watch fixture, no model: before kickoff the two league-phase
// places ("3rd v 21st"), then _shared/match-take.ts at 30', HT, 70' and FT,
// neutral (the home side's take, else the away side's). A silent moment clears
// the line. Called by watch-night.ts after the bells have gone.

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import { parseRound } from "../_shared/league-helpers.ts";
import { seededRng, type StoredGoalEvent } from "../_shared/goal-push.ts";
import { ordinal, type SideStats, sideGoals } from "../_shared/last-match.ts";
import { decideTake, silenceReason, takeMarker, type TakeMoment } from "../_shared/match-take.ts";
import { type ApiFixture, fetchFixtureStats } from "./feed.ts";

type Supabase = ReturnType<typeof getSupabaseClient>;

const WATCH_LEAGUE = 2;
/// /fixtures/statistics calls per tick, across every watch fixture.
export const MAX_STAT_FETCHES = 4;
const STATS_TIMEOUT_MS = 5000;

/// What the line needs from one step of watch-night.ts.
export interface LineStep {
  fx: ApiFixture;
  status: string;
  moment: TakeMoment | null;
  prior: { line_moment?: string | null; stat_snapshots?: Record<string, unknown> | null; goal_events?: unknown } | null;
}

/// Which take moments buy a statistics call this tick: full time first, then
/// half time, 70', 30', at most MAX_STAT_FETCHES. A 30' or 70' left over is
/// caught next tick (its window is six minutes); a break left over is skipped.
export function pickStatFetches<T extends { moment: TakeMoment | null }>(steps: readonly T[]): T[] {
  const rank: Record<TakeMoment, number> = { ft: 0, ht: 1, "70": 2, "30": 3 };
  return steps.filter((s) => s.moment).sort((x, y) => rank[x.moment!] - rank[y.moment!]).slice(0, MAX_STAT_FETCHES);
}

/// Before kickoff, a league-phase match gets the two places in the table.
/// Nothing in a knockout round, before anyone has played, or for a side the
/// cached table does not hold.
export function standingsLine(standings: unknown, round: string | null | undefined, homeApiId: number, awayApiId: number): string | null {
  if (!/league/i.test(round ?? "") || parseRound(round ?? undefined, WATCH_LEAGUE).stage !== 0) return null;
  const rows = (standings as { response?: Array<{ league?: { standings?: unknown[][] } }> })
    ?.response?.[0]?.league?.standings?.[0];
  if (!Array.isArray(rows)) return null;
  const find = (id: number) =>
    rows.find((r) => (r as { team?: { id?: number } })?.team?.id === id) as
      | { rank?: number; all?: { played?: number } }
      | undefined;
  const hr = find(homeApiId), ar = find(awayApiId);
  if (!hr?.rank || !ar?.rank || !hr.all?.played || !ar.all?.played) return null;
  return `${ordinal(hr.rank)} v ${ordinal(ar.rank)}`;
}

/// The neutral take: the home side's line if it has one, else the away side's.
/// The templates name the side ("{team} have ..."), never "we" or "you".
export function neutralLine(
  moment: TakeMoment,
  fixtureId: number,
  home: { apiId: number; name: string; goals: number },
  away: { apiId: number; name: string; goals: number },
  stats: Map<number, SideStats>,
  ht: { home: number; away: number } | null,
  events: StoredGoalEvent[] | null,
  htSnap: { home?: SideStats | null; away?: SideStats | null } | undefined,
): string | null {
  for (const [me, them, side] of [[home, away, "home"], [away, home, "away"]] as const) {
    const myHt = side === "home" ? htSnap?.home : htSnap?.away;
    const theirHt = side === "home" ? htSnap?.away : htSnap?.home;
    const take = decideTake(
      moment,
      { name: me.name, stats: stats.get(me.apiId) ?? {} },
      { name: them.name, stats: stats.get(them.apiId) ?? {} },
      {
        mine: me.goals,
        theirs: them.goals,
        ht: ht ? (side === "home" ? { mine: ht.home, theirs: ht.away } : { mine: ht.away, theirs: ht.home }) : null,
        goals: moment === "ft" ? sideGoals(events, side) : null,
      },
      myHt && theirHt ? { mine: myHt, theirs: theirHt } : null,
      seededRng(fixtureId * 8 + (side === "home" ? 0 : 4) + ["30", "ht", "70", "ft"].indexOf(moment)),
    );
    if (take) return take.line;
  }
  return null;
}

/// Before kickoff, once per fixture: the places, or nothing (line_moment
/// "pre" either way, so a knockout or a missing side is not asked again).
export async function writePreLines(supabase: Supabase, steps: readonly LineStep[]): Promise<void> {
  const pre = steps.filter((s) => (s.status === "NS" || s.status === "TBD") && !s.prior?.line_moment && /league/i.test(s.fx.league?.round ?? ""));
  if (pre.length === 0) return;
  const { data: table } = await supabase.from("raw_fetch_logs").select("data")
    .eq("team_id", "champions_league").eq("source", "api_football_standings")
    .order("fetched_at", { ascending: false }).limit(1).maybeSingle();
  for (const s of pre) {
    const line = standingsLine(table?.data, s.fx.league?.round, s.fx.teams.home.id, s.fx.teams.away.id);
    await supabase.from("watch_fixtures").update({ line, line_moment: "pre" }).eq("fixture_id", s.fx.fixture.id);
  }
}

/// One take moment: claim, one statistics call, the neutral line (or silence).
/// True when the line was written (a take or a silent moment's clear).
export async function writeWatchTake(supabase: Supabase, s: LineStep, apiKey: string): Promise<boolean> {
  const { fx, moment } = s;
  const id = fx.fixture.id;
  // Claimed before the call: two overlapping ticks cannot both buy the stats.
  const { data: claimed, error } = await supabase.rpc("claim_watch_marker", { p_fixture_id: id, p_marker: takeMarker(moment!) });
  if (error || claimed === false) return false;
  const stats = await fetchFixtureStats(id, apiKey, STATS_TIMEOUT_MS);
  const ht = fx.score?.halftime;
  const home = { apiId: fx.teams.home.id, name: fx.teams.home.name, goals: fx.goals.home ?? 0 };
  const away = { apiId: fx.teams.away.id, name: fx.teams.away.name, goals: fx.goals.away ?? 0 };
  const snaps = s.prior?.stat_snapshots ?? {};
  const line = neutralLine(
    moment!, id, home, away, stats,
    ht?.home != null && ht?.away != null ? { home: ht.home, away: ht.away } : null,
    Array.isArray(s.prior?.goal_events) ? s.prior!.goal_events as StoredGoalEvent[] : null,
    snaps.ht as { home?: SideStats | null; away?: SideStats | null } | undefined,
  );
  const snap = { home: stats.get(home.apiId) ?? null, away: stats.get(away.apiId) ?? null, elapsed: fx.fixture.status.elapsed, at: new Date().toISOString() };
  // A silent moment clears the line: a 30' "pushing" is not true at 70'.
  const { error: upErr } = await supabase.from("watch_fixtures").update({ line, line_moment: moment, stat_snapshots: { ...snaps, [moment!]: snap } }).eq("fixture_id", id);
  const { error: logErr } = await supabase.from("pipeline_health").insert({
    stage: "live_take",
    status: line ? "success" : "skipped",
    target: `watch_take:${id}:${moment}`,
    message: line ?? `silent | ${silenceReason(stats.get(home.apiId) ?? {}, stats.get(away.apiId) ?? {})}`,
  });
  if (logErr) console.warn("watch: pipeline_health insert failed:", logErr.message);
  return !upErr;
}
