// match-watcher/feed.ts — API-Football payload types and reads (goal events, scorers, statistics).

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import {
  pickLatestGoalForTeam,
  attachScorerPhotos,
  type GoalEvent,
  type StoredGoalEvent,
  toStoredGoalEvents,
  reconcileGoalEvents,
} from "../_shared/goal-push.ts";
import { type ScorerRole } from "../_shared/match-calls.ts";
import { parseFixtureStats, type SideStats } from "../_shared/last-match.ts";
import { API_FOOTBALL_BASE, FEED_TIMEOUT_MS } from "./constants.ts";

export interface ApiFixture {
  fixture: {
    id: number;
    status: { short: string; elapsed: number | null };
    date: string;
  };
  league: { id: number; name: string; season: number; round?: string };
  teams: { home: { id: number; name: string }; away: { id: number; name: string } };
  // Aggregate goals INCLUDING extra time; a penalty shootout never moves this
  // (its result lives only in score.penalty), so detectGoal stays quiet
  // through a shootout by construction.
  goals: { home: number | null; away: number | null };
  score?: {
    // Sent on every poll from 1H onward and kept for finished fixtures. It was
    // narrowed away until 2026-09-23, so the half-time score arrived once a
    // minute all match and was discarded every time; "Called it" needs it for
    // the `comeback` trigger (migration 118).
    halftime?: { home: number | null; away: number | null } | null;
    extratime?: { home: number | null; away: number | null } | null;
    penalty?: { home: number | null; away: number | null } | null;
  };
}

// API-Football GET /fixtures/events?fixture={id} → { response: ApiEvent[] }.
// Each timeline event (goals, cards, subs, VAR). We narrow to Goal events.
// All fields are typed loosely + parsed defensively (parseGoalEvents) because
// the live feed occasionally ships partial rows mid-match.
interface ApiEvent {
  time?: { elapsed?: number | null; extra?: number | null } | null;
  team?: { id?: number | null; name?: string | null } | null;
  player?: { id?: number | null; name?: string | null } | null;
  type?: string | null; // "Goal" | "Card" | "subst" | "Var" | ...
  detail?: string | null; // "Normal Goal" | "Penalty" | "Own Goal" | "Missed Penalty" | ...
  comments?: string | null; // "Penalty Shootout" tags shootout kicks
}

/// Parse a raw /fixtures/events `response` array into our GoalEvent shape,
/// keeping ONLY goals that actually changed the score. Excluded:
///   - non-Goal types (cards, subs, VAR overturns)
///   - detail === "Missed Penalty" (type is "Goal" but no goal was scored)
/// Own goals are kept with isOwnGoal=true: API-Football credits the event's
/// `team` to the BENEFITING side (the side whose score rose), so the teamApiId
/// already matches detectGoal's side — but the named player belongs to the
/// OTHER team, so formatScorerLine drops the name for own goals. Tolerant of a
/// null / non-array payload (returns []). Never throws.
export function parseGoalEvents(raw: unknown): GoalEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: GoalEvent[] = [];
  for (const item of raw as ApiEvent[]) {
    if (!item || typeof item !== "object") continue;
    if (item.type !== "Goal") continue;
    const detail = typeof item.detail === "string" ? item.detail : "";
    if (detail === "Missed Penalty") continue; // type "Goal" but no goal scored
    // Shootout kicks arrive as type "Goal" too but never move fx.goals; keep
    // them out of goal_events (a lagged tick observing a late ET goal during
    // the shootout would otherwise sweep them in as phantom scorers).
    if (typeof item.comments === "string" && item.comments.toLowerCase().includes("penalty shootout")) continue;
    const teamApiId = item.team?.id;
    if (typeof teamApiId !== "number") continue; // can't attribute → useless
    const rawMinute = item.time?.elapsed;
    const rawExtra = item.time?.extra;
    out.push({
      teamApiId,
      playerName: typeof item.player?.name === "string" ? item.player.name : null,
      playerApiId: typeof item.player?.id === "number" ? item.player.id : null,
      minute: typeof rawMinute === "number" ? rawMinute : null,
      extra: typeof rawExtra === "number" ? rawExtra : null,
      isOwnGoal: detail === "Own Goal",
      isPenalty: detail === "Penalty",
    });
  }
  return out;
}

