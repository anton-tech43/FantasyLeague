// match-watcher/var-correction.ts — "a goal ruled out": the correction push, decided in code.
//
// She got "GOAL: Chelsea 3-0 Man Utd", VAR took it back a minute later, and if
// she tells him "3-0!" she is wrong in front of him (5 such pushes 21 Oct-1 Nov,
// bug hunt 2026-11-03 P-C2). PUSH_RULES.md §1 has the row; the floor is the
// goal's own (`var` in _shared/push-tiers.ts). Markers in briefs_fired:
//
//   GOAL_PUSH:3-0               the goal push went out (alerts.ts, existing)
//   VAR_WAIT:3-0:home:Estêvão   first poll with the score below it; carries the
//                               side and who scored, because the stored goal
//                               list is reconciled in the very same tick
//   VAR_PUSH:3-0                claimed by sendPlayingTeamPush at send, so one
//                               ruled-out goal pushes at most once
//
// Two polls: the first lower score writes VAR_WAIT and keeps GOAL_PUSH:3-0 (a
// feed blip that comes back must not buzz her, and must not re-push the goal
// either); a second poll still lower confirms, and the push is queued like a
// goal push (flushed only after the state upsert, tick.ts). A score back up
// cancels the wait. Never for a goal that was not pushed, never on first
// observation, never off the live statuses, never for more than one goal off
// one side in one poll (a feed that confused is not a ruling).

import { pickLatestGoalForTeam, type GoalPushTeam } from "../_shared/goal-push.ts";
import { spokenName } from "../_shared/last-match.ts";
import { minTierForLiveEvent } from "../_shared/push-tiers.ts";
import { renderVarPush } from "../_shared/var-push.ts";
import type { FixtureCtx } from "./context.ts";

type Side = "home" | "away";

export interface Ruling {
  /// The score that was pushed and has been taken back ("3-0").
  score: string;
  side: Side;
  /// Spoken name of the scorer, "own" for an own goal, "" when unknown.
  who: string;
}

/// What match_status_state held before this poll (the columns tick.ts selects).
export interface PriorRow {
  home_goals?: number | null;
  away_goals?: number | null;
  goal_events?: unknown;
}

export interface VarStep {
  /// briefs_fired for this tick: the old trim of goal markers above the score,
  /// VAR_WAIT written or cleared, a reached VAR_PUSH forgotten.
  markers: string[];
  /// Set on the confirming poll: queue the correction (claim `VAR_PUSH:<score>`).
  push: Ruling | null;
}

const WAIT = /^VAR_WAIT:(\d+)-(\d+):(home|away):(.*)$/;

/// The man whose goal is about to be taken back: the side's latest goal in the
/// stored list, but only when the list has exactly as many goals for that side
/// as the score said. A list that is short (the feed lagged) would name the
/// wrong man, and a wrong name is worse than "That goal".
function whoScored(events: unknown, side: Side, goals: number): string {
  if (!Array.isArray(events)) return "";
  const mine = events.filter((e) => e?.side === side);
  if (mine.length !== goals) return "";
  const ev = pickLatestGoalForTeam(
    mine.map((e) => ({
      teamApiId: 1, playerName: e.player ?? null, playerApiId: e.playerApiId ?? null,
      minute: e.minute ?? null, extra: e.extra ?? null, isOwnGoal: !!e.isOwnGoal, isPenalty: !!e.isPenalty,
    })),
    1,
  );
  if (!ev) return "";
  if (ev.isOwnGoal) return "own";
  // ':' is the marker's separator.
  return (spokenName({ player: ev.playerName ?? null, playerApiId: ev.playerApiId ?? null }, new Map()) ?? "").replace(/:/g, "");
}

