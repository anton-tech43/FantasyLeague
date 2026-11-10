// team-page-generator/parsers.ts
// Split out of index.ts (pure move, no logic changes).

import { competitionProse, COVERED_CUP_LEAGUES, NOT_HAPPENING, roundLabel } from "../_shared/league-helpers.ts";
import {
  isCoveredFixture,
  FINISHED_STATUSES,
  FIXTURE_PAST_GRACE_MS,
  filterFixturesByLeague,
  sideResult,
} from "../_shared/fixture-rollover.ts";

// ============================================================
// HELPERS — Parse API-Football responses
// ============================================================

export interface ParsedFixture {
  fixtureId?: number;
  date: string;
  opponentApiId: number;
  opponentName: string;
  venue: "home" | "away";
  /** Set when sourced from the live match_status_state (kicked off already). */
  phase?: "live" | "just_finished";
}

/// Parse api_football_fixtures_next into chronological FUTURE fixtures for
/// this team (past fixtures dropped, with a 3h grace for in-progress games).
/// When `leagueId` is given, keep only that competition's fixtures — during
/// the WC a country's fixtures_next payload also carries post-tournament
/// Nations League / qualifier ties (different league id), which must not
/// surface as WC "upcoming".
export function parseUpcomingFixtures(
  data: unknown,
  teamApiFootballId: number,
  now: Date,
  leagueId?: number,
): ParsedFixture[] {
  try {
    let response = (data as Record<string, unknown>).response as unknown[];
    if (!Array.isArray(response)) return [];
    if (leagueId != null) response = filterFixturesByLeague(response, leagueId);
    const floor = now.getTime() - FIXTURE_PAST_GRACE_MS;
    const out: ParsedFixture[] = [];
    for (const item of response) {
      const rec = item as Record<string, unknown>;
      const fixtureInfo = rec.fixture as Record<string, unknown> | undefined;
      const teams = rec.teams as Record<string, Record<string, unknown>> | undefined;
      const home = teams?.home;
      const away = teams?.away;
      if (!home || !away || !fixtureInfo) continue;
      const dateStr = fixtureInfo.date as string;
      const t = Date.parse(dateStr ?? "");
      if (!Number.isNaN(t) && t < floor) continue; // drop clearly-past fixtures
      const isHome = (home.id as number | undefined) === teamApiFootballId;
      out.push({
        fixtureId: fixtureInfo.id as number | undefined,
        date: dateStr,
        opponentApiId: (isHome ? away.id : home.id) as number,
        opponentName: (isHome ? away.name : home.name) as string,
        venue: isHome ? "home" : "away",
      });
    }
    out.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    return out;
  } catch {
    return [];
  }
}

interface ParsedResult {
  leagueId?: number;
  date: string;
  opponentName: string;
  venue: "home" | "away";
  teamScore: number;
  oppScore: number;
  result: "W" | "D" | "L";
  /// [ours, theirs] when a shootout decided it, else null.
  penalties: [number, number] | null;
}

/// One row of "last games". `result` is the shootout's when there was one,
/// so a level PEN tie is W or L, never D; `pen_team`/`pen_opp` carry its score.
export function resultRow(r: ParsedResult): Record<string, unknown> {
  return {
    date: r.date,
    opponent: r.opponentName,
    venue: r.venue,
    team_score: r.teamScore,
    opp_score: r.oppScore,
    result: r.result,
    ...(r.penalties ? { pen_team: r.penalties[0], pen_opp: r.penalties[1] } : {}),
  };
}

