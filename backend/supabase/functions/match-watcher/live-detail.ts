// match-watcher/live-detail.ts — cards, missed penalties and the match numbers
// for the in-app match page (match_status_state.live_detail, migration 177).
//
// One `/fixtures?ids=` call covers every followed match in play (it returns
// events and statistics inline), at most every STALE_MS: about 30 calls an
// hour however many matches are on. Goals are left out on purpose: the page
// reads goal_events, the list that is held to the score (VAR, late feeds).
// Runs after the tick, so no push ever waits for it. Never throws.

import type { getSupabaseClient } from "../_shared/supabase-client.ts";
import { parseFixtureStats, type SideStats } from "../_shared/last-match.ts";
import { API_FOOTBALL_BASE, FEED_TIMEOUT_MS, LIVE_STATUSES } from "./constants.ts";

/// Under two minutes, so a one-minute tick refreshes every second time.
const STALE_MS = 100_000;
/// The endpoint's own cap on `ids`.
const MAX_IDS = 20;
/// Longest a match can still be on, extra time and penalties included.
const WINDOW_MS = 4 * 3600_000;

export type DetailKind =
  | "yellow" | "red" | "missed_penalty" | "goal_cancelled" | "shootout_scored" | "shootout_missed";

export interface DetailEvent {
  side: "home" | "away";
  kind: DetailKind;
  player: string | null;
  minute: number | null;
  extra: number | null;
}

export interface LiveDetail {
  at: string;
  /// API-Football team ids, for the crest of a cup opponent the app does not ship.
  api?: { home: number; away: number } | null;
  events: DetailEvent[];
  stats: { home: SideStats; away: SideStats } | null;
}

function kindOf(type: string, detail: string, comments: string): DetailKind | null {
  if (type === "card") return /red|second yellow/i.test(detail) ? "red" : "yellow";
  if (type === "var") return /goal (cancelled|disallowed)/i.test(detail) ? "goal_cancelled" : null;
  if (type !== "goal") return null; // substitutions
  const missed = /missed penalty/i.test(detail);
  if (/penalty shootout/i.test(comments)) return missed ? "shootout_missed" : "shootout_scored";
  return missed ? "missed_penalty" : null; // a goal that counted is goal_events' job
}

/// One `/fixtures?ids=` item → what we store. Loose input, never throws. A
/// poll that comes back without events or statistics keeps the last ones: a
/// blip in the feed must not empty her page.
export function parseLiveDetail(item: unknown, prior: LiveDetail | null, now: Date): LiveDetail {
  // deno-lint-ignore no-explicit-any
  const fx = item as any;
  const homeId = fx?.teams?.home?.id, awayId = fx?.teams?.away?.id;
  const events: DetailEvent[] = [];
  for (const e of Array.isArray(fx?.events) ? fx.events : []) {
    const side = e?.team?.id === homeId ? "home" : e?.team?.id === awayId ? "away" : null;
    const kind = kindOf(String(e?.type ?? "").toLowerCase(), String(e?.detail ?? ""), String(e?.comments ?? ""));
    if (!side || !kind) continue;
    events.push({
      side,
      kind,
      player: typeof e.player?.name === "string" && e.player.name.trim() ? e.player.name.trim() : null,
      minute: typeof e.time?.elapsed === "number" ? e.time.elapsed : null,
      extra: typeof e.time?.extra === "number" ? e.time.extra : null,
    });
  }
  const stats = parseFixtureStats(fx?.statistics);
  const home = stats.get(homeId), away = stats.get(awayId);
  const hasStats = home && away && Object.keys(home).length + Object.keys(away).length > 0;
  return {
    at: now.toISOString(),
    api: typeof homeId === "number" && typeof awayId === "number" ? { home: homeId, away: awayId } : prior?.api ?? null,
    events: events.length > 0 ? events : prior?.events ?? [],
    stats: hasStats ? { home, away } : prior?.stats ?? null,
  };
}

export async function refreshLiveDetails(supabase: ReturnType<typeof getSupabaseClient>, apiKey: string, now = new Date()): Promise<void> {
  try {
    const { data: rows, error } = await supabase
      .from("match_status_state")
      .select("fixture_id, live_detail")
      .in("status", [...LIVE_STATUSES])
      .gte("kickoff_time", new Date(now.getTime() - WINDOW_MS).toISOString());
    if (error) throw new Error(error.message);
    const due = new Map(
      (rows ?? []).map((r) => [r.fixture_id as number, r.live_detail as LiveDetail | null] as const)
        .filter(([, d]) => !d || now.getTime() - Date.parse(d.at) >= STALE_MS)
        .slice(0, MAX_IDS),
    );
    if (due.size === 0) return;
    const resp = await fetch(`${API_FOOTBALL_BASE}/fixtures?ids=${[...due.keys()].join("-")}`, {
      headers: { "x-apisports-key": apiKey },
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    });
    const json = await resp.json().catch(() => null);
    if (!Array.isArray(json?.response) || (json.errors && Object.keys(json.errors).length > 0)) {
      throw new Error(`/fixtures?ids unusable (status=${resp.status}, errors=${JSON.stringify(json?.errors ?? {})})`);
    }
    for (const item of json.response) {
      const id = item?.fixture?.id;
      if (!due.has(id)) continue;
      const { error: upErr } = await supabase.from("match_status_state")
        .update({ live_detail: parseLiveDetail(item, due.get(id) ?? null, now) })
        .eq("fixture_id", id);
      if (upErr) console.warn(`live detail: write failed fixture=${id}:`, upErr.message);
    }
  } catch (e) {
    console.warn("live detail failed (non-fatal):", e instanceof Error ? e.message : String(e));
  }
}
