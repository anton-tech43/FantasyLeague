// The "Say this now:" line under the After card (team_pages.content.cards.
// last_match.talking_point), written by match-watcher at full time.
//
// Until 2026-11-08 this was renderClubPostMatch's talking point copied over,
// which knows the score and nothing else: a 3-2 from 0-2 down got "Ask him
// whether that felt comfortable". The first version here covered seven
// situations from the goal list; everything else still fell back to filler
// ("A goal in it against Leeds. Fine margins.").
//
// Now a catalogue: each situation is a strict detector over facts in hand at
// the whistle (the trusted goal list, the half-time score, the full-time stats,
// when a red card is known to have happened, the table and the results before
// kickoff) and two or three ways to say it. The first situation that holds
// wins, so the order is the priority: the most remarkable true fact first. The
// variant is picked from the fixture and the club, so a re-run reads the same
// and two clubs on one weekend do not get the same sentence.
//
// The voice (Anton, 2026-11-08): something SHE says out loud that shows she
// watched it. One true fact from the match and a short take. Never advice
// about him or his mood, never filler without a fact, nothing invented: every
// number and name comes from the inputs. The score-only talking point is the
// last fallback only.

import {
  classifyFinish,
  type Finish,
  type LastMatchState,
  ordinal,
  type ScorerInfo,
  type SideGoal,
  type SideStats,
  spokenName,
  type Swing,
  type VerdictInput,
} from "./last-match.ts";
import { isFriendly } from "./matchup-card.ts";
import { numberWord } from "./stakes-templates.ts";

/// What the line knows beyond the match itself. Every field is optional: a
/// missing one only switches off the situations that need it.
export interface SayContext {
  /// "<fixture_id>:<team slug>". Picks the variant; without it, the first.
  seed?: string;
  venue?: "home" | "away";
  /// The elapsed minute by which each side's first red card is known to have
  /// happened: the earliest live snapshot (30', HT, 70') that already counted
  /// it. null when the only count is the full-time one, so its minute is
  /// unknown and nothing is said about it.
  redBy?: { mine: number | null; theirs: number | null };
  /// League positions before kickoff, how many clubs are in the table, and
  /// how many league games this club had played (a position after four games
  /// is not worth repeating).
  table?: { mine: number | null; theirs: number | null; size: number; played: number } | null;
  /// Kickoff (ISO): a scorer's season tally counts only from a sync just before it.
  kickoff?: string;
  /// Results before this game, newest first, all competitions bar friendlies:
  /// W, D or L, and "?" for one we cannot call (a shootout, an abandoned game).
  form?: string | null;
}

/// Two short sentences, about two lines on the card.
export const MAX_SAY = 110;

export interface SayResult {
  id: string;
  line: string;
}

/// The line she can say, or the talking point (renderClubPostMatch, the score
/// alone) when no situation holds. The talking point is used as it stands
/// after extra time or a shootout, and for a cup tie the night settled: that
/// it settled is the bigger fact.
export function renderSayLine(
  v: VerdictInput,
  talkingPoint: string,
  info: Map<number, ScorerInfo>,
  knockout = false,
  ctx: SayContext = {},
): string {
  return pickSayLine(v, info, knockout, ctx)?.line ?? talkingPoint;
}

/// The situation that won and its line; null = the score-only fallback.
export function pickSayLine(
  v: VerdictInput,
  info: Map<number, ScorerInfo>,
  knockout = false,
  ctx: SayContext = {},
): SayResult | null {
  if (v.unusualFinish || knockout) return null;
  const f = facts(v, info, ctx);
  for (const s of SITUATIONS) {
    if (s.state !== v.state) continue;
    if (s.needsGoals && !f.goalsOk) continue;
    // A line too long for the card is not said; the next situation is.
    const lines = (s.say(f) ?? []).filter((l) => l.length <= MAX_SAY);
    if (lines.length === 0) continue;
    return { id: s.id, line: lines[ctx.seed ? hash(`${ctx.seed}:${s.id}`) % lines.length : 0] };
  }
  return null;
}

// ─── Facts ───────────────────────────────────────────────────────────────────

interface Facts {
  v: VerdictInput;
  ctx: SayContext;
  /// How the match went (classifyFinish). The comeback, late and blown-lead
  /// situations hold exactly when it leads with them, so the line never
  /// tells a different story from the push and the verdict.
  finish: Finish;
  gf: number;
  ga: number;
  opp: string;
  mine: SideStats;
  theirs: SideStats;
  /// The goal list accounts for every goal (a 0-0 has an empty, complete one).
  goalsOk: boolean;
  goals: SideGoal[];
  ours: SideGoal[];
  against: SideGoal[];
  down: Swing | null;
  up: Swing | null;
  deciding: SideGoal | null;
  first: SideGoal | null;
  last: SideGoal | null;
  /// Who scored it, as she would say it; null for an own goal or no name.
  who: (g: SideGoal | null | undefined) => string | null;
  info: Map<number, ScorerInfo>;
}

function facts(v: VerdictInput, info: Map<number, ScorerInfo>, ctx: SayContext): Facts {
  const finish = classifyFinish(v);
  const { goals, down, up } = finish;
  return {
    v, ctx, info, finish,
    gf: v.teamScore, ga: v.oppScore, opp: v.opponentName, mine: v.mine, theirs: v.theirs,
    goalsOk: finish.trusted, goals,
    ours: goals.filter((g) => g.ours),
    against: goals.filter((g) => !g.ours),
    down, up,
    deciding: finish.deciding,
    first: goals[0] ?? null,
    last: goals[goals.length - 1] ?? null,
    who: (g) => g && !g.isOwnGoal ? spokenName(g, info) : null,
  };
}

