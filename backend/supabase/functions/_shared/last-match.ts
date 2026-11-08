// The Matchday tab's "After {opponent}" card, written once per side at full
// time by match-watcher (2026-10-07). Pure and deterministic: every input is
// in hand at the whistle (score, half-time score, goal events, one
// /fixtures/statistics call, the players table), so there is no Claude here
// and nothing to bill.
//
// The card lives at team_pages.content.cards.last_match, which the app can
// already read, so no grant, view or RPC was added for it.

import type { StoredGoalEvent } from "./goal-push.ts";
import { numberWord } from "./stakes-templates.ts";

export type LastMatchState = "win" | "loss" | "draw";

/// The few numbers we use from /fixtures/statistics, for one side. Every field
/// is optional: the endpoint omits types it has not got, and a cup tie at a
/// small ground can come back with nothing at all.
export interface SideStats {
  shots?: number;
  onTarget?: number;
  possession?: number; // percent, 0-100
  xg?: number;
  /// Counts for live takes (match-take.ts). The feed lists a count it has
  /// with a null value for none, so a listed null is 0 here; a type that is
  /// not listed at all stays missing.
  corners?: number;
  fouls?: number;
  yellow?: number;
  red?: number;
  saves?: number; // goalkeeper saves
}

const COUNTS: Record<string, "corners" | "fouls" | "yellow" | "red" | "saves"> = {
  "Corner Kicks": "corners",
  "Fouls": "fouls",
  "Yellow Cards": "yellow",
  "Red Cards": "red",
  "Goalkeeper Saves": "saves",
};