/// Parse api_football_fixtures_last into this team's recent FINISHED results
/// (with scores), newest first. Mirrors parseUpcomingFixtures but for played
/// games. leagueId filters to the WC competition (drops post-tournament ties).
export function parseRecentResults(
  data: unknown,
  teamApiFootballId: number,
  leagueId?: number,
): ParsedResult[] {
  try {
    let response = (data as Record<string, unknown>).response as unknown[];
    if (!Array.isArray(response)) return [];
    // A club's results are its league and covered cups: a friendly is not
    // form. Bournemouth's "last three" read Liverpool, Real Sociedad,
    // Brentford, and the opponent quiz told her how they had been playing
    // from a pre-season-style friendly (pre-launch audit, 2026-10-02).
    response = leagueId != null ? filterFixturesByLeague(response, leagueId) : response.filter(isCoveredFixture);
    const out: ParsedResult[] = [];
    for (const item of response) {
      const rec = item as Record<string, unknown>;
      const fixtureInfo = rec.fixture as Record<string, unknown> | undefined;
      const teams = rec.teams as Record<string, Record<string, unknown>> | undefined;
      const goals = rec.goals as Record<string, unknown> | undefined;
      const status = (fixtureInfo?.status as Record<string, unknown> | undefined)?.short as string | undefined;
      const home = teams?.home;
      const away = teams?.away;
      if (!fixtureInfo || !home || !away || !goals || !status) continue;
      if (!FINISHED_STATUSES.has(status)) continue;
      const hg = goals.home as number | null;
      const ag = goals.away as number | null;
      if (hg == null || ag == null) continue;
      const isHome = (home.id as number | undefined) === teamApiFootballId;
      const decided = sideResult(rec, isHome)!;
      out.push({
        ...decided,
        leagueId: (rec.league as Record<string, unknown> | undefined)?.id as number | undefined,
        date: fixtureInfo.date as string,
        opponentName: (isHome ? away.name : home.name) as string,
        venue: isHome ? "home" : "away",
        teamScore: isHome ? hg : ag,
        oppScore: isHome ? ag : hg,
      });
    }
    out.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    return out;
  } catch {
    return [];
  }
}

/// WC recent form: find the team's row across ALL group arrays (the PL
/// helper only checks standings[0]) and return its last-5 form string.
export function extractWcRecentForm(data: unknown, teamApiFootballId: number): string | null {
  try {
    const response = (data as Record<string, unknown>).response as unknown[];
    const league = (response?.[0] as Record<string, unknown>)?.league as Record<string, unknown>;
    const groups = league?.standings as unknown[][] | undefined;
    for (const grp of groups ?? []) {
      if (!Array.isArray(grp)) continue;
      const row = grp.find((r) => {
        const t = (r as Record<string, unknown>).team as Record<string, unknown> | undefined;
        return (t?.id as number) === teamApiFootballId;
      }) as Record<string, unknown> | undefined;
      const form = row?.form as string | undefined;
      if (form) return form.slice(-5);
    }
    return null;
  } catch {
    return null;
  }
}

/// Find this team's row in the full-league standings array. API-Football's
/// /standings?league=39 returns ALL 20 teams' rows ordered by rank — the
/// previous helper took `standingsArr[0]` which was always the league
/// leader. Every team page got "1st in the Premier League" stamped on it.
/// Filter by api_football_id to pick the correct row.
export function findTeamStandingsEntry(
  standings: Record<string, unknown>,
  teamApiFootballId: number,
): Record<string, unknown> | null {
  try {
    const response = standings.response as unknown[];
    if (!Array.isArray(response) || response.length === 0) return null;
    const league = (response[0] as Record<string, unknown>).league as Record<string, unknown>;
    const standingsArr = (league?.standings as unknown[][])?.[0];
    if (!Array.isArray(standingsArr)) return null;
    const entry = standingsArr.find((row) => {
      const r = row as Record<string, unknown>;
      const t = r.team as Record<string, unknown> | undefined;
      return (t?.id as number) === teamApiFootballId;
    });
    return (entry as Record<string, unknown>) ?? null;
  } catch {
    return null;
  }
}

export function extractLeaguePosition(
  standings: Record<string, unknown>,
  teamApiFootballId: number,
): number | null {
  const entry = findTeamStandingsEntry(standings, teamApiFootballId);
  return (entry?.rank as number) ?? null;
}

export function extractRecentForm(
  standings: Record<string, unknown>,
  teamApiFootballId: number,
): string | null {
  const entry = findTeamStandingsEntry(standings, teamApiFootballId);
  const form = entry?.form as string | undefined;
  return form ? form.slice(-5) : null; // Last 5 results
}

/// API-Football league id for the FIFA World Cup. Used to filter a country's
/// fixtures_next payload down to WC games only (it also carries that nation's
/// post-tournament Nations League / qualifier fixtures).
export const WC_LEAGUE_ID = 1;