// ─── Wording helpers ─────────────────────────────────────────────────────────

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
const Num = (n: number) => cap(numberWord(n));
const minute = (g: SideGoal) => Math.floor(g.minute);
const mins = (g: SideGoal) => `${minute(g)} minute${minute(g) === 1 ? "" : "s"}`;
/// "in the 88th minute", "in stoppage time", "just before half-time".
const whenIn = (g: SideGoal) =>
  !g.shownMinute.includes("+") ? `in the ${ordinal(minute(g))} minute`
  : minute(g) === 45 ? "just before half-time" : "in stoppage time";
const poss = (name: string) => /s$/i.test(name) ? `${name}'` : `${name}'s`;
const score = (a: number, b: number) => `${a}-${b}`;
/// "Ten men", "Nine men".
const men = (reds: number) => `${cap(numberWord(11 - reds))} men`;
const scores = (n: number) => n === 2 ? "scores twice" : n === 3 ? "scores a hat-trick" : `scores ${numberWord(n)} times`;
const position = (rank: number) => rank === 1 ? "top" : ordinal(rank);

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

/// A run at the head of the form string: how many of `kind` in a row, and
/// whether the result before it is known to be different. A run that reaches
/// the end of what we hold, or a game we cannot call, has no exact length, and
/// "four in a row" when it is six is not something she should repeat.
export function headRun(form: string | null | undefined, kind: (c: string) => boolean): number | null {
  if (!form) return null;
  let n = 0;
  while (n < form.length && kind(form[n])) n++;
  return n < form.length && form[n] !== "?" ? n : null;
}
const isW = (c: string) => c === "W";
const isL = (c: string) => c === "L";
const notW = (c: string) => c === "D" || c === "L";
const notL = (c: string) => c === "W" || c === "D";

/// The red is known to have come before this goal: a live snapshot had
/// counted it by a minute earlier than the goal.
const redBefore = (by: number | null | undefined, g: SideGoal | null) =>
  typeof by === "number" && !!g && minute(g) > by;

/// Both positions before kickoff, once the season is five games old.
function table(f: Facts): { mine: number; theirs: number; size: number } | null {
  const t = f.ctx.table;
  return t && t.mine != null && t.theirs != null && t.played >= 5 ? { mine: t.mine, theirs: t.theirs, size: t.size } : null;
}

/// The shot counts, when both are known. A missing count is unknown, not 0.
function shotsOf(f: Facts): { a: number; b: number } | null {
  return f.mine.shots !== undefined && f.theirs.shots !== undefined ? { a: f.mine.shots, b: f.theirs.shots } : null;
}
/// A real gap in expected goals (1.0 or more), the only kind worth saying.
function xgGap(f: Facts): { a: string; b: string; gap: number } | null {
  if (f.mine.xg === undefined || f.theirs.xg === undefined) return null;
  return { a: f.mine.xg.toFixed(1), b: f.theirs.xg.toFixed(1), gap: f.mine.xg - f.theirs.xg };
}

/// Season tally provably before this game: the players sync ran in the 36
/// hours before kickoff, so it holds every earlier game (clubs do not play
/// twice in 36 hours) and none of today's goals.
// ponytail: the sync is nightly, so this holds for most games; a stale sync
// says nothing. Upgrade: stamp each scorer's tally at kickoff.
function goalsBefore(g: SideGoal, f: Facts, kickoff: string | undefined): number | null {
  const i = g.playerApiId !== null ? f.info.get(g.playerApiId) : undefined;
  if (!kickoff || !i?.statsUpdatedAt || typeof i.goals !== "number") return null;
  const at = Date.parse(i.statsUpdatedAt), k = Date.parse(kickoff);
  return at < k && k - at <= 36 * 3600_000 ? i.goals : null;
}

// ─── The catalogue ───────────────────────────────────────────────────────────

interface Situation {
  id: string;
  state: LastMatchState;
  /// Reads the goal list, so it needs one that adds up to the score.
  needsGoals?: boolean;
  /// The ways to say it, or null when the situation does not hold.
  say: (f: Facts) => string[] | null;
}