/// Fetch the goal events for one fixture from API-Football. ONLY call this when
/// a goal was actually detected this tick (quota matters — one extra request
/// per goal, never per poll). Reuses the same base URL + x-apisports-key header
/// as the fixtures poll. Returns [] on any error (network, non-array payload,
/// API `errors` object) so the caller falls back cleanly to scorer-less copy.
export async function fetchGoalEvents(fixtureId: number, apiKey: string): Promise<GoalEvent[]> {
  return (await fetchGoalEventsOrNull(fixtureId, apiKey)) ?? [];
}

/// Same, but null when the feed could not be read, so a re-fetch can tell
/// "no goals" (every goal ruled out) from "no answer".
async function fetchGoalEventsOrNull(fixtureId: number, apiKey: string): Promise<GoalEvent[] | null> {
  try {
    const resp = await fetch(
      `${API_FOOTBALL_BASE}/fixtures/events?fixture=${fixtureId}`,
      { headers: { "x-apisports-key": apiKey }, signal: AbortSignal.timeout(FEED_TIMEOUT_MS) },
    );
    const json = await resp.json().catch(() => null);
    if (
      !json ||
      !Array.isArray(json.response) ||
      (json.errors && Object.keys(json.errors).length > 0)
    ) {
      console.warn(
        `match-watcher: /fixtures/events fixture=${fixtureId} unusable ` +
        `(status=${resp.status}, errors=${JSON.stringify(json?.errors ?? {})})`,
      );
      return null;
    }
    return parseGoalEvents(json.response);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`match-watcher: /fixtures/events fixture=${fixtureId} fetch failed:`, msg);
    return null;
  }
}

/// The goal that just landed for a side. Null while the feed holds fewer goals
/// for it than the score: its latest one is then the PREVIOUS goal, and the push
/// would name that scorer (bug hunt 2026-12-25: 126 of 126 later goals). The
/// caller's retry and GOAL_WAIT take over.
export function newestGoal(events: readonly GoalEvent[], teamApiId: number, goals: number | null): GoalEvent | null {
  if (events.filter((e) => e.teamApiId === teamApiId).length < (goals ?? 0)) return null;
  return pickLatestGoalForTeam(events, teamApiId);
}

/// The four values `players.position` holds. Anything else the feed invents is
/// read as "unknown", which never satisfies a Called-it role trigger.
const SCORER_ROLES = new Set<string>(["Goalkeeper", "Defender", "Midfielder", "Attacker"]);
export function toScorerRole(position: unknown): ScorerRole | null {
  return typeof position === "string" && SCORER_ROLES.has(position) ? position as ScorerRole : null;
}

/// The half-time score, home first: this tick's payload (it still carries
/// score.halftime at full time), then the stored column (mig 118). Null when
/// neither has it: unknown, never a 0-0. At full time classifyFinish then
/// reads the half from the goal list when that list adds up.
export function resolveHt(
  feed: { home: number | null; away: number | null } | null | undefined,
  prior: { ht_home?: unknown; ht_away?: unknown } | null | undefined,
): { home: number; away: number } | null {
  if (typeof feed?.home === "number" && typeof feed?.away === "number") return { home: feed.home, away: feed.away };
  if (typeof prior?.ht_home === "number" && typeof prior?.ht_away === "number") return { home: prior.ht_home, away: prior.ht_away };
  return null;
}

