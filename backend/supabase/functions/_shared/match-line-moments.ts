// _shared/match-line-moments.ts — what just happened, for the match line: a
// goal, a red card, the last ten minutes, a stop or extra time. The bar for a
// line, and how one is chosen, is at the top of match-line.ts.

import { type SideGoal, spokenName } from "./last-match.ts";
import { type PreSayContext, run } from "./pre-say-lines.ts";
import { numberWord } from "./stakes-templates.ts";

/// How long a goal or a red card is the thing to talk about.
const FRESH_MINUTES = 12;
const LATE_MINUTE = 80;

export interface MatchNow {
  /// "<fixture id>:<team id>"
  seed: string;
  /// The feed's status; a level full time held for extra time is "BT".
  status: string;
  elapsed: number | null;
  team: string;
  opp: string;
  mine: number;
  theirs: number;
  /// Every goal in order (sideGoals), ours marked. Used only when it adds up
  /// to the score: a lagging feed must not name the wrong scorer.
  goals: readonly SideGoal[];
  /// Red cards, by side, with the minute.
  reds: ReadonlyArray<{ ours: boolean; minute: number | null }>;
  /// The tie is over two games.
  twoLegs?: boolean;
  /// A draw is a result here (league, or a European league phase).
  draws?: boolean;
  /// The club page's facts for this fixture, or null.
  facts: PreSayContext | null;
}

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const pts = (n: number) => n === 1 ? "a point" : `${numberWord(n)} points`;

/// The scorer as she would say him. A legal name of four words that the
/// league's list did not shorten is left out rather than guessed at.
export function who(g: SideGoal): string | null {
  if (g.isOwnGoal || !g.player || g.player.trim().split(/\s+/).length > 3) return null;
  return spokenName(g, new Map());
}

/// Minutes into the match; in extra time, as if it were the last half hour of
/// ninety, so "not long left" means the same thing.
export function gameMinute(s: MatchNow): number {
  return minuteOf(s) - (s.status === "ET" || s.status === "BT" ? 35 : 0);
}

export function minuteOf(s: MatchNow): number {
  return s.elapsed ?? (s.status === "HT" ? 45 : s.status === "1H" ? 0 : s.status === "2H" ? 46 : 90);
}

/// Goals that add up to the score, else none.
export function trusted(s: MatchNow): readonly SideGoal[] {
  const last = s.goals[s.goals.length - 1];
  return last && last.mine === s.mine && last.theirs === s.theirs ? s.goals : [];
}

export type Lines = Array<[boolean, string]>;
export const holding = (l: Lines): string[] => l.filter(([ok]) => ok).map(([, line]) => line);