export const SITUATIONS: readonly Situation[] = [
  // ── Wins ──────────────────────────────────────────────────────────────────
  {
    id: "win_comeback", state: "win",
    say: (f) => {
      if (f.finish.situation !== "win_comeback_big") return null;
      const { down } = f;
      // A list short of the score: the half-time score is all there is.
      if (!down) return [`${Num(f.finish.maxDeficit)} down at half-time, and they win ${score(f.gf, f.ga)}. That's a proper comeback.`];
      const b = brace(f.ours.filter((g) => g.minute > down.at.minute), f.info);
      const winner = f.who(f.deciding);
      const turn = b
        ? `${b.name} ${scores(b.count)}${window(b.first)}`
        : winner && f.finish.lateDecider
        ? `${winner} wins it ${whenIn(f.deciding!)}`
        : `they win ${score(f.gf, f.ga)}`;
      return [
        `${Num(down.by)} down after ${mins(down.at)}, and ${turn}. That's a proper comeback.`,
        `${Num(down.by)} down after ${mins(down.at)}, and ${turn}. What a turnaround.`,
      ];
    },
  },
  {
    id: "win_late_winner", state: "win", needsGoals: true,
    say: (f) => {
      if (f.finish.situation !== "win_late") return null;
      const d = f.finish.lateDecider!.goal;
      const w = f.who(d);
      const clause = w ? `${w} wins it ${whenIn(d)}` : `the winner comes ${whenIn(d)}`;
      if (f.finish.behindAtHt) {
        return [`Behind at half-time, and ${clause}. They never stopped going.`, `Behind at the break, and ${clause}. Never gave up.`];
      }
      if ((f.mine.red ?? 0) >= 1 && redBefore(f.ctx.redBy?.mine, d)) {
        return [`Down to ${men(f.mine.red!).toLowerCase()}, and ${clause}. That's some effort.`];
      }
      return [`${cap(clause)}. Late winners are the best ones.`, `${cap(clause)}. Nothing beats a late winner.`];
    },
  },
  {
    id: "win_behind_ht", state: "win",
    say: (f) => {
      const ht = f.v.ht;
      if (f.finish.situation !== "win_comeback" || !f.finish.behindAtHt || !ht) return null;
      return [
        `Behind at half-time and won ${score(f.gf, f.ga)}. Whatever was said at the break worked.`,
        `${score(ht.mine, ht.theirs)} at the break, ${score(f.gf, f.ga)} at the end. Big second half.`,
      ];
    },
  },
  {
    // Behind at some point, level or ahead again by the break.
    id: "win_from_behind", state: "win", needsGoals: true,
    say: (f) => {
      const { down } = f;
      if (f.finish.situation !== "win_comeback" || !down) return null;
      return [
        `Went behind after ${mins(down.at)}, and still beat ${f.opp} ${score(f.gf, f.ga)}. Good response.`,
        `Behind to ${f.opp} after ${mins(down.at)}, and won ${score(f.gf, f.ga)}. Proper fight in that.`,
      ];
    },
  },
  {
    id: "win_ten_men", state: "win",
    say: (f) => {
      const r = f.mine.red ?? 0;
      if (r < 1 || typeof f.ctx.redBy?.mine !== "number") return null;
      return [
        `${men(r)}, and they still beat ${f.opp} ${score(f.gf, f.ga)}. That takes some doing.`,
        `Down to ${men(r).toLowerCase()} and still beat ${f.opp}. Proper fight in that.`,
      ];
    },
  },
  {
    id: "win_hat_trick", state: "win", needsGoals: true,
    say: (f) => {
      const b = brace(f.ours, f.info);
      if (!b || b.count < 3) return null;
      const haul = b.count === 3 ? `A hat-trick for ${b.name}` : `${Num(b.count)} goals for ${b.name}`;
      return [
        `${haul} in a ${score(f.gf, f.ga)} win. What a day.`,
        `${b.name} ${scores(b.count)} against ${f.opp}. That's the match ball.`,
      ];
    },
  },
  {
    id: "win_top_side", state: "win",
    say: (f) => {
      const t = table(f);
      if (!t || t.theirs > 4 || t.mine <= t.theirs) return null;
      return t.theirs === 1
        ? [`Beat ${f.opp}, and they were top before kickoff. Statement win.`, `Top of the league before kickoff, and ${f.opp} still got beaten ${score(f.gf, f.ga)}.`]
        : [`Beat ${f.opp}, who were ${ordinal(t.theirs)} before kickoff. That's a big scalp.`, `Beat ${f.opp} ${score(f.gf, f.ga)}, and they started the day ${ordinal(t.theirs)}. Big result.`];
    },
  },
  {
    id: "win_smash_and_grab", state: "win",
    say: (f) => {
      const s = shotsOf(f);
      if (s && s.b - s.a >= 8 && s.b >= 14) {
        return [
          `${f.opp} had ${s.b} shots to their ${s.a}, and they still won. Smash and grab.`,
          `Outshot ${s.b} to ${s.a} by ${f.opp} and still won ${score(f.gf, f.ga)}. They'll take that.`,
        ];
      }
      const x = xgGap(f);
      if (x && x.gap <= -1) return [`${f.opp} had ${x.b} expected goals to their ${x.a}, and lost. Smash and grab.`];
      return null;
    },
  },
  {
    id: "win_ends_run", state: "win",
    say: (f) => {
      const n = headRun(f.ctx.form, notW);
      if (n === null || n < 3) return null;
      const allLost = headRun(f.ctx.form, isL) === n;
      return allLost
        ? [`Beat ${f.opp}, and that ends a run of ${numberWord(n)} defeats. Needed that.`, `${Num(n)} defeats on the bounce, and ${f.opp} end it. Needed that.`]
        : [`First win in ${numberWord(n + 1)} games. Needed that one against ${f.opp}.`, `Beat ${f.opp}, and that ends ${numberWord(n)} games without a win. About time.`];
    },
  },
  {
    id: "win_streak", state: "win",
    say: (f) => {
      const n = headRun(f.ctx.form, isW);
      if (n === null || n < 2) return null;
      return [
        `Beat ${f.opp}, and that's ${numberWord(n + 1)} wins in a row now. They're flying.`,
        `${Num(n + 1)} wins on the bounce now, ${f.opp} the latest. Hard to argue with that.`,
      ];
    },
  },
  {
    id: "win_shut_out", state: "win",
    say: (f) => {
      if (f.ga !== 0 || f.theirs.onTarget !== 0) return null;
      return [`${f.opp} didn't have a single shot on target. Total control.`, `Not one ${f.opp} shot on target all game. Never in danger.`];
    },
  },
  {
    id: "win_keeper_clean_sheet", state: "win",
    say: (f) => {
      const n = f.mine.saves ?? 0;
      if (f.ga !== 0 || n < 5) return null;
      return [`Clean sheet, and the keeper made ${n} saves to keep it. Earned that ${score(f.gf, f.ga)}.`, `${n} saves from the keeper and a clean sheet. ${f.opp} had their chances.`];
    },
  },
  {
    id: "win_their_red", state: "win", needsGoals: true,
    say: (f) => {
      if ((f.theirs.red ?? 0) < 1 || !redBefore(f.ctx.redBy?.theirs, f.deciding)) return null;
      const w = f.who(f.deciding);
      const down = `${f.opp} went down to ${men(f.theirs.red!).toLowerCase()}`;
      return w
        ? [`${down}, and ${w} got the winner after that. Made them pay.`, `${down} and they made them pay. ${w} with the winner.`]
        : [`${down} and they made them pay, ${score(f.gf, f.ga)}.`];
    },
  },
  {
    id: "win_big", state: "win", needsGoals: true,
    say: (f) => {
      if (f.gf - f.ga < 3) return null;
      const s = score(f.gf, f.ga);
      const b = brace(f.ours, f.info);
      if (b) return [`${s} against ${f.opp}, with two for ${b.name}. Never in doubt.`, `Two for ${b.name} in a ${s} against ${f.opp}. Comfortable.`];
      const scorers = new Set(f.ours.filter((g) => !g.isOwnGoal).map((g) => f.who(g)).filter(Boolean));
      if (scorers.size >= 4 && scorers.size === f.ours.length) {
        return [`${Num(scorers.size)} different scorers in a ${s} against ${f.opp}. Everyone joined in.`];
      }
      const ht = f.v.ht;
      if (ht && ht.mine - ht.theirs >= 2) {
        return [`${score(ht.mine, ht.theirs)} up at the break and ${s} by the end. Never in doubt.`, `Done by half-time at ${score(ht.mine, ht.theirs)}, and ${s} in the end. Easy.`];
      }
      const g = f.ours[0], w = f.who(g);
      return w
        ? [`${w} opened it ${whenIn(g)} and they ran away with it, ${s}.`]
        : [`Ran away with it in the end, ${s} against ${f.opp}.`];
    },
  },
  {
    id: "win_brace", state: "win", needsGoals: true,
    say: (f) => {
      const b = brace(f.ours, f.info);
      if (!b) return null;
      return f.ga === 0
        ? [`Two goals for ${b.name}, and a clean sheet. What a day.`, `${b.name} scores twice and they keep a clean sheet. Lovely.`]
        : [`Two goals for ${b.name} in a ${score(f.gf, f.ga)} win. What a day.`, `A brace for ${b.name} in a ${score(f.gf, f.ga)} win. Brilliant.`];
    },
  },
  {
    id: "win_penalty_decider", state: "win", needsGoals: true,
    say: (f) => {
      const d = f.deciding, w = f.who(d);
      if (!d?.isPenalty || !w || f.gf - f.ga !== 1) return null;
      return [
        `Won ${score(f.gf, f.ga)} with a penalty from ${w}. Cool as you like.`,
        `${w} scores the penalty that wins it, ${score(f.gf, f.ga)}. Calm from the spot.`,
      ];
    },
  },
  {
    id: "win_own_goal_decider", state: "win", needsGoals: true,
    say: (f) => {
      if (!f.deciding?.isOwnGoal || f.gf - f.ga !== 1) return null;
      return [`Won ${score(f.gf, f.ga)}, and the winner was a ${f.opp} own goal. They all count.`];
    },
  },
  {
    id: "win_first_of_season", state: "win", needsGoals: true,
    say: (f) => {
      const g = f.ours.find((x) => !x.isOwnGoal && f.who(x) && goalsBefore(x, f, f.ctx.kickoff) === 0);
      if (!g) return null;
      const w = f.who(g)!;
      return [`First goal of the season for ${w}, and they win ${score(f.gf, f.ga)}. Good timing.`, `${w} gets a first goal of the season in a ${score(f.gf, f.ga)} win. Off the mark.`];
    },
  },
  {
    id: "win_dominant", state: "win",
    say: (f) => {
      const s = shotsOf(f);
      if (!s || s.a - s.b < 10) return null;
      return f.gf - f.ga <= 2
        ? [`${s.a} shots to ${s.b}. ${score(f.gf, f.ga)} flattered ${f.opp}.`, `${s.a} shots to ${s.b}, all one way. Could have been more than ${score(f.gf, f.ga)}.`]
        : [`${s.a} shots to ${s.b}, and ${score(f.gf, f.ga)}. All one way.`];
    },
  },
  {
    id: "win_one_nil", state: "win", needsGoals: true,
    say: (f) => {
      if (f.gf !== 1 || f.ga !== 0) return null;
      const w = f.who(f.ours[0]);
      if (!w) return null;
      return [`${w} with the only goal, and a clean sheet. That'll do.`, `1-0, ${w} ${whenIn(f.ours[0])}. Clean sheet as well.`];
    },
  },
  {
    id: "win_saw_it_out", state: "win", needsGoals: true,
    say: (f) => {
      const d = f.deciding, w = f.who(d);
      if (!d || !w || f.gf - f.ga !== 1 || d !== f.last || minute(d) >= 70) return null;
      return [`${w} scored ${whenIn(d)} and they saw it out from there. ${score(f.gf, f.ga)}.`, `${w} put them ahead for good ${whenIn(d)}, and they held on.`];
    },
  },
  {
    id: "win_led_throughout", state: "win", needsGoals: true,
    say: (f) => {
      const g = f.first;
      if (!g?.ours || f.goals.some((x) => x.mine <= x.theirs)) return null;
      const w = f.who(g);
      return w
        ? [`${w} put them ahead ${whenIn(g)} and they never looked back.`, `Ahead through ${w} ${whenIn(g)}, and never pegged back.`]
        : [`Ahead ${whenIn(g)} and never pegged back. ${score(f.gf, f.ga)} against ${f.opp}.`];
    },
  },
  {
    id: "win_winner", state: "win", needsGoals: true,
    say: (f) => {
      const d = f.deciding, w = f.who(d);
      if (!d || !w) return null;
      return [`${w} got the winner ${whenIn(d)}. ${score(f.gf, f.ga)}, job done.`];
    },
  },
  {
    id: "win_clean_sheet", state: "win",
    say: (f) => f.ga === 0
      ? [`${score(f.gf, 0)} against ${f.opp}, and a clean sheet. Nothing to complain about there.`, `Beat ${f.opp} ${score(f.gf, 0)} and kept a clean sheet. Job done.`]
      : null,
  },

  // ── Draws ─────────────────────────────────────────────────────────────────
  {
    id: "draw_from_two_down", state: "draw",
    say: (f) => {
      if (f.finish.situation !== "draw_comeback_big") return null;
      const { down, last } = f;
      if (!down || !last) {
        return [`${Num(f.finish.maxDeficit)} down at half-time, and they still got back to ${score(f.gf, f.ga)}. That's character.`];
      }
      const leveller = f.who(last);
      if (f.finish.lateDecider?.goal.ours) {
        // The last time they were that far behind, not the first: a 4-4 from
        // 2-4 after 53 minutes is not "two down after 4 minutes".
        const at = [...f.goals].reverse().find((g) => g.theirs - g.mine === down.by)!;
        return [`${Num(down.by)} down after ${mins(at)}, and ${leveller ? `${leveller} levels it` : "level"} ${whenIn(last)}. That's character.`];
      }
      return [
        `${Num(down.by)} down after ${mins(down.at)}, and they still got back to ${score(f.gf, f.ga)}. That's character.`,
        `${Num(down.by)} down after ${mins(down.at)} and still got a ${score(f.gf, f.ga)}. Never gave up.`,
      ];
    },
  },
  {
    id: "draw_blown_lead", state: "draw",
    say: (f) => {
      if (f.finish.situation !== "draw_blown_lead_big") return null;
      const { up, last } = f;
      if (!up || !last) {
        return [`${Num(f.finish.maxLead)} up at half-time, and it finished ${score(f.gf, f.ga)}. That should have been won.`];
      }
      if (f.finish.lateDecider && !f.finish.lateDecider.goal.ours) {
        const at = [...f.goals].reverse().find((g) => g.mine - g.theirs === up.by)!;
        return [`${score(at.mine, at.theirs)} up after ${mins(at)}, and pegged back to ${score(f.gf, f.ga)} ${whenIn(last)}. Should have been won.`];
      }
      return [
        `${Num(up.by)} up after ${mins(up.at)}, and it finished ${score(f.gf, f.ga)}. That should have been won.`,
        `${Num(up.by)} up after ${mins(up.at)} and only a ${score(f.gf, f.ga)}. Two points thrown away.`,
      ];
    },
  },
  {
    id: "draw_late", state: "draw", needsGoals: true,
    say: (f) => {
      const s = f.finish.situation;
      if (s !== "draw_late_for" && s !== "draw_late_against") return null;
      const g = f.finish.lateDecider!.goal;
      const w = f.who(g);
      return g.ours
        ? [`${w ? `${w} levels it` : "Level"} ${whenIn(g)}. Feels like a win, that.`, `${w ? `${w} with the equaliser` : "The equaliser comes"} ${whenIn(g)}. That point feels like a win.`]
        : w
        ? [`${w} equalises for ${f.opp} ${whenIn(g)}. That one stings.`, `Pegged back ${whenIn(g)} by ${w}. Two points gone right at the end.`]
        : [`Pegged back ${whenIn(g)} by ${f.opp}. That one stings.`];
    },
  },
  {
    id: "draw_ten_men", state: "draw",
    say: (f) => {
      const r = f.mine.red ?? 0;
      if (r < 1 || typeof f.ctx.redBy?.mine !== "number") return null;
      return [`Down to ${men(r).toLowerCase()} and still got a ${score(f.gf, f.ga)} with ${f.opp}. Good point, that.`, `${men(r)} for a chunk of it and they still took a point off ${f.opp}.`];
    },
  },
  {
    id: "draw_goal_fest", state: "draw", needsGoals: true,
    say: (f) => {
      if (f.gf < 3) return null;
      return [`${score(f.gf, f.ga)} with ${f.opp}, ${numberWord(f.gf * 2)} goals. Brilliant to watch, awful to defend.`];
    },
  },
  {
    id: "draw_top_side", state: "draw",
    say: (f) => {
      const t = table(f);
      if (!t || t.theirs > 4 || t.mine <= t.theirs) return null;
      const where = position(t.theirs);
      return f.ctx.venue === "away"
        ? [`A point away at ${f.opp}, and they started the day ${where}. I'll take that.`, `${score(f.gf, f.ga)} away at ${f.opp}, who were ${where} before kickoff. Decent point.`]
        : [`Held ${f.opp}, who started the day ${where}. Decent point.`, `${score(f.gf, f.ga)} with ${f.opp}, and they were ${where} before kickoff. Fair enough.`];
    },
  },
  {
    id: "draw_lower_side", state: "draw",
    say: (f) => {
      const t = table(f);
      if (!t || t.theirs - t.mine < 8) return null;
      return [
        `Only a draw with ${f.opp}, who were ${ordinal(t.theirs)} before kickoff. Two points dropped.`,
        `${score(f.gf, f.ga)} with ${f.opp}, and they started the day ${ordinal(t.theirs)}. Should be beating them.`,
      ];
    },
  },
  {
    id: "draw_goalless_dominant", state: "draw",
    say: (f) => {
      const s = shotsOf(f);
      if (f.gf !== 0 || !s || s.a - s.b < 8) return null;
      const saves = f.theirs.saves ?? 0;
      return saves >= 5
        ? [`${s.a} shots to ${s.b} and still 0-0. ${poss(f.opp)} keeper made ${saves} saves.`]
        : [`${s.a} shots to ${s.b} and still 0-0. Should have won that.`, `${s.a} shots to ${poss(f.opp)} ${s.b}, and nothing to show for it. Two points dropped.`];
    },
  },
  {
    id: "draw_goalless_held_out", state: "draw",
    say: (f) => {
      const s = shotsOf(f);
      const saves = f.mine.saves ?? 0;
      if (f.gf !== 0) return null;
      if (s && s.b - s.a >= 8) {
        return saves >= 4
          ? [`${f.opp} had ${s.b} shots and the keeper made ${saves} saves. Point earned, that.`]
          : [`${f.opp} had ${s.b} shots to their ${s.a} and couldn't score. Good point.`];
      }
      return saves >= 5 ? [`${saves} saves from the keeper to keep ${f.opp} out. Point earned.`] : null;
    },
  },
  {
    id: "draw_run", state: "draw",
    say: (f) => {
      const unbeaten = headRun(f.ctx.form, notL);
      if (unbeaten !== null && unbeaten >= 3) {
        return [
          `${score(f.gf, f.ga)} with ${f.opp}, and that's ${numberWord(unbeaten + 1)} unbeaten now. Hard to beat at the moment.`,
          `${Num(unbeaten + 1)} games unbeaten now, ${f.opp} included. Tough team to beat.`,
        ];
      }
      const winless = headRun(f.ctx.form, notW);
      if (winless !== null && winless >= 3) {
        return [`${score(f.gf, f.ga)} with ${f.opp}, and that's ${numberWord(winless + 1)} without a win now. Need a result soon.`];
      }
      return null;
    },
  },
  {
    id: "draw_goalless_quiet", state: "draw",
    say: (f) => {
      if (f.gf !== 0 || f.mine.onTarget === undefined || f.theirs.onTarget === undefined) return null;
      const n = f.mine.onTarget + f.theirs.onTarget;
      if (n > 3) return null;
      const shots = n === 0 ? "Not one shot on target" : `${Num(n)} shot${n === 1 ? "" : "s"} on target`;
      return [`${shots} between them and ${f.opp} all game. Not one for the highlights.`];
    },
  },
  {
    // They led, and the last goal of the game was the leveller.
    id: "draw_pegged_back", state: "draw", needsGoals: true,
    say: (f) => {
      const { last } = f;
      if (!last || last.ours || f.goals.length < 2) return null;
      const lead = f.goals[f.goals.length - 2];
      const w = lead.ours && lead.mine === lead.theirs + 1 ? f.who(lead) : null;
      const ahead = lead.mine === 1 ? "ahead" : `${score(lead.mine, lead.theirs)} up`;
      return w
        ? [
          `${w} put them ${ahead}, but ${f.opp} levelled ${whenIn(last)}. Should've pushed on.`,
          `${w} put them ${ahead}, then ${f.opp} were level ${whenIn(last)}. Points dropped.`,
        ]
        : [`${f.opp} levelled ${whenIn(last)} and that was that, ${score(f.gf, f.ga)}. Points dropped.`];
    },
  },
  {
    // They were behind, and the last goal of the game was theirs to level it.
    id: "draw_levelled", state: "draw", needsGoals: true,
    say: (f) => {
      const { last } = f;
      if (!last?.ours) return null;
      const w = f.who(last);
      const left = 90 - minute(last);
      const by = w ? `${w} levelled` : "levelled";
      const behind = last.mine === 1 ? `Went behind to ${f.opp}` : `${score(last.mine - 1, last.theirs)} down to ${f.opp}`;
      return left <= 15
        ? [`${behind}, and ${by} with ${numberWord(left)} minutes left. Good point.`]
        : [`${behind}, and ${by} ${whenIn(last)}. Fair point.`];
    },
  },
  {
    id: "draw_goalless", state: "draw", needsGoals: true,
    say: (f) => {
      if (f.gf !== 0) return null;
      return f.ctx.venue === "away"
        ? [`0-0 away at ${f.opp}, and a clean sheet to go with the point.`]
        : [`0-0 at home to ${f.opp}. A clean sheet, but no goal to win it.`];
    },
  },

  // ── Defeats ───────────────────────────────────────────────────────────────
  {
    id: "loss_blown_lead", state: "loss",
    say: (f) => {
      if (f.finish.situation !== "loss_blown_lead_big") return null;
      const { up } = f;
      if (!up) return [`${Num(f.finish.maxLead)} up at half-time, and still lost ${score(f.gf, f.ga)}. That's going to sting.`];
      return [
        `${Num(up.by)} up after ${mins(up.at)}, and still lost ${score(f.gf, f.ga)}. That's going to sting.`,
        `${Num(up.by)} up after ${mins(up.at)} and lost ${score(f.ga, f.gf)} to ${f.opp}. Hard to explain that one.`,
      ];
    },
  },
  {
    id: "loss_late", state: "loss", needsGoals: true,
    say: (f) => {
      const d = f.deciding;
      // The deciding goal is not always from level (0-1, 0-2 at 87', 1-2).
      if (f.finish.situation !== "loss_late" || !d || d.mine !== d.theirs - 1) return null;
      const w = f.who(d);
      return w
        ? [`Level until ${w} won it for ${f.opp} ${whenIn(d)}. Cruel.`, `Level until ${whenIn(d).replace(/^in /, "")}, then ${w} wins it for ${f.opp}. Cruel.`]
        : [`Level until ${whenIn(d).replace(/^in /, "")}, then ${f.opp} win it. Cruel.`];
    },
  },
  {
    id: "loss_gone_by_ht", state: "loss",
    say: (f) => {
      const ht = f.v.ht;
      if (!ht || ht.theirs - ht.mine < 3) return null;
      return [`${score(ht.theirs, ht.mine)} down at half-time to ${f.opp}. Game over by the break.`];
    },
  },
  {
    id: "loss_ten_men", state: "loss", needsGoals: true,
    say: (f) => {
      const r = f.mine.red ?? 0;
      if (r < 1 || !redBefore(f.ctx.redBy?.mine, f.deciding)) return null;
      return [`Down to ${men(r).toLowerCase()}, and ${f.opp} won it after that. Hard ask.`];
    },
  },
  {
    id: "loss_hat_trick_against", state: "loss", needsGoals: true,
    say: (f) => {
      const b = brace(f.against, f.info);
      if (!b || b.count < 3) return null;
      return [`${b.name} ${scores(b.count)} for ${f.opp}. That's the story of it.`];
    },
  },
  {
    id: "loss_to_bottom", state: "loss",
    say: (f) => {
      const t = table(f);
      if (!t || t.theirs < t.size - 2 || t.mine >= t.theirs) return null;
      return t.theirs === t.size
        ? [`Lost to ${f.opp}, and they were bottom before kickoff. Not good enough.`]
        : [`Lost to ${f.opp}, who were in the bottom three before kickoff. Not good enough.`, `Beaten by ${f.opp}, and they started the day ${ordinal(t.theirs)}. Bad one, that.`];
    },
  },
  {
    id: "loss_dominated", state: "loss",
    say: (f) => {
      const s = shotsOf(f);
      const saves = f.theirs.saves ?? 0;
      if (s && s.a - s.b >= 8) {
        return saves >= 5
          ? [`${s.a} shots to ${s.b} and still lost. ${poss(f.opp)} keeper made ${saves} saves.`]
          : [`${s.a} shots to ${s.b} and still lost. One of those nights.`, `${s.a} shots to ${poss(f.opp)} ${s.b}, and nothing to show for it.`];
      }
      const x = xgGap(f);
      if (x && x.gap >= 1) return [`They had ${x.a} expected goals to ${poss(f.opp)} ${x.b} and still lost. Should've won that.`];
      return null;
    },
  },
  {
    id: "loss_run", state: "loss",
    say: (f) => {
      const lost = headRun(f.ctx.form, isL);
      if (lost !== null && lost >= 2) return [`Lost to ${f.opp}, and that's ${numberWord(lost + 1)} defeats in a row now. Worrying.`];
      const winless = headRun(f.ctx.form, notW);
      if (winless !== null && winless >= 3) return [`Beaten by ${f.opp}. ${Num(winless + 1)} games without a win now. Something has to change.`];
      return null;
    },
  },
  {
    id: "loss_late_consolation", state: "loss", needsGoals: true,
    say: (f) => {
      const g = f.last, w = f.who(g);
      if (!g?.ours || !w || minute(g) < 80 || f.ga - f.gf !== 1) return null;
      return [`${w} pulled one back ${whenIn(g)}, but it came too late.`, `${w} made it ${score(g.mine, g.theirs)} ${whenIn(g)}, but there wasn't time for another.`];
    },
  },
  {
    id: "loss_brace_against", state: "loss", needsGoals: true,
    say: (f) => {
      const b = brace(f.against, f.info);
      if (!b) return null;
      return b.count >= f.ga - f.gf
        ? [`${b.name} scored twice for ${f.opp}. That was the difference.`]
        : [`Lost ${score(f.ga, f.gf)}, with ${b.name} scoring twice for ${f.opp}.`];
    },
  },
  {
    id: "loss_penalty_decider", state: "loss", needsGoals: true,
    say: (f) => {
      const d = f.deciding, w = f.who(d);
      if (!d?.isPenalty || !w) return null;
      return [`A penalty from ${w} decided it for ${f.opp}. Settled from the spot.`, `Lost ${score(f.ga, f.gf)} to ${f.opp}, and it was ${poss(w)} penalty that did it.`];
    },
  },
  {
    id: "loss_own_goal_decider", state: "loss", needsGoals: true,
    say: (f) => f.deciding?.isOwnGoal ? [`Lost ${score(f.ga, f.gf)} to ${f.opp}, and the winner was an own goal. Horrible way to lose one.`] : null,
  },
  {
    id: "loss_early_goal", state: "loss", needsGoals: true,
    say: (f) => {
      const g = f.first;
      if (f.gf !== 0 || f.ga !== 1 || !g || minute(g) > 15) return null;
      const w = f.who(g);
      const who = w ? `${w} for ${f.opp}` : g.isOwnGoal ? "an own goal" : `${f.opp} scoring`;
      return [`One goal in it, ${who} after ${mins(g)}. Never found a way back.`];
    },
  },
  {
    id: "loss_heavy", state: "loss", needsGoals: true,
    say: (f) => {
      if (f.ga - f.gf < 3) return null;
      const ht = f.v.ht;
      if (ht && ht.theirs - ht.mine >= 2) return [`${f.opp} were ${score(ht.theirs, ht.mine)} up at half-time. One to forget.`];
      const g = f.against[0], w = f.who(g);
      return w ? [`${w} opened it for ${f.opp} ${whenIn(g)}, and it got worse from there.`] : null;
    },
  },
  {
    id: "loss_to_top_side", state: "loss",
    say: (f) => {
      const t = table(f);
      if (!t || t.theirs > 3 || t.mine <= t.theirs) return null;
      return [`Lost to ${f.opp}, who were ${position(t.theirs)} before kickoff. No shame in that.`];
    },
  },
  {
    id: "loss_winner_from_level", state: "loss", needsGoals: true,
    say: (f) => {
      const d = f.deciding, w = f.who(d);
      if (!d || !w || d.mine !== d.theirs - 1) return null;
      if (d.mine === 0) return minute(d) >= 60 ? [`Goalless until ${w} scored for ${f.opp} ${whenIn(d)}. Frustrating.`] : null;
      return [`Level at ${score(d.mine, d.mine)} until ${w} scored for ${f.opp} ${whenIn(d)}.`];
    },
  },
  {
    id: "loss_never_level", state: "loss", needsGoals: true,
    say: (f) => {
      const g = f.first;
      if (!g || g.ours || f.goals.some((x) => x.mine >= x.theirs)) return null;
      const w = f.who(g);
      return [`${w ? `${w} scored for ${f.opp}` : `${f.opp} went ahead`} ${whenIn(g)}, and it was never level again.`];
    },
  },
];