export function extractNextFixture(
  data: unknown,
  teamApiFootballId: number,
  skipPastBefore?: Date,
  finishedIds: Set<number> = new Set(),
): {
  opponent: string;
  date: string;
  venue: string;
  fixture_id?: number;
  opponent_api_id?: number;
  league_id?: number;
  round?: string;
  competition?: string;
} | null {
  try {
    const response = (data as Record<string, unknown>).response as unknown[];
    if (!Array.isArray(response) || response.length === 0) return null;
    // Past-fixture guard: API-Football's ?next=10 is chronological, but the
    // raw log can age up to 2h between fetches, so response[0] may already
    // be in the past. Forward-walk to the first non-past fixture. If every
    // fixture is past, return null so the caller keeps the existing card
    // rather than stamping a stale "next up" (newest-good-wins).
    let fixture: Record<string, unknown> | undefined;
    if (skipPastBefore) {
      const floor = skipPastBefore.getTime() - FIXTURE_PAST_GRACE_MS;
      // Also skip anything fixtures_last already records as finished: within
      // the 3h grace a played game is otherwise "coming up" here while the
      // Calendar tab (buildUpcomingFixtures, same set) has dropped it.
      fixture = response.find((item) => {
        const fi = (item as Record<string, unknown>).fixture as Record<string, unknown> | undefined;
        const id = fi?.id as number | undefined;
        if (id != null && finishedIds.has(id)) return false;
        if (!isCoveredFixture(item)) return false;
        // Postponed / called off: not "next up", whatever date it keeps.
        if (NOT_HAPPENING.has(((fi?.status as Record<string, unknown> | undefined)?.short as string) ?? "")) return false;
        const t = Date.parse((fi?.date as string) ?? "");
        return Number.isNaN(t) || t >= floor;
      }) as Record<string, unknown> | undefined;
      if (!fixture) return null;
    } else {
      fixture = response.find(isCoveredFixture) as Record<string, unknown> | undefined;
      if (!fixture) return null;
    }
    const fixtureInfo = fixture.fixture as Record<string, unknown>;
    const teams = fixture.teams as Record<string, Record<string, unknown>>;
    const home = teams?.home;
    const away = teams?.away;

    if (!home || !away || !fixtureInfo) return null;

    // Determine venue + opponent. Pre-V2.0 this checked `home.id !== undefined`
    // which is always true (the !home guard above already rejected missing
    // home objects), so EVERY fixture was labelled "home" and the away team
    // name was always returned as opponent — wrong for actual-away fixtures.
    // Fixed in V2.0 by comparing against the team's api_football_id.
    const homeId = home.id as number | undefined;
    const isHome = homeId === teamApiFootballId;
    const opponent = isHome ? (away.name as string) : (home.name as string);
    const venue = isHome ? "home" : "away";

    // The competition was available here all along and thrown away, so the
    // Coming-up card said "Hull City, home" on a League Cup night with nothing
    // to say which competition it was. buildUpcomingFixtures a few hundred
    // lines up has read `item.league` since the Champions League work.
    const league = fixture.league as Record<string, unknown> | undefined;
    const leagueId = league?.id as number | undefined;
    const round = league?.round as string | undefined;
    return {
      opponent,
      date: fixtureInfo.date as string,
      venue,
      // The fixture id is what lets the Monday routine's colour sentence be
      // dropped the moment it is about a game that has been played.
      fixture_id: fixtureInfo.id as number | undefined,
      opponent_api_id: (isHome ? away.id : home.id) as number | undefined,
      league_id: leagueId,
      round,
      // Prose form, so the card can print it: "League Cup (Carabao Cup), last 32".
      // Only for a cup: every Premier League card would otherwise carry a
      // "Premier League" chip, which is the one thing the reader assumes.
      competition: leagueId !== undefined && COVERED_CUP_LEAGUES.includes(leagueId)
        ? [competitionProse(leagueId), roundLabel(round)].filter(Boolean).join(", ")
        : undefined,
    };
  } catch {
    return null;
  }
}

/// "2026-27" from today's date (July onwards = new season). Was hardcoded
/// "2025-26" until Sept 2026.
export function plSeasonLabel(now = new Date()): string {
  const y = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return `${y}-${String(y + 1).slice(2)}`;
}

export function getOrdinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