/// The goal that just went in, read against the match so far. The first that
/// holds is the line, so the order is the priority.
export function goalLines(s: MatchNow, goals: readonly SideGoal[]): string[] {
  const g = goals[goals.length - 1], min = gameMinute(s);
  if (!g || minuteOf(s) - Math.floor(g.minute) > FRESH_MINUTES) return [];
  const { team, opp } = s, c = s.facts;
  const lead = s.mine - s.theirs, name = who(g);
  const before = goals.slice(0, -1), prev = before[before.length - 1];
  const his = name ? goals.filter((x) => !x.isOwnGoal && x.ours === g.ours && x.player === g.player) : [];
  const wasBehind = before.some((x) => x.mine < x.theirs), wasAhead = before.some((x) => x.mine > x.theirs);
  const reply = !!prev && prev.ours !== g.ours && g.minute - prev.minute <= 4;
  const beforeBreak = Math.floor(g.minute) >= 43 && Math.floor(g.minute) <= 45 && s.status !== "2H";
  const one = !s.twoLegs, first = s.status === "1H", at = Math.floor(g.minute);
  const calm = minuteOf(s) - at <= 6 && !(at <= 45 && s.status === "2H") && s.status !== "HT" && min < 70;
  if (g.ours) {
    const blanks = run(c?.results ?? [], (r) => r.scored === 0);
    return holding([
      [his.length === 3, `${name}'s taking the match ball home.`],
      [his.length === 2, `${name} has two now. Just keep giving him the ball.`],
      [reply && lead >= -1, `Straight back at them. Best time to score.`],
      [s.mine === 1 && blanks >= 2 && lead >= 0, `First goal in ${numberWord(blanks + 1)} games. That's a weight off.`],
      [lead === 1 && min >= 85 && one, `Take it to the corner. Boring is fine now.`],
      [lead === 1 && min >= 75 && one, `No silly free kicks now. That's how you throw this away.`],
      [beforeBreak && (lead === 0 || lead === 1), `Right before half-time. That changes the whole team talk.`],
      [g.isOwnGoal && lead >= 0, `Own goal, who cares. They all count.`],
      [g.isPenalty && lead >= 0, `I hate penalties. Even when they go in.`],
      [lead === 0 && min >= 55 && one, `${name ? `${name} gets ${team} level` : `${team} are level`}. Now go and win it.`],
      [lead === 0, `Level. Now don't give it straight back.`],
      [lead === 1 && wasBehind, `${team} were losing. Now don't you dare sit back.`],
      [lead === 1 && at <= 15, `Good start, but there's a long way to go. Don't sit on it.`],
      [lead === 1 && min >= 55 && one, `${opp} have to come out now. There'll be space behind them.`],
      [lead === 1, `${name ? `${name} puts ${team}` : `${team} are`} ahead. Now don't sit back on it.`],
      [s.twoLegs === true && lead > 1, `Every goal counts over two games. Go and get another.`],
      [lead === 2 && at >= 20 && first, `Get a third before half-time and I'll relax.`],
      [lead === 2 && min >= 60 && min < 80, `${opp} have to leave gaps now. There's another goal in this.`],
      [lead === 2 && min < 80, `I never relax at two up.`],
      [lead > 2 && min < 60 && !!s.draws, `Keep going. Goal difference counts in May.`],
      [lead > 2 && min >= 60 && min <= 80, `Take the big names off now. Save their legs for the next one.`],
      [lead > 2 && min > 80, `Nobody get injured now.`],
      [lead === -1 && one, `${opp} will be nervous now. Go straight back at them.`],
      [lead === -2 && one, min < 75 ? `One more and ${opp} start to wobble.` : `One more and this gets interesting.`],
      [lead < -2 && one, `At least that's something. Don't stop now.`],
    ]);
  }
  const sheets = run(c?.results ?? [], (r) => r.conceded === 0);
  const star = !!c?.scorer && c.scorer.goals >= 5 && name === c.scorer.name;
  return holding([
    [his.length === 3, `Three for ${name}. Sometimes you just hold your hands up.`],
    [his.length === 2 && !his.some((x) => x.isPenalty), `${name} has two. Why is nobody marking him?`],
    [reply, `${team} had only just scored. You can't switch off after a goal.`],
    [star && his.length === 1, `Of course it's ${name}. He had ${numberWord(c?.scorer?.goals ?? 0)} in the league before today.`],
    [s.theirs === 1 && sheets >= 3, `First goal they've let in for ${numberWord(sheets)} games. Had to happen eventually.`],
    [beforeBreak && lead <= 0, `Right before half-time as well. Worst time to let one in.`],
    [g.isOwnGoal, `Someone get an arm round him. He'll be desperate to fix that.`],
    [lead === 0 && min >= 80 && one, `Don't go and lose it now.`],
    [lead === -1 && wasAhead && one, `From winning to losing. Someone needs to get hold of this.`],
    [g.isPenalty && lead < 0 && min < 60, `Forget the penalty. There's loads of time left.`],
    [lead === -1 && at <= 15, `If you're going to let one in, do it now, not in the 85th.`],
    [lead === -1 && min >= 70 && one, `One goal, that's all ${team} need. Just get it in the box.`],
    [calm && (lead === 0 || lead === -1 || (lead === -2 && at < 25)), `Calm it down for five minutes. Don't let them get another.`],
    [lead < -1 && first && at >= 25, `Just get to half-time without another one. Then sort it out.`],
    [lead === -2 && s.status === "2H" && min <= 60 && one, `Two down. I'd make a change now, not on 70 minutes.`],
    [lead === -2 && s.status === "2H" && min < 80 && one, `Two down. Get one back and ${opp} will panic.`],
    [lead < -2 && s.status === "2H" && min < 60 && one, `I'd change three of them right now.`],
    [lead < -2 && min >= 60 && min <= 80 && one, `This one's gone. Give some of the subs a proper run.`],
    [lead === 1 && one, `Don't start defending on the edge of your own box now.`],
    [lead > 1, `Sloppy, that. The manager won't like it.`],
  ]);
}