/// FNV-1a: a stable small hash, so the variant is the same on every run.
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// ─── Context from what match-watcher already holds ───────────────────────────

/// The minute by which a side's first red card is known to have happened,
/// from the live snapshots (30', HT, 70'): the earliest that counted one.
export function redKnownBy(snapshots: Record<string, unknown> | null | undefined, side: "home" | "away"): number | null {
  for (const moment of ["30", "ht", "70"]) {
    const s = snapshots?.[moment] as { elapsed?: unknown; home?: SideStats | null; away?: SideStats | null } | undefined;
    if ((s?.[side]?.red ?? 0) >= 1 && typeof s?.elapsed === "number") return s.elapsed;
  }
  return null;
}

const FINISHED = new Set(["FT", "AET"]);

/// W/D/L before `kickoff`, newest first, from an API-Football /fixtures?last=
/// payload (raw_fetch_logs api_football_fixtures_last). Friendlies are left
/// out; a shootout or anything not finished is "?", because a run that runs
/// into one has no exact length.
export function formBefore(response: unknown, teamApiId: number, kickoff: string): string {
  if (!Array.isArray(response)) return "";
  const k = Date.parse(kickoff);
  // deno-lint-ignore no-explicit-any
  return (response as any[])
    .filter((m) => {
      if (isFriendly(m)) return false;
      const at = Date.parse(m?.fixture?.date ?? "");
      return Number.isFinite(at) && at < k;
    })
    .sort((a, b) => Date.parse(b.fixture.date) - Date.parse(a.fixture.date))
    .map((m) => {
      const home = m?.teams?.home?.id === teamApiId, away = m?.teams?.away?.id === teamApiId;
      const hg = m?.goals?.home, ag = m?.goals?.away;
      if ((!home && !away) || !FINISHED.has(m?.fixture?.status?.short) || typeof hg !== "number" || typeof ag !== "number") return "?";
      const [mine, theirs] = home ? [hg, ag] : [ag, hg];
      return mine > theirs ? "W" : mine < theirs ? "L" : "D";
    })
    .join("");
}

