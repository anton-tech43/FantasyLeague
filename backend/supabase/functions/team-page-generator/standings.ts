// team-page-generator/standings.ts
// Split out of index.ts (pure move, no logic changes).

import type { Team } from "../_shared/types.ts";
import { standingsFreshness } from "../_shared/standings-freshness.ts";
import type { RawFetchLog } from "./types.ts";

// ============================================================
// HELPERS — Standings card (mechanical merge, no LLM)
// ============================================================

/// Build the standings card by mechanically extracting from the
/// api_football_standings raw log. No Claude judgment — purely
/// deterministic table data. For PL: 20 rows of the league table. For
/// WC countries: the 4 rows of the group containing this team.
///
/// Returns null when standings data is unavailable or can't be parsed —
/// caller should fall back to the existing card to avoid wiping good
/// data with a transient empty payload.
export function buildStandingsCard(
  rawLogs: RawFetchLog[],
  team: Team,
  now: string,
  /// Set for a competition that is not the club's own league — the European
  /// league-phase table, whose rows come from the tournament entity's log.
  labelOverride?: string,
): Record<string, unknown> | null {
  // API-Football's /standings occasionally returns empty arrays for a few
  // minutes during their nightly cache refresh. rawLogs is ordered
  // newest-first; walk forward to find the first standings log with a
  // populated response. Pattern mirrors the api_football_coachs fix
  // documented in Lesson 67 — "newest GOOD row wins."
  let league: Record<string, unknown> | undefined;
  for (const log of rawLogs) {
    if (log.source !== "api_football_standings") continue;
    const response = (log.data as { response?: Array<Record<string, unknown>> }).response;
    if (!Array.isArray(response) || response.length === 0) continue;
    league = (response[0] as Record<string, unknown>).league as Record<string, unknown>;
    if (league) break;
  }
  if (!league) return null;
  // For PL the structure is `league.standings[0]` (one league-wide array).
  // For WC the structure is `league.standings[0..11]` (one array per group).
  const allGroups = league?.standings as unknown[][] | undefined;
  if (!Array.isArray(allGroups) || allGroups.length === 0) return null;

  type StandingsRow = Record<string, unknown>;
  let entries: StandingsRow[] = [];
  let competitionLabel = "Premier League";

  if (team.entity_type === "country") {
    // Find the group containing this team's api_football_id.
    for (const group of allGroups) {
      if (!Array.isArray(group)) continue;
      const hasTeam = (group as StandingsRow[]).some((row) => {
        const t = row.team as Record<string, unknown> | undefined;
        return (t?.id as number) === team.api_football_id;
      });
      if (hasTeam) {
        entries = group as StandingsRow[];
        // API-Football puts the group label on each row, e.g. "Group A".
        competitionLabel = ((group[0] as StandingsRow | undefined)?.group as string) ?? "Group";
        break;
      }
    }
  } else {
    entries = (allGroups[0] ?? []) as StandingsRow[];
    competitionLabel = labelOverride ?? "Premier League";
  }

  if (entries.length === 0) return null;

  const mapped = entries.map((row) => {
    const t = row.team as Record<string, unknown> | undefined;
    const all = row.all as Record<string, unknown> | undefined;
    const goals = all?.goals as Record<string, unknown> | undefined;
    return {
      rank: row.rank as number,
      team_name: t?.name as string,
      team_id_api_football: t?.id as number,
      played: (all?.played as number) ?? 0,
      won: (all?.win as number) ?? 0,
      drawn: (all?.draw as number) ?? 0,
      lost: (all?.lose as number) ?? 0,
      gf: (goals?.for as number) ?? 0,
      ga: (goals?.against as number) ?? 0,
      gd: (row.goalsDiff as number) ?? 0,
      points: (row.points as number) ?? 0,
    };
  });

  return {
    // updated_at is when this card was built; api_updated_at (a date) and
    // clubs_on_fewer_games say how current the table itself is.
    updated_at: now,
    ...standingsFreshness(entries),
    competition_label: competitionLabel,
    entries: mapped,
  };
}

/// `teams.id` of the tournament entity that holds a competition's own table.
export const TOURNAMENT_SLUG: Record<number, string> = {
  2: "champions_league",
  3: "europa_league",
  848: "conference_league",
};

/// Which European competition this club is in, from its own fixture feed.
/// Nil when it has no European fixture ahead — which is also how a knocked-out
/// club stops showing a table it is no longer in.
export function detectEuropeanCompetition(fixturesNext: unknown): number | null {
  const response = (fixturesNext as { response?: unknown[] } | undefined)?.response;
  if (!Array.isArray(response)) return null;
  for (const item of response) {
    const league = (item as Record<string, unknown>).league as Record<string, unknown> | undefined;
    const id = league?.id as number | undefined;
    if (id !== undefined && id in TOURNAMENT_SLUG) return id;
  }
  return null;
}

/// Days a club keeps its European table after its last game in that
/// competition. The league phase ends in late January and the last 16 starts in
/// March, so anything under two months takes the table away from a club that is
/// still in the competition.
const EUROPE_TABLE_GRACE_DAYS = 60;

/// Which European competition this club has PLAYED in recently. The fixture
/// feed only reaches about five weeks, so between the league phase and the
/// knockouts `detectEuropeanCompetition` goes blank while the club is still in
/// it. Having played in it inside the grace window says the same thing.
export function recentEuropeanCompetition(
  fixturesLastPayloads: unknown[],
  now: Date,
): number | null {
  const floor = now.getTime() - EUROPE_TABLE_GRACE_DAYS * 86_400_000;
  let best: { id: number; at: number } | null = null;
  for (const data of fixturesLastPayloads) {
    const response = (data as { response?: unknown[] } | undefined)?.response;
    if (!Array.isArray(response)) continue;
    for (const item of response) {
      const rec = item as Record<string, unknown>;
      const id = (rec.league as Record<string, unknown> | undefined)?.id as number | undefined;
      if (id === undefined || !(id in TOURNAMENT_SLUG)) continue;
      const t = Date.parse(
        ((rec.fixture as Record<string, unknown> | undefined)?.date as string) ?? "",
      );
      if (Number.isNaN(t) || t < floor) continue;
      if (!best || t > best.at) best = { id, at: t };
    }
  }
  return best?.id ?? null;
}
