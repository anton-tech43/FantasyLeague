// match-watcher/match-notes.ts — no empty line on the Live Activity: where a
// side has no live take, the match line (_shared/match-line.ts) stands in.

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import type { StoredGoalEvent } from "../_shared/goal-push.ts";
import type { TakeNotes } from "../_shared/la-notes.ts";
import { sideGoals } from "../_shared/last-match.ts";
import { isSingleLegTie, parseRound } from "../_shared/league-helpers.ts";
import { matchLine } from "../_shared/match-line.ts";
import type { PreSayContext } from "../_shared/pre-say-lines.ts";
import type { LiveDetail } from "./live-detail.ts";

export interface NotesInput {
  fixtureId: number;
  leagueId: number;
  round: string | undefined;
  status: string;
  elapsed: number | null;
  home: { id: string; name: string; goals: number };
  away: { id: string; name: string; goals: number };
  events: StoredGoalEvent[] | null | undefined;
  detail: LiveDetail | null | undefined;
}

/// The feed lists a goal a minute or more after the score moves. Until then the
/// goal is in the list without a name, so the update that brings the score has
/// a line about the goal. Only when exactly one goal is missing.
export function withNewGoal(events: StoredGoalEvent[] | null | undefined, home: number, away: number, elapsed: number | null): StoredGoalEvent[] {
  const list = Array.isArray(events) ? events : [];
  const h = home - list.filter((e) => e.side === "home").length, a = away - list.filter((e) => e.side === "away").length;
  if (elapsed === null || h < 0 || a < 0 || h + a !== 1) return list;
  return [...list, { side: h ? "home" : "away", player: null, minute: elapsed, extra: 99, isOwnGoal: false, isPenalty: false }];
}

/// Pure: the takes, with the match line wherever there is none. Neutral (she
/// follows both, or neither) hears it from the home side; every line names
/// the club it is about.
export function fillNotes(takes: TakeNotes, a: NotesInput, facts: ReadonlyMap<string, PreSayContext>): TakeNotes {
  const draws = parseRound(a.round, a.leagueId).stage === 0;
  const twoLegs = !draws && !isSingleLegTie(a.leagueId, a.round);
  const events = withNewGoal(a.events, a.home.goals, a.away.goals, a.elapsed);
  const line = (side: "home" | "away") => {
    const me = a[side], them = a[side === "home" ? "away" : "home"], seed = `${a.fixtureId}:${me.id}`;
    const f = facts.get(me.id);
    return matchLine({
      seed, status: a.status, elapsed: a.elapsed, team: me.name, opp: them.name, mine: me.goals, theirs: them.goals,
      goals: sideGoals(events, side),
      reds: (a.detail?.events ?? []).filter((e) => e.kind === "red").map((e) => ({ ours: e.side === side, minute: e.minute })),
      twoLegs, draws,
      // The page may already be about another game: facts for this one only.
      facts: f?.seed === seed ? f : null,
    });
  };
  const home = line("home");
  return { home: takes.home ?? home, away: takes.away ?? line("away"), neutral: home };
}

/// The two club pages' facts, then fillNotes. A page that cannot be read costs
/// the facts, never the line; anything worse costs the line, never the score.
export async function matchNotes(
  supabase: ReturnType<typeof getSupabaseClient>,
  takes: TakeNotes,
  a: NotesInput,
): Promise<TakeNotes> {
  try {
    const { data, error } = await supabase.from("team_pages")
      .select("team_id, facts:content->cards->next_fixture->say_facts").in("team_id", [a.home.id, a.away.id]);
    if (error) console.warn(`match line: facts read failed fixture=${a.fixtureId}:`, error.message);
    const rows = (data ?? []) as unknown as Array<{ team_id: string; facts: PreSayContext | null }>;
    return fillNotes(takes, a, new Map(rows.flatMap((r) => r.facts ? [[r.team_id, r.facts] as const] : [])));
  } catch (e) {
    console.warn(`match line failed fixture=${a.fixtureId} (non-fatal):`, e instanceof Error ? e.message : String(e));
    return takes;
  }
}
