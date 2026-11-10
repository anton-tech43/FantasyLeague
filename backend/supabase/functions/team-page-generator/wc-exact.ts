// team-page-generator/wc-exact.ts
// Split out of index.ts (pure move, no logic changes).

import { classifyExactPointsOnly, type ExactInfo, type GroupStanding } from "../_shared/stakes-engine.ts";
import { classifyBestThird, type GroupThirdBounds } from "../_shared/best-third.ts";
import { classifyExactForTeam, coarseThirdPointsBounds, type GroupTeam, type RemainingGame } from "../_shared/group-scenarios.ts";
import { guaranteedExactlyThird } from "../_shared/detect-consequences.ts";

/// Build the exact-math hint for a WC team page: sound points-only within-
/// group state + (when top-2 is closed) a cross-group best-third verdict.
/// All conservative — never asserts a qualification/elimination that GD,
/// head-to-head, conduct or FIFA-ranking could overturn.
export function computeWcExactInfo(
  group: GroupStanding[],
  focalApiId: number,
  standingsData: unknown,
  focalRemainingOpp: number[],
): ExactInfo {
  // Baseline: sound points-only reachability.
  let state = classifyExactPointsOnly(group, focalApiId);

  // Final-matchday tightening. When every team has played 2 (one game left
  // each) and the focal team has exactly one remaining group opponent, the
  // remaining pairings are fully determined — focal vs its opponent, and the
  // OTHER two teams vs each other. Enumerating that catches "at worst 2nd
  // because the two rivals play each other" that points-reachability misses.
  // Still sound; just tighter.
  if (group.length === 4 && focalRemainingOpp.length === 1 && group.every((t) => t.played === 2)) {
    const opp = focalRemainingOpp[0];
    const otherTwo = group.map((t) => t.teamApiId).filter((id) => id !== focalApiId && id !== opp);
    if (otherTwo.length === 2) {
      const remaining: RemainingGame[] = [
        { homeApiId: focalApiId, awayApiId: opp },
        { homeApiId: otherTwo[0], awayApiId: otherTwo[1] },
      ];
      const groupTeams: GroupTeam[] = group.map((t) => ({
        teamApiId: t.teamApiId, teamName: t.teamName, points: t.points, played: t.played, goalsDiff: 0, goalsFor: 0,
      }));
      state = classifyExactForTeam(groupTeams, remaining, focalApiId);
    }
  }

  if (!state.top2Closed) return { state };

  // Top-2 closed → consult the best-third comparator across the other groups.
  const me = group.find((t) => t.teamApiId === focalApiId);
  if (!me) return { state };
  const others = group
    .filter((t) => t.teamApiId !== focalApiId)
    .map((o) => ({ points: o.points, played: o.played }));
  const fFloor = me.points;
  const fCeil = me.points + 3 * Math.max(0, 3 - me.played);
  const bestThird = classifyBestThird({
    focalGroup: "focal",
    focalGuaranteedThird: guaranteedExactlyThird(me.points, me.played, others),
    focalCanBeThird: state.canFinishThird,
    focalFloorPts: fFloor,
    focalCeilPts: fCeil,
    otherGroups: parseOtherGroupsCoarse(standingsData, focalApiId),
  });
  return { state, bestThird };
}

/// Coarse 3rd-place points bounds for every REAL group (4 teams) other than
/// the focal team's, parsed from the full standings payload. Excludes the
/// 12-team "Ranking of third-placed teams" array (length != 4).
function parseOtherGroupsCoarse(standingsData: unknown, focalApiId: number): GroupThirdBounds[] {
  try {
    const response = (standingsData as Record<string, unknown>)?.response as unknown[] | undefined;
    const league = (response?.[0] as Record<string, unknown>)?.league as Record<string, unknown> | undefined;
    const allGroups = league?.standings as Array<Array<Record<string, unknown>>> | undefined;
    if (!Array.isArray(allGroups)) return [];
    const out: GroupThirdBounds[] = [];
    allGroups.forEach((g, i) => {
      if (!Array.isArray(g) || g.length !== 4) return;
      if (g.some((row) => ((row.team as Record<string, unknown>)?.id as number) === focalApiId)) return;
      const teams = g.map((row) => {
        const all = row.all as Record<string, unknown> | undefined;
        return {
          teamApiId: ((row.team as Record<string, unknown>)?.id as number) ?? 0,
          teamName: "",
          points: (row.points as number) ?? 0,
          played: (all?.played as number) ?? 0,
          goalsDiff: 0,
          goalsFor: 0,
        };
      });
      out.push({ group: `g${i}`, ...coarseThirdPointsBounds(teams) });
    });
    return out;
  } catch {
    return [];
  }
}
