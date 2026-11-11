// _shared/var-push.ts
// Copy for the "goal ruled out" correction push (PUSH_RULES.md §1, "A goal
// ruled out"). It goes to exactly the phones the goal push reached, so the
// title follows the goal push's format (her club and its score first, now the
// corrected score) and the body is one plain line. No exclamation marks, no
// line about him. Pure; the detection is match-watcher/var-correction.ts.

import { type GoalPushCopy, type GoalPushTeam, sideTitles } from "./goal-push.ts";

/// "Estêvão's goal was ruled out by VAR." `who` is the scorer's spoken name,
/// "own" for an own goal (the feed names the wrong side's player, so we never
/// name him), or empty when the stored list could not say who it was.
export function varLine(who: string): string {
  if (who === "own") return "The own goal was ruled out by VAR.";
  const name = who.trim();
  return name ? `${name}'s goal was ruled out by VAR.` : "That goal was ruled out by VAR.";
}

/// Same body for both sides: the correction is the same fact from either seat.
export function renderVarPush(args: {
  home: GoalPushTeam;
  away: GoalPushTeam;
  homeGoals: number;
  awayGoals: number;
  who: string;
}): GoalPushCopy {
  const { home, away, homeGoals, awayGoals, who } = args;
  const body = varLine(who);
  return {
    title: `No goal: ${home.name} ${homeGoals}-${awayGoals} ${away.name}`,
    titles: sideTitles("No goal: ", home, away, homeGoals, awayGoals),
    bodies: { [home.id]: body, [away.id]: body },
  };
}
