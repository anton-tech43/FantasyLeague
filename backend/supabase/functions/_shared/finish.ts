// How a finished match went, in one reading that every surface says it from:
// the full-time push (goal-push.ts ftSituation), the After card
// (last-match.ts renderVerdict, pickThreeNumbers), the say line (say-lines.ts)
// and "Called it" (match-calls.ts). Split out of last-match.ts on 2026-11-10;
// last-match.ts re-exports it, so callers import from either.

import { ordinal, type LastMatchState, type SideGoal, type VerdictInput } from "./last-match.ts";

/// The goal list, only when it accounts for every goal. A list that is short
/// (a scorer never published) or long (a goal ruled out) would put the winner
/// at the wrong minute; ftSituation applies the same rule to the FT push.
export function trustedGoals(v: Pick<VerdictInput, "goals" | "teamScore" | "oppScore">): SideGoal[] {
  return v.goals.length === v.teamScore + v.oppScore ? v.goals : [];
}

export interface Swing {
  by: number;
  /// The goal that first made it that big.
  at: SideGoal;
}

/// The furthest behind this side ever was and the furthest ahead, each with
/// the goal that first made it so, from the running score. Trusted goals only:
/// a short list puts the swing at the wrong score. The 0-2 that became 3-2
/// against Roma (2026-11-03) was invisible to a verdict that only looked at
/// the half-time score and the winner's minute.
export function swings(goals: readonly SideGoal[]): { down: Swing | null; up: Swing | null } {
  let down: Swing | null = null, up: Swing | null = null;
  for (const g of goals) {
    const d = g.mine - g.theirs;
    if (d < 0 && (!down || -d > down.by)) down = { by: -d, at: g };
    if (d > 0 && (!up || d > up.by)) up = { by: d, at: g };
  }
  return { down, up };
}

/// One reading of how a finished match went, shared by every surface that says
/// it: the full-time push (ftSituation), the After card (renderVerdict,
/// pickThreeNumbers), the say line and "Called it". Until 2026-11-10 each had
/// its own rules, and the 3-2 from 0-2 down against Roma was a late winner in
/// the push and a comeback on the card.
///
/// `situation` is the one story to lead with, from one precedence order:
/// wins: comeback from two or more down > deciding goal 85'+ > comeback from
/// one down > margin of three or more > clean sheet > margin of two > narrow;
/// draws: blown lead of two or more > back from two or more down > late
/// leveller > goalless > score draw; defeats: blown lead of two or more >
/// deciding goal 85'+ > margin of three or more > two > narrow. Each surface
/// keeps its own wording, and may add a fact the situation does not lead with,
/// but never one that contradicts it.
export type FinishSituation =
  | "win_comeback_big" | "win_late" | "win_comeback" | "win_big" | "win_clean_sheet" | "win_two" | "win_narrow"
  | "draw_blown_lead_big" | "draw_comeback_big" | "draw_late_for" | "draw_late_against" | "draw_nil" | "draw_goals"
  | "loss_blown_lead_big" | "loss_late" | "loss_big" | "loss_two" | "loss_narrow";

export interface Finish {
  /// The shootout decides it when the score is level.
  state: LastMatchState;
  /// Goals for minus goals against; never the shootout.
  margin: number;
  cleanSheet: boolean;
  /// The goal list accounts for every goal. When it does not, the swings come
  /// from the half-time score and nothing is said about a minute.
  trusted: boolean;
  /// Trusted goals, or none.
  goals: SideGoal[];
  down: Swing | null;
  up: Swing | null;
  deciding: SideGoal | null;
  /// Furthest behind and furthest ahead: from the goal list, or from the
  /// half-time score when the list is not trusted. 0 when never.
  maxDeficit: number;
  maxLead: number;
  /// Null when neither the half-time score nor a trusted list says.
  behindAtHt: boolean | null;
  /// Won from behind; drew or lost from ahead. Never after extra time.
  comeback: boolean;
  blownLead: boolean;
  /// The deciding goal (in a draw, the leveller) when it came 85'+. `minute`
  /// is "86'" or "90+3'"; `when` is "in the 86th minute" or "in stoppage time".
  lateDecider: { goal: SideGoal; minute: string; when: string } | null;
  /// Extra time was played or a shootout settled it: the minutes mean
  /// something else, so no comeback and no late claims.
  afterEtOrPens: boolean;
  situation: FinishSituation;
}