export interface StandingRow {
  apiId: number;
  points: number;
  gd: number;
  gf: number;
}

/// Positions after applying (`sign` 1) or taking back (`sign` -1) results on
/// a standings snapshot. A club level with a neighbour on points, goal
/// difference and goals scored gets null: head-to-head decides that, and we
/// do not hold it. Null for everyone when a result names a club not in the
/// table.
export function rankAfter(
  rows: readonly StandingRow[],
  results: ReadonlyArray<{ home: number; away: number; hg: number; ag: number }>,
  sign: 1 | -1 = 1,
): Map<number, number | null> | null {
  const t = new Map(rows.map((r) => [r.apiId, { ...r }]));
  for (const r of results) {
    const h = t.get(r.home), a = t.get(r.away);
    if (!h || !a) return null;
    h.gf += sign * r.hg; a.gf += sign * r.ag;
    h.gd += sign * (r.hg - r.ag); a.gd += sign * (r.ag - r.hg);
    if (r.hg > r.ag) h.points += sign * 3;
    else if (r.ag > r.hg) a.points += sign * 3;
    else { h.points += sign; a.points += sign; }
  }
  const sorted = [...t.values()].sort((x, y) => y.points - x.points || y.gd - x.gd || y.gf - x.gf);
  const same = (x?: StandingRow, y?: StandingRow) => !!x && !!y && x.points === y.points && x.gd === y.gd && x.gf === y.gf;
  return new Map(sorted.map((r, i) => [r.apiId, same(sorted[i - 1], r) || same(r, sorted[i + 1]) ? null : i + 1]));
}

