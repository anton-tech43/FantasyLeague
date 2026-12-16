// routine-ingest/recap.ts — the weekly recap's two actions (docs/RECAP_DESIGN.md).
//
//   recap_facts    {week_of?}           the week's facts, computed here from
//                                       match_status_state, teams and the latest
//                                       standings snapshot, plus has_prose
//   upsert_recap   {week_of?, prose}    one weekly_recaps row. The facts are
//                                       computed again here and stored; the
//                                       routine sends prose only, so a stored
//                                       score never comes from the model.
//
// The prose was checked line by line against these same facts by the
// routine's post_recap.sh; here it is held to its shape: known keys, fixtures
// that are in the week, lines of bounded length. Reached from ingest.ts's
// default branch, after its auth check, inside its try/catch.

import {
  buildRecapFacts, type MatchRow, mondayOf, type RecapFacts, recapWindow, type Standings, type TeamRow,
} from "../_shared/recap-facts.ts";
import { json, refuse, relay, type Rest } from "./ingest.ts";

export const RECAP_HOURLY = 12;
export const LINE_MAX = 220;
const DAY = 24 * 3600_000;
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/// `week_of` as given (a Monday within eight days of now), or this week's.
export function weekOfFrom(v: unknown, now: Date): string {
  if (v === undefined || v === null) return mondayOf(now);
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) refuse("week_of must be YYYY-MM-DD");
  const s = v as string;
  if (mondayOf(new Date(`${s}T12:00:00Z`)) !== s) refuse("week_of must be a Monday");
  if (Math.abs(now.getTime() - Date.parse(`${s}T12:00:00Z`)) > 8 * DAY) refuse("week_of must be within 8 days of today");
  return s;
}

export async function loadFacts(db: Rest, weekOf: string): Promise<RecapFacts> {
  const w = recapWindow(weekOf);
  const [teams, matches, snaps, next] = await Promise.all([
    db.rows("teams?league_id=eq.39&is_active=eq.true&select=id,display_name,short_name,api_football_id"),
    db.rows(`match_status_state?league_id=eq.39&kickoff_time=gt.${iso(w.from)}&kickoff_time=lt.${iso(w.to)}` +
      "&select=fixture_id,home_team_id,away_team_id,status,home_goals,away_goals,ht_home,ht_away,kickoff_time," +
      "fired_finished_at,goal_events,stat_snapshots&order=kickoff_time.asc&limit=60"),
    db.rows("raw_fetch_logs?source=eq.api_football_standings&data->response->0->league->>id=eq.39" +
      "&select=fetched_at,table:data->response->0->league->standings->0&order=fetched_at.desc&limit=1"),
    db.rows(`match_status_state?league_id=eq.39&kickoff_time=gte.${iso(w.to)}&select=kickoff_time&order=kickoff_time.asc&limit=1`),
  ]);
  // A snapshot taken after next week's first game could count a result that
  // is not in this week, and the table before would be wrong: no table then.
  const snap = snaps[0] as unknown as Standings | undefined;
  const nextKick = next[0] ? Date.parse(next[0].kickoff_time as string) : Infinity;
  const usable = snap && Array.isArray(snap.table) && Date.parse(snap.fetched_at) < nextKick ? snap : null;
  return buildRecapFacts(weekOf, matches as unknown as MatchRow[], teams as unknown as TeamRow[], usable);
}

type Line = { fixture_id: number; line: string };
export interface Prose { three_lines?: string[]; surprises?: Line[]; matches?: Line[] }

/// The prose held to its shape and to this week's fixtures. Throws a Refusal.
export function validateProse(p: unknown, facts: RecapFacts): Prose {
  if (!p || typeof p !== "object" || Array.isArray(p)) refuse("prose must be an object or null");
  const o = p as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!["three_lines", "surprises", "matches"].includes(k)) refuse(`prose.${k} is not a field`);
  const text = (v: unknown, where: string) => {
    if (typeof v !== "string" || !v.trim() || [...v].length > LINE_MAX || /[\n\r]/.test(v)) {
      refuse(`${where}: one line of 1-${LINE_MAX} characters`);
    }
    return (v as string).trim();
  };
  const lines = (v: unknown, where: string, allowed: Set<number>, max: number): Line[] => {
    if (!Array.isArray(v) || v.length > max) refuse(`prose.${where} must be an array of at most ${max}`);
    const seen = new Set<number>();
    return (v as unknown[]).map((x, i) => {
      const r = (x ?? {}) as Record<string, unknown>;
      const id = Number(r.fixture_id);
      if (!allowed.has(id)) refuse(`prose.${where}[${i}]: fixture ${r.fixture_id} is not in this week's list`);
      if (seen.has(id)) refuse(`prose.${where}[${i}]: fixture ${id} twice`);
      seen.add(id);
      return { fixture_id: id, line: text(r.line, `prose.${where}[${i}].line`) };
    });
  };
  const out: Prose = {};
  if (o.three_lines != null) {
    if (!Array.isArray(o.three_lines) || o.three_lines.length !== 3) refuse("prose.three_lines must be exactly three lines");
    out.three_lines = (o.three_lines as unknown[]).map((l, i) => text(l, `prose.three_lines[${i}]`));
  }
  if (o.surprises != null) out.surprises = lines(o.surprises, "surprises", new Set(facts.surprises.map((s) => s.fixture_id)), 4);
  if (o.matches != null) out.matches = lines(o.matches, "matches", new Set(facts.matches.map((m) => m.fixture_id)), 60);
  return out;
}

/// Null when the action is not a recap action (ingest.ts answers "unknown").
export async function recapAction(action: unknown, data: unknown, db: Rest, now: Date): Promise<Response | null> {
  if (action !== "recap_facts" && action !== "upsert_recap") return null;
  const d = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
  const weekOf = weekOfFrom(d.week_of, now);
  const facts = await loadFacts(db, weekOf);
  if (action === "recap_facts") {
    const ex = await db.rows(`weekly_recaps?week_of=eq.${weekOf}&select=prose`);
    const prose = ex[0]?.prose;
    return json(200, { facts, has_prose: prose != null && typeof prose === "object" && Object.keys(prose).length > 0 });
  }
  if (!facts.matches.length) refuse(`no Premier League match in the week of ${weekOf}`);
  const prose = d.prose == null ? null : validateProse(d.prose, facts);
  if ((await db.count(`weekly_recaps?select=week_of&generated_at=gte.${iso(new Date(now.getTime() - 3600_000))}`)) >= RECAP_HOURLY) {
    refuse(`rate limit: ${RECAP_HOURLY} recap writes an hour from the routines`, 429);
  }
  // Without prose the row keeps whatever prose it has (merge updates only the columns sent).
  const row: Record<string, unknown> = { week_of: weekOf, league_id: 39, facts, generated_at: iso(now) };
  if (prose) row.prose = prose;
  return relay(await db.call("POST", "weekly_recaps?on_conflict=week_of", row, "resolution=merge-duplicates,return=minimal"));
}