/// Eleven against ten. Nothing when both sides have lost a man.
export function redLines(s: MatchNow, freshOnly: boolean): string[] {
  const ours = s.reds.filter((r) => r.ours).length, theirs = s.reds.length - ours, min = gameMinute(s);
  if (ours + theirs !== 1) return [];
  const at = s.reds[0].minute;
  if (freshOnly && (at === null || minuteOf(s) - at > FRESH_MINUTES)) return [];
  const { opp } = s, lead = s.mine - s.theirs, one = !s.twoLegs;
  return holding(theirs
    ? [
      [lead > 0, `Keep the ball and let ${opp} run. Ten men get tired.`],
      [lead === 0, `Ten men will just sit in. Get it wide and be patient.`],
      [lead < 0 && (min < 75 || !one), `Make ${opp} run. Ten men get tired.`],
    ]
    : [
      [lead === 0 && min >= 60 && !!s.draws, `I'd take the point from here with ten men.`],
      [lead >= 0 || !one, `One up front and everyone else back now.`],
      [lead === -1, `Still only one down. Stay in it and win a set piece.`],
      [lead < -1, `Damage limitation now, isn't it.`],
    ]).slice(0, 1);
}

/// The last ten minutes; nothing before them.
export function lateLines(s: MatchNow): string[] {
  const { team, opp } = s, lead = s.mine - s.theirs, min = gameMinute(s);
  if (min < LATE_MINUTE || s.status === "HT") return [];
  if (s.twoLegs) return [];
  return holding([
    [lead >= 2 && min >= 85 && !!s.facts?.derby && s.facts.league, `Your group chat's going to be unbearable tonight.`],
    [lead === 1 && min >= 85, `Take it to the corner. Boring is fine now.`],
    [lead === 1, `No silly free kicks now. That's how you throw this away.`],
    [lead === -1 && min >= 85, `Get the big lads up for every corner now.`],
    [lead === -1, `One goal, that's all ${team} need. Just get it in the box.`],
    [lead === 0 && !s.draws, `This has got penalties written all over it.`],
    [lead === 0, s.mine === 0 ? `Still no goals. Somebody just has to have a go.` : `Somebody just has to have a go now.`],
    [lead === 2, `Just keep the ball now. Nobody needs to be a hero.`],
    [lead === -2 && min <= 88, `Get one and the last few minutes are horrible for ${opp}.`],
    [lead > 2, `Nobody get injured now.`],
    [lead === -2, `Might as well throw everyone forward now.`],
    [lead < -2, `Damage limitation now, isn't it.`],
  ]);
}

export function specialLines(s: MatchNow): string[] | null {
  const level = s.mine === s.theirs;
  switch (s.status) {
    case "INT":
    case "SUSP":
      return [`Stoppages kill the rhythm. The restart's always dangerous.`];
    case "P":
      return [`Penalties. I can't watch.`];
    case "BT":
      if (level) return [`Still level. I'm too nervous for this.`];
      break;
    case "ET":
      if (level) return [`Extra time. Everyone's tired, so one mistake decides it.`];
  }
  return null;
}
