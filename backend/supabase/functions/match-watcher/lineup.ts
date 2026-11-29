// match-watcher/lineup.ts — the pre-kickoff lineup dry run.

import {
  injuryReasons,
  type LineupPlayer,
  type Notable,
  notableLineup,
  type Role,
  rolesFromGrid,
  type SquadRow,
} from "../_shared/lineup-notable.ts";
import { getSupabaseClient } from "../_shared/supabase-client.ts";
import { API_FOOTBALL_BASE, FEED_TIMEOUT_MS } from "./constants.ts";

// ─── Lineups (dry run) ─────────────────────────────────────────────────────
// Between T−75 and T−10 for a fixture one of our clubs plays, until
// API-Football has the lineup: store both sides in
// fixture_lineups (mig 137) and decide, in _shared/lineup-notable.ts, whether
// our side's lineup is worth a line to her. DRY RUN: the line is only logged
// to pipeline_health (stage starting_xi_fire, target lineup:<fixture>), and
// no push or card is sent. The line is also kept in fixture_lineups.note
// (mig 151): with the LINEUP_PUSH_ENABLED secret set to "1" it replaces the
// T−25 kickoff body for that side (LOCK-02-14), never a derby follower's.
// The first two weekends logged none: API-Football publishes lineups
// 20-40 minutes before kickoff, and the window used to close at T−30, while
// the league is only polled from T−35, so it asked five times, too early. It
// now runs to T−10; a lineup that lands after T−25 still makes the record
// and the dry run, just not the kickoff push. The push moved from T−30 to
// T−25 (2026-11-03) because the lineup landed at T−29 in the first three
// matches that logged one.
export const LINEUP_WINDOW_MIN = { from: 10, to: 75 };
export const LINEUP_PUSH_ENABLED = Deno.env.get("LINEUP_PUSH_ENABLED") === "1";

export async function lineupDryRun(
  supabase: ReturnType<typeof getSupabaseClient>,
  fx: { fixture: { id: number }; league?: { id?: number }; teams: { home: { id: number; name: string }; away: { id: number; name: string } } },
  ourClubApiIds: Set<number>,
  teamIdMap: Map<number, string>,
  apiKey: string,
  /// Minutes to kickoff: logged with the lineup (did it land before the T−25
  /// push?), and the last poll of the window says why it is still missing.
  minsToKickoff: number,
): Promise<void> {
  const lastCall = minsToKickoff <= LINEUP_WINDOW_MIN.from + 1;
  const fixtureId = fx.fixture.id;
  const { data: have, error: haveErr } = await supabase.from("fixture_lineups")
    .select("team_api_id").eq("fixture_id", fixtureId).limit(1);
  if (haveErr) { console.warn("lineups: fixture_lineups unreadable:", haveErr.message); return; }
  if ((have ?? []).length > 0) return;

  const resp = await fetch(`${API_FOOTBALL_BASE}/fixtures/lineups?fixture=${fixtureId}`,
    { headers: { "x-apisports-key": apiKey }, signal: AbortSignal.timeout(FEED_TIMEOUT_MS) });
  const json = await resp.json().catch(() => null);
  const sides = (json?.response ?? []) as Array<Record<string, any>>;
  if (sides.length < 2 || sides.some((s) => (s.startXI ?? []).length !== 11)) { // not out yet
    // Nothing reached fixture_lineups on 31 Oct / 1 Nov, with eight fixtures
    // in the window. One row per fixture at the window's end says which of "not
    // published yet", a rate limit or an error it was.
    if (lastCall) {
      const ours = [fx.teams.home.id, fx.teams.away.id].map((id) => teamIdMap.get(id)).find((t) => t) ?? null;
      await supabase.from("pipeline_health").insert({
        team_id: ours,
        stage: "starting_xi_fire",
        status: "skipped",
        target: `lineup:${fixtureId}`,
        http_status: resp.status,
        message: `no lineup by T-${LINEUP_WINDOW_MIN.from + 1}: results=${json?.results ?? "?"} sides=${sides.length} ` +
          `xi=${sides.map((s) => (s.startXI ?? []).length).join("/")} errors=${JSON.stringify(json?.errors ?? null)}`.slice(0, 400),
      }).then(({ error }) => error && console.warn("pipeline_health insert failed:", error.message));
    }
    return;
  }

  const toPlayers = (arr: Array<Record<string, any>> | undefined): LineupPlayer[] =>
    (arr ?? []).map((e) => ({ id: e.player?.id, name: e.player?.name, pos: e.player?.pos, grid: e.player?.grid }))
      .filter((p) => typeof p.id === "number");

  for (const side of sides) {
    const teamApiId = side.team?.id as number;
    const xi = toPlayers(side.startXI);
    const opponent = sides.find((o) => o !== side)?.team?.name ?? "";
    let note: Notable | null = null;
    if (ourClubApiIds.has(teamApiId)) {
      const teamId = teamIdMap.get(teamApiId);
      // Why a man is missing: the injuries feed data-fetcher stores every 2h.
      // No API call here; an unreadable row only costs the reason.
      const [{ data: squad }, { data: prev }, { data: inj }] = await Promise.all([
        supabase.from("players").select("api_player_id, name, known_as, league_starts, captain, position, in_official_squad")
          .eq("team_id", teamId ?? ""),
        supabase.from("fixture_lineups").select("xi, league_id").eq("team_api_id", teamApiId)
          .order("fetched_at", { ascending: false }).limit(5),
        supabase.from("raw_fetch_logs").select("data").eq("source", "api_football_injuries")
          .eq("team_id", teamId ?? "").order("fetched_at", { ascending: false }).limit(1),
      ]);
      const rows = ((squad ?? []) as Array<SquadRow & { in_official_squad?: boolean | null }>)
        .filter((r) => r.in_official_squad !== false);
      // ponytail: the squad's highest league_starts stands in for league games
      // played (the goalkeeper starts them all). Read standings if a keeper
      // rotation ever makes this undercount.
      const leaguePlayed = Math.max(0, ...rows.map((r) => r.league_starts ?? 0));
      const lastRole = new Map<number, Role>();
      for (const p of [...(prev ?? [])].reverse()) {
        for (const [id, role] of rolesFromGrid(p.xi as LineupPlayer[])) lastRole.set(id, role);
      }
      const prevLeague = (prev ?? []).find((p) => p.league_id === 39);
      note = notableLineup({
        xi, squad: rows, leaguePlayed, lastRole, opponent,
        previousXI: prevLeague ? (prevLeague.xi as LineupPlayer[]).map((p) => p.id) : null,
        bench: toPlayers(side.substitutes).map((p) => p.id),
        reasons: injuryReasons(inj?.[0]?.data, fixtureId),
      });
      await supabase.from("pipeline_health").insert({
        team_id: teamId ?? null,
        stage: "starting_xi_fire",
        status: "success",
        target: `lineup:${fixtureId}`,
        message: (`T-${Math.round(minsToKickoff)} ` + (note ? `DRY RUN ${note.kind}: ${note.line}` : "DRY RUN silent")).slice(0, 400),
      }).then(({ error }) => error && console.warn("pipeline_health insert failed:", error.message));
    }
    const { error: upErr } = await supabase.from("fixture_lineups").upsert({
      fixture_id: fixtureId, team_api_id: teamApiId, league_id: fx.league?.id ?? null,
      formation: side.formation ?? null, xi, bench: toPlayers(side.substitutes), note: note?.line ?? null,
    }, { onConflict: "fixture_id,team_api_id" });
    if (upErr) console.warn(`lineups: fixture_lineups upsert failed for ${fixtureId}:`, upErr.message);
  }
}