const FINISHED_ANY = new Set(["FT", "AET", "PEN"]);
const NOT_PLAYED = new Set(["PST", "CANC", "ABD"]);

/// League positions before kickoff for each of our sides, from the fetcher's
/// Premier League standings logs (newest first, all before kickoff) and the
/// league games of the 51 hours before (match_status_state, this one left
/// out, teams as API ids). The snapshot used is the newest taken four hours
/// clear of every league kickoff (the game is over and the feed, which can
/// lag, has had two hours to count it), with every result after it applied.
/// Null when a league game kicked off under 2h30 before ours (it may still
/// have been on, so "before kickoff" is moving), or anything is missing.
export function preKickoffTable(
  logs: ReadonlyArray<{ fetched_at: string; data: unknown }>,
  games: ReadonlyArray<{ kickoff: string; status: string; home: number; away: number; hg: number | null; ag: number | null }>,
  kickoff: string,
  sides: ReadonlyArray<{ apiId: number; oppApiId: number }>,
): Map<number, { mine: number | null; theirs: number | null; size: number; played: number }> | null {
  const k = Date.parse(kickoff);
  const kicks = games.map((g) => ({ ...g, at: Date.parse(g.kickoff) })).filter((g) => g.at < k);
  if (kicks.some((g) => g.at > k - 150 * 60_000)) return null;
  const snap = logs.find((l) => {
    const at = Date.parse(l.fetched_at);
    return at < k && !kicks.some((g) => g.at <= at && at - g.at < 4 * 3600_000);
  });
  // deno-lint-ignore no-explicit-any
  const league = (snap?.data as any)?.response?.[0]?.league;
  // deno-lint-ignore no-explicit-any
  const table = league?.standings?.[0] as Array<Record<string, any>> | undefined;
  if (!snap || league?.id !== 39 || !Array.isArray(table) || table.length === 0) return null;
  const at = Date.parse(snap.fetched_at);
  const since = kicks.filter((g) => g.at > at);
  if (since.some((g) => !FINISHED_ANY.has(g.status) && !NOT_PLAYED.has(g.status))) return null;
  const results = since.filter((g) => FINISHED_ANY.has(g.status) && typeof g.hg === "number" && typeof g.ag === "number")
    .map((g) => ({ home: g.home, away: g.away, hg: g.hg!, ag: g.ag! }));
  const ranks = rankAfter(
    table.map((r) => ({ apiId: r.team?.id, points: r.points, gd: r.goalsDiff, gf: r.all?.goals?.for ?? 0 })),
    results,
  );
  if (!ranks) return null;
  const out = new Map<number, { mine: number | null; theirs: number | null; size: number; played: number }>();
  for (const s of sides) {
    const played = table.find((r) => r.team?.id === s.apiId)?.all?.played;
    if (typeof played !== "number") continue;
    out.set(s.apiId, {
      mine: ranks.get(s.apiId) ?? null, theirs: ranks.get(s.oppApiId) ?? null, size: table.length,
      played: played + results.filter((r) => r.home === s.apiId || r.away === s.apiId).length,
    });
  }
  return out;
}
