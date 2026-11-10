// match-watcher/live-take.ts — the live take at 30', HT, 70' and FT.

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import { seededRng, type StoredGoalEvent } from "../_shared/goal-push.ts";
import { takesRow, type TakeNotes } from "../_shared/la-notes.ts";
import { type SideStats, sideGoals } from "../_shared/last-match.ts";
import { decideTake, silenceReason, type Take, takeMarker, type TakeMoment } from "../_shared/match-take.ts";
import { fetchFixtureStats } from "./feed.ts";

// ─── Live takes ────────────────────────────────────────────────────────────
// docs/LIVE_TAKES_PLAN.md. At 30', half-time, 70' and full time, one
// /fixtures/statistics call (the full-time one is writeLastMatch's), stored in
// match_status_state.stat_snapshots, and the take each followed side gets,
// decided in _shared/match-take.ts and logged: pipeline_health stage
// live_take, target take:<fixture>:<team>:<moment>.
// Phase 1 ("live"): at 30', HT and 70' the take becomes that side's note
// under the score on the Live Activity (match_status_state.la_takes, sent by
// the next tick's Live Activity update, silently, to that side's followers
// only; _shared/la-notes.ts). A silent moment clears the side's note. Full
// time is never sent: the end carries no take. "dry_run" only logs.
// Runs after the tick's pushes are sent, so the half-time push never waits.
export const LIVE_TAKES_MODE: "off" | "dry_run" | "live" = "live";
/// The moments whose take goes on the Live Activity.
const LA_TAKE_MOMENTS = new Set<TakeMoment>(["30", "ht", "70"]);
const TAKE_STATS_TIMEOUT_MS = 5000;
const TAKE_MOMENTS: TakeMoment[] = ["30", "ht", "70", "ft"];

interface TakeSideInput {
  slug: string;
  apiId: number;
  name: string;
  goals: number;
  followed: boolean;
}

export async function liveTake(
  supabase: ReturnType<typeof getSupabaseClient>,
  a: {
    fixtureId: number;
    moment: TakeMoment;
    elapsed: number | null;
    home: TakeSideInput;
    away: TakeSideInput;
    ht: { home: number; away: number } | null;
    events: StoredGoalEvent[] | null | undefined;
    snapshots: Record<string, unknown> | null;
    /// The full-time call writeLastMatch already made, reused.
    ftStats?: Map<number, SideStats>;
  },
  apiKey: string,
): Promise<void> {
  // Claimed before the call: two overlapping ticks cannot both buy the stats.
  const { data: claimed, error: claimErr } = await supabase.rpc("claim_fixture_marker", {
    p_fixture_id: a.fixtureId, p_marker: takeMarker(a.moment),
  });
  if (claimErr || claimed === false) return;
  const stats = a.ftStats ?? await fetchFixtureStats(a.fixtureId, apiKey, TAKE_STATS_TIMEOUT_MS);
  const snap = {
    home: stats.get(a.home.apiId) ?? null,
    away: stats.get(a.away.apiId) ?? null,
    elapsed: a.elapsed,
    score: `${a.home.goals}-${a.away.goals}`,
    at: new Date().toISOString(),
  };
  const htSnap = a.snapshots?.ht as { home?: SideStats | null; away?: SideStats | null } | undefined;
  const decided: Array<{ me: TakeSideInput; take: Take | null; reason: string }> = [];
  const notes: TakeNotes = {};
  for (const [me, them, side] of [[a.home, a.away, "home"], [a.away, a.home, "away"]] as const) {
    if (!me.followed) continue;
    const mine = stats.get(me.apiId) ?? {};
    const theirs = stats.get(them.apiId) ?? {};
    const myHt = side === "home" ? htSnap?.home : htSnap?.away;
    const theirHt = side === "home" ? htSnap?.away : htSnap?.home;
    const take = decideTake(
      a.moment,
      { name: me.name, stats: mine },
      { name: them.name, stats: theirs },
      {
        mine: me.goals,
        theirs: them.goals,
        ht: a.ht ? (side === "home" ? { mine: a.ht.home, theirs: a.ht.away } : { mine: a.ht.away, theirs: a.ht.home }) : null,
        goals: a.moment === "ft" ? sideGoals(a.events, side) : null,
      },
      myHt && theirHt ? { mine: myHt, theirs: theirHt } : null,
      // Seeded by fixture, side and moment: a re-run picks the same line, and
      // two moments of one match do not draw the same variant index.
      seededRng(a.fixtureId * 8 + (side === "home" ? 0 : 4) + TAKE_MOMENTS.indexOf(a.moment)),
    );
    if (take) notes[side] = take.line;
    decided.push({ me, take, reason: take ? "" : silenceReason(mine, theirs) });
  }
  // One write: the snapshot, and in live mode the notes for this moment
  // (each followed side's take, or none; a silent moment clears an older one).
  const sendNotes = LIVE_TAKES_MODE === "live" && LA_TAKE_MOMENTS.has(a.moment);
  const { error: snapErr } = await supabase.from("match_status_state")
    .update({
      stat_snapshots: { ...(a.snapshots ?? {}), [a.moment]: snap },
      ...(sendNotes ? { la_takes: takesRow(notes, `${a.home.goals}-${a.away.goals}`, a.moment) } : {}),
    })
    .eq("fixture_id", a.fixtureId);
  if (snapErr) console.warn(`live take: snapshot write failed fixture=${a.fixtureId}:`, snapErr.message);
  for (const { me, take, reason } of decided) {
    // success = on its way to the Live Activity; skipped = silent, full time
    // or dry run; failure = decided but the write failed.
    const status = !take ? "skipped" : !sendNotes ? "skipped" : snapErr ? "failure" : "success";
    const { error } = await supabase.from("pipeline_health").insert({
      team_id: me.slug,
      stage: "live_take",
      status,
      target: `take:${a.fixtureId}:${me.slug}:${a.moment}`,
      message: take ? `${take.kind} | ${take.line} | ${take.backup}` : `silent | ${reason}`,
    });
    if (error) console.warn("live take: pipeline_health insert failed:", error.message);
  }
}