export function classifyFinish(
  v: Pick<VerdictInput, "teamScore" | "oppScore" | "goals" | "ht" | "unusualFinish"> & {
    pens?: { mine: number; theirs: number } | null;
  },
): Finish {
  const { teamScore: gf, oppScore: ga } = v;
  const p = gf === ga && v.pens && v.pens.mine !== v.pens.theirs ? v.pens : null;
  const [a, b] = p ? [p.mine, p.theirs] : [gf, ga];
  const state: LastMatchState = a > b ? "win" : a < b ? "loss" : "draw";
  const trusted = v.goals.length === gf + ga;
  const goals = trustedGoals(v);
  const { down, up } = swings(goals);
  const deciding = decidingGoal(goals, gf, ga);
  // The half-time score only when the list is not to be trusted.
  const htGap = !trusted && v.ht ? v.ht.mine - v.ht.theirs : 0;
  const maxDeficit = trusted ? (down?.by ?? 0) : Math.max(0, -htGap);
  const maxLead = trusted ? (up?.by ?? 0) : Math.max(0, htGap);
  const lastFirstHalf = goals.filter((g) => g.minute < 46).at(-1);
  const behindAtHt = v.ht ? v.ht.mine < v.ht.theirs
    : trusted ? !!lastFirstHalf && lastFirstHalf.mine < lastFirstHalf.theirs
    : null;
  const extra = v.unusualFinish;
  const comeback = !extra && state === "win" && maxDeficit > 0;
  const blownLead = !extra && state !== "win" && maxLead > 0;
  const lateGoal = extra ? null : gf === ga ? (goals.at(-1) ?? null) : deciding;
  const lateDecider = lateGoal && lateGoal.minute >= 85
    ? {
      goal: lateGoal,
      minute: lateGoal.shownMinute,
      when: lateGoal.shownMinute.includes("+") ? "in stoppage time" : `in the ${ordinal(Math.floor(lateGoal.minute))} minute`,
    }
    : null;
  const margin = gf - ga;
  const situation: FinishSituation = state === "win"
    ? (comeback && maxDeficit >= 2 ? "win_comeback_big"
      : lateDecider ? "win_late"
      : comeback ? "win_comeback"
      : margin >= 3 ? "win_big"
      : ga === 0 ? "win_clean_sheet"
      : margin === 2 ? "win_two"
      : "win_narrow")
    : state === "draw"
    ? (blownLead && maxLead >= 2 ? "draw_blown_lead_big"
      : !extra && maxDeficit >= 2 ? "draw_comeback_big"
      : lateDecider ? (lateDecider.goal.ours ? "draw_late_for" : "draw_late_against")
      : gf === 0 ? "draw_nil"
      : "draw_goals")
    : (blownLead && maxLead >= 2 ? "loss_blown_lead_big"
      : lateDecider ? "loss_late"
      : -margin >= 3 ? "loss_big"
      : -margin === 2 ? "loss_two"
      : "loss_narrow");
  return {
    state, margin, cleanSheet: ga === 0, trusted, goals, down, up, deciding, maxDeficit, maxLead,
    behindAtHt, comeback, blownLead, lateDecider, afterEtOrPens: extra, situation,
  };
}

/// The goal that decided a game that has a winner: the winning side's goal
/// that put them one ahead for the last time.
export function decidingGoal(goals: SideGoal[], gf: number, ga: number): SideGoal | null {
  if (gf === ga) return null;
  const winnerOurs = gf > ga;
  const loserTotal = winnerOurs ? ga : gf;
  return goals.find((g) => g.ours === winnerOurs && (winnerOurs ? g.mine : g.theirs) === loserTotal + 1) ?? null;
}