/// First poll below a pushed goal: exactly one goal off exactly one side, and
/// the score the goal push announced (`GOAL_PUSH:<prior score>`) is in `markers`.
export function rulingOut(
  markers: readonly string[],
  prior: PriorRow,
  home: number,
  away: number,
): Ruling | null {
  const ph = prior.home_goals ?? 0, pa = prior.away_goals ?? 0;
  const dh = ph - home, da = pa - away;
  if (!((dh === 1 && da === 0) || (dh === 0 && da === 1))) return null;
  const score = `${ph}-${pa}`;
  if (!markers.includes(`GOAL_PUSH:${score}`)) return null;
  const side: Side = dh === 1 ? "home" : "away";
  return { score, side, who: whoScored(prior.goal_events, side, side === "home" ? ph : pa) };
}

/// One poll of one fixture. `markers` is briefs_fired as read at tick start.
export function stepVar(
  markers: readonly string[],
  prior: PriorRow | null,
  home: number | null,
  away: number | null,
  live: boolean,
): VarStep {
  if (prior === null || home == null || away == null) return { markers: [...markers], push: null };
  let out = [...markers];
  let push: Ruling | null = null;
  let trim = home < (prior.home_goals ?? 0) || away < (prior.away_goals ?? 0);

  // Second poll: a pending VAR_WAIT is confirmed, cancelled or dropped.
  for (const m of markers) {
    const w = WAIT.exec(m);
    if (!w) continue;
    const [h, a] = [Number(w[1]), Number(w[2])];
    out = out.filter((x) => x !== m);
    if (home >= h && away >= a) continue; // back up: a blip, nothing to say
    trim = true;
    if (live && home <= h && away <= a) push = { score: `${h}-${a}`, side: w[3] as Side, who: w[4] };
  }

  // First poll: start the wait, and keep the goal marker one poll longer.
  const ruling = live ? rulingOut(markers, prior, home, away) : null;
  const starts = ruling !== null && !markers.some((m) => m.startsWith(`VAR_WAIT:${ruling.score}:`));
  const keep = starts ? `GOAL_PUSH:${ruling.score}` : null;
  if (starts) out.push(`VAR_WAIT:${ruling.score}:${ruling.side}:${ruling.who}`);

  // A goal ruled out takes the score back down. Its GOAL_PUSH marker would then
  // block the push for the next real goal at the same score, so forget goal
  // markers above the score as it now stands (bug hunt 2026-10-27).
  if (trim) {
    out = out.filter((m) => {
      const g = /^GOAL_(?:PUSH|WAIT):(\d+)-(\d+)/.exec(m);
      return m === keep || !g || (Number(g[1]) <= home && Number(g[2]) <= away);
    });
  }
  // A score reached again makes the same ruling pushable again.
  out = out.filter((m) => {
    const v = /^VAR_PUSH:(\d+)-(\d+)$/.exec(m);
    return !v || !(home >= Number(v[1]) && away >= Number(v[2]));
  });
  return { markers: out, push };
}

/// Queue the confirmed correction. Flushed by tick.ts only after the state
/// upsert succeeded, like every alert push; the audience and floor are the
/// goal push's (`var` = `goal` in push-tiers.ts).
export function queueVarPush(fc: FixtureCtx, homeTeam: GoalPushTeam, awayTeam: GoalPushTeam): void {
  const r = fc.varRuling;
  if (!r || fc.homeGoals == null || fc.awayGoals == null) return;
  fc.pendingAlertPushes.push({
    args: {
      homeTeamId: fc.homeTeamId,
      awayTeamId: fc.awayTeamId,
      copy: renderVarPush({ home: homeTeam, away: awayTeam, homeGoals: fc.homeGoals, awayGoals: fc.awayGoals, who: r.who }),
      category: "WC_GOAL",
      fixtureId: fc.fixtureId,
      label: "var",
      minTier: minTierForLiveEvent("var", fc.fixtureLeagueId, fc.fx.league?.round),
      marker: `VAR_PUSH:${r.score}`,
    },
    isGoal: false,
  });
}
