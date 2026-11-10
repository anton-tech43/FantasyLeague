// _shared/call-outcomes.ts
//
// What happened in a finished match, as the SAME `Outcome`s the live pushes
// resolve her pre-kickoff picks against (match-calls.ts), from the followed
// team's side. match-watcher writes them on the last_match card at full time
// (`call_outcomes`), so the app can mark a goal or half-time pick as "came up"
// and not only a full-time one.
//
// Pure, no I/O. Nothing is classified here: the goal list is `sideGoals`'s,
// the full-time outcome is `fullTimeOutcome(classifyFinish(...))` exactly as
// the push builds it (the caller hands the Finish in), and a goal is shaped as
// match-watcher's goalOutcomes shapes it.

import type { Finish, SideGoal } from "./last-match.ts";
import { fullTimeOutcome, type Outcome, type ScorerRole } from "./match-calls.ts";

/// Every goal in order, then the half-time state, then the full-time outcome.
///
/// - `goals`: `sideGoals(events, mySide)`. `side` is "us" for a goal that
///   went in for the followed team (an own goal stays credited to the side it
///   benefited, as in the live push) and "them" for the other.
/// - `roles`: scorer position by api player id; an own goal, an unknown id or a
///   position outside the four known ones is `scorerRole: null`.
/// - `ht`: the half-time score, followed team first; null (unknown) leaves the
///   half-time outcome out rather than guessing a 0-0.
/// - `finish`: `classifyFinish` for this side, with the shootout if there was one.
export function callOutcomes(args: {
  goals: readonly SideGoal[];
  roles: ReadonlyMap<number, ScorerRole | null>;
  ht: { mine: number; theirs: number } | null;
  finish: Finish;
}): Outcome[] {
  const out: Outcome[] = args.goals.map((g) => ({
    kind: "goal",
    side: g.ours ? "us" : "them",
    scorerRole: !g.isOwnGoal && g.playerApiId !== null ? args.roles.get(g.playerApiId) ?? null : null,
    penalty: g.isPenalty,
    ownGoal: g.isOwnGoal,
    // The elapsed minute, stoppage left out, as the live push sends it.
    minute: Math.floor(g.minute),
  }));
  if (args.ht) {
    const { mine, theirs } = args.ht;
    out.push({ kind: "halftime", state: mine > theirs ? "ahead" : mine < theirs ? "behind" : "level", conceded: theirs });
  }
  out.push(fullTimeOutcome(args.finish));
  return out;
}