/// One players lookup by provider id, stamping photo URLs onto stored events.
/// Shared by the goal-detection tick and the re-fetch-to-backfill path.
///
/// It also returns each scorer's position, because "Called it" needs the
/// scorer's role and this is the query that already has the row. Extending the
/// select was the whole cost; a second lookup on the every-minute tick was not
/// worth a push line (CALLED_IT_CONTRACT.md, contract 3).
export async function enrichPhotos(
  supabase: ReturnType<typeof getSupabaseClient>,
  stored: StoredGoalEvent[],
): Promise<{
  events: StoredGoalEvent[];
  roleByApiId: Map<number, ScorerRole | null>;
  /// The feed's event under the league's own display name.
  named: (e: GoalEvent) => GoalEvent;
}> {
  const ids = [
    ...new Set(
      stored.map((e) => e.playerApiId).filter((id): id is number => typeof id === "number"),
    ),
  ];
  if (ids.length === 0) {
    return { events: attachScorerPhotos(stored, new Map()), roleByApiId: new Map(), named: (e) => e };
  }
  const { data } = await supabase
    .from("players").select("api_player_id, photo_url, position, known_as").in("api_player_id", ids);
  const rows = data ?? [];
  // "Estêvão", not "Estêvão Willian Almeida de Oliveira Gonçalves": the feed
  // sends legal names, players.known_as is the Premier League's own (mig 136).
  const known = new Map(rows.map((r) => [r.api_player_id as number, ((r.known_as as string | null) ?? "").trim()]));
  const nameOf = (id: number | null | undefined, fallback: string | null) => (id != null && known.get(id)) || fallback;
  return {
    named: (e) => ({ ...e, playerName: nameOf(e.playerApiId, e.playerName) }),
    events: attachScorerPhotos(
      stored.map((e) => ({ ...e, player: nameOf(e.playerApiId, e.player) })),
      new Map(rows.map((r) => [r.api_player_id as number, (r.photo_url as string | null) ?? null])),
    ),
    roleByApiId: new Map(rows.map((r) => [r.api_player_id as number, toScorerRole(r.position)])),
  };
}

/// The stored goal list, re-read from the feed and held to the score
/// (reconcileGoalEvents): anonymous scorers back-filled, a goal the feed has
/// not published yet waited for, a goal ruled out dropped. A feed that cannot
/// be read, or comes back empty while the score has goals, falls back to the
/// prior list (trimmed to the score) rather than losing data.
export async function resolveScorers(
  supabase: ReturnType<typeof getSupabaseClient>,
  fixtureId: number,
  apiKey: string,
  priorEvents: StoredGoalEvent[] | null | undefined,
  homeApiId: number,
  awayApiId: number,
  homeGoals: number,
  awayGoals: number,
): Promise<StoredGoalEvent[] | null> {
  const priorFit = Array.isArray(priorEvents) ? reconcileGoalEvents(priorEvents, homeGoals, awayGoals) : null;
  const raw = await fetchGoalEventsOrNull(fixtureId, apiKey);
  if (raw === null) return priorFit;
  const fresh = reconcileGoalEvents(toStoredGoalEvents(raw, homeApiId, awayApiId), homeGoals, awayGoals);
  if (fresh.length === 0 && homeGoals + awayGoals > 0) return priorFit;
  return (await enrichPhotos(supabase, fresh)).events;
}

/// One /fixtures/statistics call at full time, for the Matchday tab's three
/// numbers. Empty map on any failure: the card is still written, with the
/// numbers the score and the goal minutes can give.
export async function fetchFixtureStats(fixtureId: number, apiKey: string, timeoutMs?: number): Promise<Map<number, SideStats>> {
  try {
    const resp = await fetch(
      `${API_FOOTBALL_BASE}/fixtures/statistics?fixture=${fixtureId}`,
      { headers: { "x-apisports-key": apiKey }, signal: AbortSignal.timeout(timeoutMs ?? FEED_TIMEOUT_MS) },
    );
    const json = await resp.json().catch(() => null);
    if (!json || (json.errors && Object.keys(json.errors).length > 0)) {
      console.warn(`match-watcher: /fixtures/statistics fixture=${fixtureId} unusable (status=${resp.status})`);
      return new Map();
    }
    return parseFixtureStats(json.response);
  } catch (e) {
    console.warn(`match-watcher: /fixtures/statistics fixture=${fixtureId} failed:`, e instanceof Error ? e.message : String(e));
    return new Map();
  }
}