/// /fixtures/statistics → stats per API team id. Unusable input → empty map.
export function parseFixtureStats(raw: unknown): Map<number, SideStats> {
  const out = new Map<number, SideStats>();
  if (!Array.isArray(raw)) return out;
  for (const row of raw) {
    const id = (row as { team?: { id?: unknown } })?.team?.id;
    const list = (row as { statistics?: unknown })?.statistics;
    if (typeof id !== "number" || !Array.isArray(list)) continue;
    const s: SideStats = {};
    for (const st of list) {
      const type = (st as { type?: unknown })?.type;
      const raw = (st as { value?: unknown })?.value;
      const v = num(raw);
      const count = typeof type === "string" ? COUNTS[type] : undefined;
      if (count && (v !== null || raw === null)) s[count] = v ?? 0;
      if (v === null) continue;
      if (type === "Total Shots") s.shots = v;
      else if (type === "Shots on Goal") s.onTarget = v;
      else if (type === "Ball Possession") s.possession = v;
      else if (type === "expected_goals") s.xg = v;
    }
    out.set(id, s);
  }
  return out;
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = parseFloat(v.replace("%", ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function ordinal(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

/// One goal from this side's point of view, in the order they went in.
export interface SideGoal {
  ours: boolean;
  player: string | null;
  playerApiId: number | null;
  minute: number; // with stoppage folded in for ordering only
  shownMinute: string; // "88'" or "90+3'"
  isOwnGoal: boolean;
  isPenalty: boolean;
  mine: number; // the score after it, ours first
  theirs: number;
}

/// Goal events in time order, with the running score after each one. Own
/// goals are already credited to the side that benefits (`side` on the stored
/// event), so the count is just "whose side".
export function sideGoals(events: readonly StoredGoalEvent[] | null | undefined, mySide: "home" | "away"): SideGoal[] {
  if (!Array.isArray(events)) return [];
  const sorted = events
    .filter((e) => e && typeof e.minute === "number")
    .slice()
    .sort((a, b) => (a.minute! - b.minute!) || ((a.extra ?? 0) - (b.extra ?? 0)));
  let mine = 0, theirs = 0;
  return sorted.map((e) => {
    const ours = e.side === mySide;
    if (ours) mine++; else theirs++;
    return {
      ours,
      player: e.player ?? null,
      playerApiId: e.playerApiId ?? null,
      minute: e.minute! + (e.extra ?? 0) / 100,
      shownMinute: e.extra ? `${e.minute}+${e.extra}'` : `${e.minute}'`,
      isOwnGoal: !!e.isOwnGoal,
      isPenalty: !!e.isPenalty,
      mine,
      theirs,
    };
  });
}

export interface VerdictInput {
  teamName: string;
  opponentName: string;
  state: LastMatchState;
  teamScore: number;
  oppScore: number;
  ht: { mine: number; theirs: number } | null;
  goals: SideGoal[];
  mine: SideStats;
  theirs: SideStats;
  /// Extra time or a shootout: the verdict falls back to the plain sentence,
  /// which already says how it ended.
  unusualFinish: boolean;
  fallback: string;
}

/// The shot gap at which the numbers call one side on top (pickThreeNumbers'
/// "were all over them" / "had more of it"). The verdict uses the same line,
/// so the sentence and the numbers under it never disagree: until 2026-11-03
/// a 1-0 against 20 shots read "Man City hardly got a look in" above "7–20
/// shots" (bug hunt D-C14).
export const SHOT_GAP = 6;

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

const at = (g: SideGoal) => `${g.mine}-${g.theirs}`;
const mins = (g: SideGoal) => {
  const m = Math.floor(g.minute);
  return `${m} minute${m === 1 ? "" : "s"}`;
};
const nth = (g: SideGoal) => `the ${ordinal(Math.floor(g.minute))} minute`;

/// The serif line under the score: what kind of game it was, in one sentence
/// that fits two rows on the card. Facts only, from the score, the half-time
/// score, the goal minutes and the shot counts, and never a claim the three
/// numbers beneath it contradict.
export function renderVerdict(v: VerdictInput): string {
  if (v.unusualFinish) return v.fallback;
  const { teamScore: gf, oppScore: ga, opponentName: opp } = v;
  const goals = trustedGoals(v);
  const deciding = decidingGoal(goals, gf, ga);
  // A missing count is unknown, not 0 (LIVE_TAKES_PLAN trap 7).
  const gap = v.mine.shots !== undefined && v.theirs.shots !== undefined ? v.mine.shots - v.theirs.shots : null;
  const onT = (s: SideStats) => s.onTarget ?? null;

  const { down, up } = swings(goals);
  const late = (g: SideGoal | null | undefined): g is SideGoal => !!g && g.minute >= 85;
  const behindAtHt = !!v.ht && v.ht.mine < v.ht.theirs;

  if (v.state === "win") {
    // Two down and won it: the story of the night, before the winner's minute
    // (until 2026-11-08 the 0-2 to 3-2 against Roma read only "Won it in the
    // 86th minute.").
    if (down && down.by >= 2) {
      const from = `From ${at(down.at)} down after ${mins(down.at)}`;
      return late(deciding) ? `${from}, won it in ${nth(deciding)}.` : `${from} to win ${gf}-${ga}.`;
    }
    if (late(deciding)) {
      if (behindAtHt) return `Behind at half-time, and won it in ${nth(deciding)}.`;
      const theyPushed = gap !== null && gap <= -SHOT_GAP;
      return `Won it in ${nth(deciding)}` +
        (theyPushed ? ` after ${opp} had more of the chances.` : `.`);
    }
    if (behindAtHt) return `Behind at half-time, and still won it.`;
    if (gf - ga >= 3) {
      if (onT(v.theirs) === 0) return `Over long before the end. ${opp} never had a shot on target.`;
      if (v.ht && v.ht.mine - v.ht.theirs >= 2) return `Over by half-time. The second half was a lap of honour.`;
      return `A proper hammering. ${opp} will want to forget this one.`;
    }
    if (ga === 0) {
      if (onT(v.theirs) === 0) return `A clean sheet, and ${opp} never had a shot on target.`;
      if (gap !== null && gap <= -SHOT_GAP) return `A clean sheet, and it took some defending.`;
      if (gap !== null && gap >= SHOT_GAP) return `A clean sheet, and ${opp} hardly got a look in.`;
      return `Kept a clean sheet and took the points.`;
    }
    // The numbers say "The second half was a formality." for this one.
    if (v.ht && v.ht.mine - v.ht.theirs >= 2) return `Clear by half-time, and they saw it out.`;
    if (gf - ga >= 2) return `Won it with a goal to spare.`;
    return `Won it, without ever making it comfortable.`;
  }

  if (v.state === "draw") {
    const lateLeveller = goals.length > 0 ? goals[goals.length - 1] : null;
    if (down && down.by >= 2) {
      return late(lateLeveller) && lateLeveller.ours
        ? `From ${at(down.at)} down, and level again in ${nth(lateLeveller)}.`
        : `From ${at(down.at)} down after ${mins(down.at)}, and pulled it back to ${gf}-${ga}.`;
    }
    if (up && up.by >= 2) {
      return late(lateLeveller) && !lateLeveller.ours
        ? `Led ${at(up.at)}, and let it slip in ${nth(lateLeveller)}.`
        : `Led ${at(up.at)} after ${mins(up.at)}, and let it slip to ${gf}-${ga}.`;
    }
    if (lateLeveller && lateLeveller.minute >= 85 && lateLeveller.mine === lateLeveller.theirs) {
      return lateLeveller.ours
        ? `Saved a point in ${nth(lateLeveller)}.`
        : `Let it slip in ${nth(lateLeveller)}.`;
    }
    if (gf === 0) {
      const [mo, to] = [onT(v.mine), onT(v.theirs)];
      const total = mo !== null && to !== null ? mo + to : null;
      return total !== null && total <= 4
        ? `Ninety minutes, ${total} shot${total === 1 ? "" : "s"} on target between them.`
        : `No goals, and not much to remember it by.`;
    }
    return `Honours even. Neither side could put it away.`;
  }

  // loss
  if (up && up.by >= 2) {
    return late(deciding)
      ? `Led ${at(up.at)}, and still lost it in ${nth(deciding)}.`
      : `Led ${at(up.at)} after ${mins(up.at)}, and still lost ${gf}-${ga}.`;
  }
  if (gap !== null && gap >= SHOT_GAP) return `${v.teamName} had the chances, ${opp} had the goal${ga === 1 ? "" : "s"}.`;
  if (late(deciding)) return `Lost it in ${nth(deciding)}. Cruel.`;
  if (ga - gf >= 3) return `A night to forget. Best not to replay it this evening.`;
  // "Not much in it" on the shots: the score, not the game, went their way.
  if (gap !== null && gap > -SHOT_GAP) return `Not their day. ${opp} took their chances.`;
  return `Not their day. ${opp} were the better side.`;
}

/// The goal that decided a game that has a winner: the winning side's goal
/// that put them one ahead for the last time.
export function decidingGoal(goals: SideGoal[], gf: number, ga: number): SideGoal | null {
  if (gf === ga) return null;
  const winnerOurs = gf > ga;
  const loserTotal = winnerOurs ? ga : gf;
  return goals.find((g) => g.ours === winnerOurs && (winnerOurs ? g.mine : g.theirs) === loserTotal + 1) ?? null;
}

export interface NumberRow {
  value: string;
  caption: string;
}

/// "Three numbers that matter": three facts, each with a caption that says
/// why it matters. Picked by a fixed priority so the same game always gets
/// the same three; fewer than three is fine when the stats are missing.
export function pickThreeNumbers(v: VerdictInput): NumberRow[] {
  const out: (NumberRow & { rank: number })[] = [];
  const { mine, theirs, teamName: team, opponentName: opp } = v;

  if (theirs.onTarget === 0) {
    out.push({ rank: 10, value: "0", caption: `${opp} shots on target. In the whole game.` });
  } else if (mine.onTarget === 0) {
    out.push({ rank: 10, value: "0", caption: `${team} shots on target. Not one.` });
  }
  if (mine.shots !== undefined && theirs.shots !== undefined) {
    const gap = mine.shots - theirs.shots;
    const caption = gap >= SHOT_GAP
      ? (v.state === "loss" ? `shots. One of those nights.` : `shots. ${team} were all over them.`)
      : gap <= -SHOT_GAP
      ? (v.state === "win"
        ? `shots. ${opp} had more of it, ${team} had the goal${v.teamScore === 1 ? "" : "s"}.`
        : `shots. ${opp} were on top.`)
      : `shots. Not much in it.`;
    out.push({ rank: Math.abs(gap) >= SHOT_GAP ? 8 : 3, value: `${mine.shots}–${theirs.shots}`, caption });
  }
  if (v.ht && Math.abs(v.ht.mine - v.ht.theirs) >= 2) {
    // Two clear at the break: what the second half did with it. A bare "at
    // half-time." under a 3-2 win from 0-2 left the comeback to the reader.
    const ahead = v.ht.mine > v.ht.theirs;
    const caption = ahead
      ? (v.state === "win" ? `at half-time. The second half was a formality.`
        : v.state === "draw" ? `at half-time. And they let it slip.`
        : `at half-time. And they still lost.`)
      : (v.state === "win" ? `at half-time. And they still won it.`
        : v.state === "draw" ? `at half-time. They fought back to draw.`
        : `at half-time. Too much to come back from.`);
    const turned = ahead ? v.state !== "win" : v.state !== "loss";
    out.push({ rank: turned ? 9 : 7, value: `${v.ht.mine}–${v.ht.theirs}`, caption });
  } else if (v.ht && v.ht.mine < v.ht.theirs && v.state !== "loss") {
    out.push({ rank: 9, value: `${v.ht.mine}–${v.ht.theirs}`, caption: `at half-time. They came from behind.` });
  }
  const deciding = decidingGoal(trustedGoals(v), v.teamScore, v.oppScore);
  if (deciding && deciding.minute >= 85) {
    out.push({
      rank: 9,
      value: deciding.shownMinute,
      caption: deciding.ours ? `when the winner went in.` : `when ${opp} won it.`,
    });
  }
  if (v.state === "loss" && mine.xg !== undefined && theirs.xg !== undefined && mine.xg - theirs.xg >= 1) {
    out.push({
      rank: 8,
      value: mine.xg.toFixed(1),
      caption: `expected goals for ${team}. On a normal night, that's ${Math.round(mine.xg)} goals.`,
    });
  }
  if (mine.possession !== undefined) {
    const p = Math.round(mine.possession);
    const caption = p >= 65 && v.state !== "win"
      ? `possession, and nothing to show for it.`
      : p <= 35 && v.state === "win"
      ? `possession. They didn't need the ball.`
      : `possession.`;
    out.push({ rank: p >= 65 || p <= 35 ? 6 : 2, value: `${p}%`, caption });
  }
  if (mine.onTarget !== undefined && theirs.onTarget !== undefined && mine.onTarget > 0 && theirs.onTarget > 0) {
    out.push({ rank: 1, value: `${mine.onTarget}–${theirs.onTarget}`, caption: `shots on target.` });
  }
  return out
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 3)
    .map(({ value, caption }) => ({ value, caption }));
}

export interface ScorerInfo {
  /// players.name; may be abbreviated by the feed ("B. Saka").
  name?: string | null;
  /// The official shirt number (players.number after official-squads).
  number?: number | null;
  /// Season goals, all competitions, as of the last stats sync.
  goals?: number | null;
  /// When that sync ran. Only a sync from before kickoff can be counted on.
  statsUpdatedAt?: string | null;
  /// The Premier League's own display name (players.known_as, mig 136).
  knownAs?: string | null;
}

export interface LastMatchGoal {
  /// His side's goal, or theirs. Every goal of the game is on the card, in
  /// the order they went in (Anton, 2026-10-07): "Only Leeds scored" told her
  /// nothing she could repeat.
  ours: boolean;
  team: string;
  player: string;
  api_player_id: number | null;
  number: number | null;
  minute: string;
  score: string; // "2–1 Arsenal": the scoring side's score first, then its name
  line: string;
}

/// Every goal, for the carousel: who, which number, the score it made, and
/// one line about it. Both sides, in time order.
///
/// `trusted` false: the list does not add up to the final score (a scorer the
/// feed never published by full time). The goals it has are real, but the
/// running score and "his Nth" would be counted off a gap, so each says only
/// whose goal it was. Not an empty list: the app reads that as "No goals"
/// under a 3-2.
export function renderGoals(
  goals: SideGoal[],
  teamName: string,
  opponentName: string,
  kickoff: string,
  info: Map<number, ScorerInfo>,
  trusted = true,
): LastMatchGoal[] {
  const seen = new Map<number, number>();
  return goals.map((g) => {
    const i = g.playerApiId !== null ? info.get(g.playerApiId) : undefined;
    const name = g.isOwnGoal ? "Own goal" : (i?.name ?? g.player ?? "Goal");
    const team = g.ours ? teamName : opponentName;
    let line: string;
    if (g.isOwnGoal) {
      line = g.player ? `${g.player} put it in his own net.` : `Put in by one of theirs.`;
    } else if (!trusted) {
      line = g.isPenalty ? `Scored from the penalty spot.` : `A goal for ${team}.`;
    } else {
      // ponytail: "his Nth" trusts players.goals only when the sync ran before
      // kickoff, so today's goals are not in it yet. A sync during the game
      // would double count, so then there is no count at all. Upgrade: stamp
      // the season tally at kickoff.
      const k = g.playerApiId !== null ? (seen.get(g.playerApiId) ?? 0) + 1 : 1;
      if (g.playerApiId !== null) seen.set(g.playerApiId, k);
      const fresh = i?.statsUpdatedAt && Date.parse(i.statsUpdatedAt) < Date.parse(kickoff);
      const nth = fresh && typeof i?.goals === "number" ? i.goals + k : null;
      const first = nth === 1 ? `His first goal of the season` : nth ? `His ${ordinal(nth)} goal of the season` : null;
      const how = g.isPenalty ? `from the penalty spot` : null;
      line = first ? `${first}${how ? `, ${how}` : ""}.` : how ? `Scored ${how}.` : `${scoreMeaning(g)}`;
    }
    const [forS, againstS] = g.ours ? [g.mine, g.theirs] : [g.theirs, g.mine];
    return {
      ours: g.ours,
      team,
      player: name,
      api_player_id: g.playerApiId,
      number: g.isOwnGoal ? null : (i?.number ?? null),
      minute: g.shownMinute,
      score: trusted ? `${forS}–${againstS} ${team}` : team,
      line,
    };
  });
}

/// What a goal did to the score, from the scoring side, for a scorer with no
/// season count to quote.
function scoreMeaning(g: SideGoal): string {
  const [f, a] = g.ours ? [g.mine, g.theirs] : [g.theirs, g.mine];
  if (f === a) return `The equaliser.`;
  if (f === a + 1 && f === 1) return `The opener.`;
  if (f === a + 1) return `Put them back in front.`;
  if (f < a) return `A goal back.`;
  return `Made it ${f}–${a}.`;
}

// ============================================================
// The "Say this now:" line under the After card
// ============================================================
//
// Until 2026-11-08 this was renderClubPostMatch's talking point copied over,
// which knows the score and nothing else: a 3-2 from 0-2 down got "Ask him
// whether that felt comfortable". Here the goal list is in hand, so the line
// can carry the fact that made the night (a comeback, a brace, a late winner)
// and one take on it. Something SHE says, never advice about him. Anything
// it cannot say for certain falls back to the talking point, which is written
// in the same voice from the score alone.

/// The name she would say: the league's own when it is one word ("Gabriel",
/// "Rodri"), otherwise the surname ("Cunha", "Ødegaard", "van Dijk"). An
/// initial from the feed ("D. Malen") is dropped.
// ponytail: a two-word known name ("João Pedro") comes out as its last word.
// Upgrade: a verified spoken-name column if that one ever scores.
export function spokenName(g: SideGoal, info: Map<number, ScorerInfo>): string | null {
  const i = g.playerApiId !== null ? info.get(g.playerApiId) : undefined;
  const known = (i?.knownAs ?? "").trim();
  if (known && !/\s/.test(known)) return known;
  const full = (known || i?.name || g.player || "").trim();
  const parts = full.split(/\s+/).filter((w) => w && !/^\p{Lu}\.$/u.test(w));
  if (parts.length === 0) return null;
  const last = parts.length - 1;
  const particle = last > 0 && /^(van|von|de|da|di|do|dos|das|der|den|le|la|mac|mc|ten|ter|el)$/i.test(parts[last - 1]);
  return particle ? `${parts[last - 1]} ${parts[last]}` : parts[last];
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
const scores = (n: number) => n === 2 ? "scores twice" : n === 3 ? "scores a hat-trick" : `scores ${numberWord(n)} times`;

/// "in stoppage time" / "in the 88th minute".
const whenIn = (g: SideGoal) => g.shownMinute.includes("+") ? "in stoppage time" : `in ${nth(g)}`;

/// From the first of a run of goals to the end of normal time: "in the last
/// seven minutes", "in stoppage time", "after the break".
function window(first: SideGoal): string {
  if (first.minute >= 90) return " in stoppage time";
  const left = 90 - Math.floor(first.minute);
  if (left <= 1) return " in the last minute";
  if (left <= 15) return ` in the last ${numberWord(left)} minutes`;
  return first.minute > 45 ? " after the break" : "";
}

/// The player (never an own goal) with the most of these goals, when he has
/// at least two, and the first of them.
function brace(goals: readonly SideGoal[], info: Map<number, ScorerInfo>):
  { name: string; count: number; first: SideGoal } | null {
  const by = new Map<string, SideGoal[]>();
  for (const g of goals) {
    if (g.isOwnGoal) continue;
    const name = spokenName(g, info);
    if (!name) continue;
    const key = g.playerApiId !== null ? String(g.playerApiId) : name;
    by.set(key, [...(by.get(key) ?? []), g]);
  }
  const best = [...by.values()].sort((a, b) => b.length - a.length)[0];
  return best && best.length >= 2 ? { name: spokenName(best[0], info)!, count: best.length, first: best[0] } : null;
}

/// Who scored this goal, for the start of a clause; null for an own goal or
/// a scorer the feed never named.
const who = (g: SideGoal | null | undefined, info: Map<number, ScorerInfo>) =>
  g && !g.isOwnGoal ? spokenName(g, info) : null;

/// The line she can say about the game, from the goals, the half-time score
/// and the result. `talkingPoint` is the score-only line (renderClubPostMatch)
/// and is used as it stands after extra time or a shootout, for a cup tie the
/// night settled (that it settled is the bigger fact), and whenever the goal
/// list does not add up.
export function renderSayLine(
  v: VerdictInput,
  talkingPoint: string,
  info: Map<number, ScorerInfo>,
  knockout = false,
): string {
  if (v.unusualFinish || knockout) return talkingPoint;
  const goals = trustedGoals(v);
  if (goals.length === 0) return talkingPoint;
  const { teamScore: gf, oppScore: ga, opponentName: opp } = v;
  const { down, up } = swings(goals);
  const deciding = decidingGoal(goals, gf, ga);
  const last = goals[goals.length - 1];
  const lateGoal = (g: SideGoal | null): g is SideGoal => !!g && g.minute >= 85;
  const behindAtHt = !!v.ht && v.ht.mine < v.ht.theirs;
  const ours = goals.filter((g) => g.ours);

  if (v.state === "win") {
    if (down && down.by >= 2) {
      const after = ours.filter((g) => g.minute > down.at.minute);
      const b = brace(after, info);
      const winner = who(deciding, info);
      const turn = b
        ? `${b.name} ${scores(b.count)}${window(b.first)}`
        : winner && lateGoal(deciding)
        ? `${winner} wins it ${whenIn(deciding)}`
        : `they win ${gf}-${ga}`;
      return `${cap(numberWord(down.by))} down after ${mins(down.at)}, and ${turn}. That's a proper comeback.`;
    }
    if (lateGoal(deciding)) {
      const w = who(deciding, info);
      const clause = w ? `${w} wins it ${whenIn(deciding)}` : `the winner comes ${whenIn(deciding)}`;
      return behindAtHt
        ? `Behind at half-time, and ${clause}. They never stopped going.`
        : `${cap(clause)}. Late winners are the best ones.`;
    }
    if (behindAtHt) return `Behind at half-time and won ${gf}-${ga}. Whatever was said at the break worked.`;
    const b = brace(ours, info);
    if (b) {
      const haul = b.count === 3 ? `A hat-trick for ${b.name}` : `${cap(numberWord(b.count))} goals for ${b.name}`;
      return ga === 0 ? `${haul}, and a clean sheet. What a day.` : `${haul} in a ${gf}-${ga} win. What a day.`;
    }
    if (ga === 0) {
      const only = gf === 1 ? who(ours[0], info) : null;
      return only
        ? `${cap(only)} with the only goal, and a clean sheet. That'll do.`
        : `${gf}-0 and a clean sheet. Nothing to complain about there.`;
    }
    return talkingPoint;
  }

  if (v.state === "draw") {
    if (down && down.by >= 2) {
      const leveller = who(last, info);
      return last.ours && lateGoal(last) && leveller
        ? `${cap(numberWord(down.by))} down, and ${leveller} levels it ${whenIn(last)}. That's character.`
        : `${cap(numberWord(down.by))} down after ${mins(down.at)}, and they still got back to ${gf}-${ga}. That's character.`;
    }
    if (up && up.by >= 2) {
      return `${cap(numberWord(up.by))} up after ${mins(up.at)}, and it finished ${gf}-${ga}. That should have been won.`;
    }
    if (lateGoal(last)) {
      const leveller = who(last, info);
      return last.ours
        ? `${leveller ? `${cap(leveller)} levels it` : "Level"} ${whenIn(last)}. Feels like a win, that.`
        : `Pegged back ${whenIn(last)}. That one stings.`;
    }
    return talkingPoint;
  }

  // loss
  if (up && up.by >= 2) {
    return `${cap(numberWord(up.by))} up after ${mins(up.at)}, and still lost ${gf}-${ga}. That's going to sting.`;
  }
  // The deciding goal is not always from level (0-1, 0-2 at 87', 1-2).
  if (lateGoal(deciding) && deciding.mine === deciding.theirs - 1) {
    return `Level until ${nth(deciding)}, then ${opp} win it. Cruel.`;
  }
  return talkingPoint;
}
