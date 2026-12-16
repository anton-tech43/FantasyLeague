// _shared/watch-push.ts
// Copy for the Champions League night bell (PUSH_RULES.md §1, "A match she put
// a bell on"; docs/CL_NIGHT_DESIGN.md §4). She chose the match, not a side, so
// the copy is neutral: home side first, no "we", no line about him. The title
// carries the teams and the score, the APNs subtitle the competition
// (pushSubtitle), and the body only what the title cannot: the scorer and
// minute, or which break it is. Pure; the sender is match-watcher/watch-night.ts.

import { varLine } from "./var-push.ts";

export type WatchEvent = "kickoff" | "goal" | "var" | "ht" | "ft";

export interface WatchCopyInput {
  home: string;
  away: string;
  homeGoals: number;
  awayGoals: number;
  /// Shootout score after a PEN finish.
  pens?: { home: number; away: number } | null;
  /// Goal: formatScorerLine's "Lautaro Martínez 23'." (or "Own goal 23'."),
  /// null when the feed could not say.
  scorer?: string | null;
  /// Goal: the side that scored, for the fallback body when the scorer is unknown.
  scoredBy?: string | null;
  /// Goal ruled out: varLine's `who` ("own", a spoken name, or "").
  who?: string;
}

export function renderWatchPush(event: WatchEvent, c: WatchCopyInput): { title: string; body: string } {
  const score = `${c.home} ${c.homeGoals}-${c.awayGoals} ${c.away}`;
  switch (event) {
    case "kickoff":
      return { title: `Kick-off: ${c.home} v ${c.away}`, body: "Under way." };
    case "goal":
      return {
        title: `GOAL: ${score}`,
        body: c.scorer?.trim() || (c.scoredBy ? `${c.scoredBy} score.` : "Goal."),
      };
    case "var":
      return { title: `No goal: ${score}`, body: varLine(c.who ?? "") };
    case "ht":
      return { title: score, body: "Half time." };
    case "ft":
      return { title: c.pens ? `${score} (${c.pens.home}-${c.pens.away} on pens)` : score, body: "Full time." };
  }
}
