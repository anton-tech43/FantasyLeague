// _shared/match-line.ts — the line under the score that is always there.
//
// The Live Activity's note is the live take (match-take.ts) when the match
// statistics stand out. Mostly they do not, and a goal clears it. This fills
// every gap from what we hold: the score, who scored and when, red cards, and
// the facts the club page froze at kickoff (next_fixture.say_facts). Pure and
// deterministic, no model call, no I/O. A goal or red card first, then the
// last ten minutes (both match-line-moments.ts), then one line per stretch of
// the match: the facts read against the score, a reserve line when those have
// all been said.
//
// THE BAR (Anton, 2026-12-25: "why say it's a derby, he knows that"). She says
// this out loud to a man who has followed the club for twenty years and is
// watching the same game. Every line has to pass:
//  1. On the screen, or known before kickoff, is not a line. It needs a
//     consequence or an opinion.
//  2. The opinion follows from the fact. If it fits another fact, cut it.
//  3. Never celebrate early.
//  4. Behind: a fix, a groan or hope. No recap, no joke at the club's expense.
//  5. Say what you would do, or ask him something he would enjoy answering.
//  6. Tactics need the right minute; table lines need a small gap.
//  7. Only what the data shows: not how they play, who is on the pitch, or
//     how long a run really is (form holds five games, results ten).
//  8. A pub voice. If a commentator or a poster would say it, cut it.
// "As it stands" is only between the two clubs playing. A tie over two legs
// never says what the score means: this game is not the whole of it.

import { ordinal } from "./last-match.ts";
import { cap, goalLines, holding, lateLines, type Lines, type MatchNow, minuteOf, pts, redLines, specialLines, trusted } from "./match-line-moments.ts";
import { count, MONTHS, placed, run } from "./pre-say-lines.ts";
import { hash } from "./say-lines.ts";
import { numberWord } from "./stakes-templates.ts";

export type { MatchNow } from "./match-line-moments.ts";

/// Two lines at 12 pt on the narrowest phone, both on the Lock Screen and in
/// the expanded island.
export const MAX_MATCH_LINE = 75;
/// The oldest game a run of meetings may reach back to.
const RUN_DAYS = 3 * 365;
/// One line per stretch, from these minutes (half-time is its own).
const FIRST_HALF = [0, 6, 18, 30], SECOND_HALF = [46, 53, 61, 70], EXTRA_TIME = [91, 98, 106];

/// The facts frozen at kickoff, read against the score now: one entry per fact.
function factLines(s: MatchNow, min: number): string[] {
  const c = s.facts;
  if (!c || s.status === "ET" || s.status === "BT") return [];
  const { team, opp } = s, lead = s.mine - s.theirs;
  const up = lead > 0, down = lead < 0, level = lead === 0, early = level && s.mine === 0 && min < 30;
  const home = c.venue === "home", results = c.results ?? [], one = !s.twoLegs;
  // With ten men a draw is a good day, whatever the table says.
  const ten = s.reds.some((r) => r.ours);
  // One view of a draw at a time: what makes it too little, or enough.
  const h = c.h2h ?? [], day = (i: number) => (Date.parse(c.kickoff ?? "") - Date.parse(h[i]?.date ?? "")) / 86_400_000;
  const won = run(h, (m) => m.mine > m.theirs), lost = run(h, (m) => m.mine < m.theirs);
  const recent = Math.min(Math.max(won, lost), h.filter((_, i) => day(i) <= RUN_DAYS).length);
  const drawn = results.filter((r) => r.result === "D").length;
  const tooLittle = (c.league && count(c.myForm, "W") === 0) || (count(c.myForm, "D") ?? 0) >= 3 || drawn >= 5 || (won >= 3 && recent >= 3);
  const out: string[] = [];
  /// The first that holds: one fact is said one way at a time.
  const add = (...l: Lines) => out.push(...holding(l).slice(0, 1));

  // A cup tie: what she would settle for, never what the round is called.
  if (one && c.trophy) {
    add([early, `Finals are hardly ever good games. I'd take an ugly 1-0.`], [level, `Nobody remembers how you won a final. Just win it.`],
      [up && min < 75, `Don't you dare start celebrating yet.`], [down && min >= 60, `Nothing to save anyone for. Get every striker on.`]);
  } else if (one && c.target) {
    add([level && min < 60, `You don't have to play well in a cup tie. Just get through.`],
      [lead >= 3 && min >= 70 && c.target !== "the final", `Who do you want in the next round?`],
      [down && min >= 65, `There's no next week in this one. Get another striker on.`]);
  }
  if (c.derby && c.league) {
    add([level, `Forget the table. I just don't want to lose to ${opp}.`]);
  }

  const t = c.league || c.euro ? placed(c) : null;
  if (t) {
    const d = t.mine.points - t.theirs.points, now = Math.abs(d + (up ? 3 : down ? -3 : 0));
    const a = t.mine.rank, b = t.theirs.rank, rankB = ordinal(b);
    add(
      [early && (d === -1 || d === -2), `Win this and ${team} go above ${opp}. Any win will do.`],
      [early && d === -3, `Win this and ${team} catch ${opp}. Level on points.`],
      [level && (d === -1 || d === -2), `One goal would put ${team} above ${opp} in the table.`],
      [level && !home && !tooLittle && (d === 1 || d === 2), `A draw keeps ${team} above ${opp}. Away, I'd take that.`],
      [level && (home || tooLittle) && (d === 1 || d === 2), `Lose this and ${opp} go above them. Can't have that.`],
      [level && !early && d === 0, `Level here and level on points. One goal splits them.`],
      [level && !ten && (tooLittle || lost < 3 || recent < 3) && min >= 70 && d <= -3 && d >= -6, `A draw's no good if they want to catch ${opp}.`],
      [level && !tooLittle && min >= 60 && !home && d >= 3 && d <= 6, `A draw keeps ${opp} ${pts(d)} off. Away, I'd take it.`],
      [up && d === -3, `Stay like this and ${team} have caught ${opp}.`],
      [up && d < 0 && d > -3, `Stay like this and ${team} jump above ${opp}.`],
      [up && d < -3 && now <= 3, `Win this and ${opp} are just ${pts(now)} away.`],
      [up && d >= 1 && now <= 9 && b - a <= 4, `Win this and it's ${pts(now)} to ${opp}. That's a proper gap.`],
      [down && d === 3, `Lose this and ${opp} are level on points with them. Annoying.`],
      [down && d > 0 && d < 3, `Stay like this and ${opp} go above them. Can't have that.`],
      [down && d > 3 && now <= 3, `Lose this and ${opp} are just ${pts(now)} behind. Too close.`],
    );
    const top = a <= 6 && b - a >= 8, away6 = !home && b <= 6 && a - b >= 8;
    add(
      [early && top, `Nobody remembers beating ${rankB}. Everyone remembers losing to them.`],
      [level && !ten && home && b >= 15 && b - a >= 8 && min >= 60, `You can't be drawing at home to ${rankB}.`],
      [(lead === -1 || lead === -2) && top, `These are the games that cost you in May.`],
      [level && s.mine === 0 && away6 && min < 25, `Nil-nil after half an hour and this crowd gets edgy.`],
      [level && !tooLittle && away6 && min >= 60, `You'd take a point away at ${rankB}, wouldn't you?`],
      [up && a - b >= 8 && min < 75, `${opp} are going to come at them now. This is the hard bit.`],
    );
    add([c.league && early && count(c.myForm, "W") === 4 && a >= 5, `Four wins in five. I'm starting to believe, which is dangerous.`]);
  }

  // A run counts only if all of it is recent: three wins back to 2019 is no habit.
  // The feed gives five meetings, so five may be more.
  const last = recent >= 5 ? "each of the last five" : `the last ${numberWord(recent)}`;
  const m = h[0], month = m && day(0) >= 45 && day(0) <= 330 ? MONTHS[Number(m.date.slice(5, 7)) - 1] : undefined;
  if (won >= 3 && recent >= 3) {
    add([early, `${opp} have lost ${last} of these. They must dread it.`],
      [level && !ten && min >= 60 && !!s.draws, `Won ${last} against ${opp}. A draw would feel like a loss.`],
      [lead >= 2 && min >= 70, `${team} have just got ${opp}'s number, haven't they?`],
      [down, `Won ${last} against ${opp}, and it had to be today.`]);
  } else if (lost >= 3 && recent >= 3) {
    add([early, `Lost ${last} to ${opp}. Proper bogey team.`],
      [level && !tooLittle && min >= 60 && !!t && t.theirs.rank < t.mine.rank, `Lost ${last} to ${opp}. Level isn't bad at all.`],
      [up, `Lost ${last} to ${opp}. Please don't blow this one.`],
      [down, `${opp} again. Proper bogey team.`]);
  } else if (m && month && m.mine !== m.theirs) {
    const score = `${Math.max(m.mine, m.theirs)}-${Math.min(m.mine, m.theirs)}`;
    add([m.mine > m.theirs && early, `Beat ${opp} ${score} in ${month}. Same again would do nicely.`],
      [m.mine < m.theirs && early, `${team} lost ${score} to ${opp} in ${month}. They owe them one.`],
      [m.mine < m.theirs && lead >= 2 && min >= 70, `That's for the ${score} in ${month}.`]);
  }

  if (c.league) {
    const w = count(c.myForm, "W"), draws = count(c.myForm, "D") ?? 0;
    add([w === 0 && early && !results.slice(0, 5).some((r) => r.result === "W"), `I don't care how they play today. Just win one.`],
      [w === 0 && level && !ten && min >= 60, `A draw's no good. They need a league win from somewhere.`],
      [w === 0 && lead === 1 && min >= 45, `No league win in five. Please just hold on to this.`],
      [draws >= 3 && level && !ten && !!results[0] && results[0].result !== "W", `${cap(numberWord(draws))} league draws in the last five. They need to win one of these.`],
      [count(c.myForm, "L") === 0 && !results.slice(0, 5).some((r) => r.result === "L") && lead === -1 && !!t && t.theirs.rank - t.mine.rank >= 5, `Unbeaten in five. Don't let ${opp} be the ones to end it.`]);
    const poor = count(c.oppForm, "W") === 0;
    add([poor && early && !home, `No league win in five for ${opp}. Score first and their fans turn.`],
      [poor && early, `${opp} haven't won in five league games. Go at them.`],
      [poor && level, `Don't be the team that gets ${opp} going again.`],
      [poor && lead >= 2, `${opp} haven't won in five league games. You can see why.`],
      [poor && (lead === -1 || lead === -2), `${opp} hadn't won in five league games. Of course it's today.`]);
  }

  const ground = results.filter((r) => r.venue === c.venue);
  const unbeaten = run(ground, (r) => r.result !== "L"), winless = run(ground, (r) => r.result !== "W");
  const atHome = results.filter((r) => r.venue === "home");
  const groundWins = ground.filter((r) => r.result === "W");
  add([home && unbeaten >= 4 && early, `Nobody's won here in the last ${numberWord(unbeaten)}. ${opp} won't fancy this.`],
    [home && unbeaten >= 4 && lead === -1 && min < 75, `Haven't lost any of the last ${numberWord(unbeaten)} here. There's a goal in them.`],
    [!home && winless >= 3 && early && !!t && t.theirs.rank - t.mine.rank >= 8, `No win in the last ${numberWord(winless)} away. Today's the day to fix that.`],
    [!home && winless >= 3 && early && run(results, (r) => r.conceded > 0) < 5, `No win in the last ${numberWord(winless)} away. Keep it tight and nick one.`],
    [!home && winless >= 4 && lead === 1 && min >= 45, `First away win in ages, if they don't do something daft.`],
    [!home && winless >= 4 && down && ground.slice(0, winless).filter((r) => r.result === "L").length >= 2 && atHome.length >= 3 &&
      atHome.filter((r) => r.result === "L").length <= 1 && atHome.filter((r) => r.result === "W").length >= 2,
      `It's the away games that are killing them. They're fine at home.`],
    [!home && lead === 1 && min >= 60 && ground.length >= 5 && groundWins.length === 1, `Only one win in the last ${numberWord(ground.length)} away. You'd take this ugly.`]);

  // A question where we cannot know the answer: he may be on the bench.
  if (c.league && c.scorer && c.scorer.goals >= 5) add([min === 0, `Is ${c.scorer.name} playing? He's the one I'd worry about.`]);
  const lastOut = results[0];
  if (early && lastOut) {
    add([lastOut.conceded - lastOut.scored >= 2, `After that ${lastOut.conceded}-${lastOut.scored}, I'd just like a clean sheet today.`],
      [lastOut.scored >= 3 && lastOut.result === "W", `They got ${numberWord(lastOut.scored)} last time. Same again, please.`]);
  }

  // Our own goals for and against, all covered games.
  const scoring = run(results, (r) => r.scored > 0), sheets = run(results, (r) => r.conceded === 0), leaky = run(results, (r) => r.conceded > 0);
  add([s.mine === 0 && lead >= -1 && min >= 30 && min <= 75 && scoring >= 5, `${team} have scored in their last ${numberWord(scoring)} games. It'll come.`],
    [s.mine === 1 && s.theirs === 0 && sheets >= 3, `${cap(numberWord(sheets))} clean sheets in a row. One goal might actually be enough.`],
    [early && leaky >= 5, `${team} have conceded in each of the last ${numberWord(leaky)}. They'll need two.`],
    [s.mine === 1 && s.theirs === 0 && min < 80 && leaky >= 5, `They've conceded in each of the last ${numberWord(leaky)}. One won't be enough.`]);
  const wins = results.filter((r) => r.result === "W").slice(0, 3);
  add([level && !ten && !!s.draws && min >= 60 && drawn >= 5, `${cap(numberWord(drawn))} draws in the last ${numberWord(results.length)}. They really don't need another one.`],
    [lead === 1 && min >= 70 && wins.length === 3 && wins.every((r) => r.scored - r.conceded === 1), `Their last three wins were all by one goal. They know how to do this.`]);
  return out;
}

/// What the match itself has become. Needs no facts.
function shapeLines(s: MatchNow, min: number): string[] {
  const { opp } = s, lead = s.mine - s.theirs, one = !s.twoLegs;
  return holding([
    [s.mine >= 2 && s.theirs >= 2 && Math.abs(lead) <= 1, `Great game if you don't support either of them.`],
    [s.status === "HT" && lead === 0 && s.mine === 0, `Nil-nil at half-time. What would you change?`],
    [s.status === "HT" && lead < 0, `If you're the manager, who's coming off?`],
    [s.status === "2H" && lead === 0 && s.mine === 0 && min >= 60 && one, `Still goalless after an hour. One goal probably wins this.`],
    [lead === 1 && s.theirs === 0 && one, `One-nil's never comfortable. I'd want another.`],
    [lead === -1 && one, `Still only one in it. One decent chance, that's all.`],
    [lead === 2 && one, `I never relax at two up.`],
    [lead === -2 && s.status !== "HT" && one, `Two down. Get one back and ${opp} will panic.`],
    [s.twoLegs === true && lead > 0, `Every goal counts over two games. Go and get another.`],
  ]);
}

/// She has said, or will say, that a draw is not enough: then she never asks
/// him whether he would take one.
function needsWin(s: MatchNow): boolean {
  const c = s.facts, t = c ? placed(c) : null, results = c?.results ?? [];
  if (!c) return false;
  return count(c.myForm, "W") === 0 || (count(c.myForm, "D") ?? 0) >= 3 || results.filter((r) => r.result === "D").length >= 5 ||
    run(c.h2h ?? [], (m) => m.mine > m.theirs) >= 3 ||
    !!t && (t.theirs.rank - t.mine.rank >= 8 || t.mine.points - t.theirs.points <= -3 && t.mine.points - t.theirs.points >= -6);
}

/// Opinions that hold in any game at this score and minute, said when the
/// facts have been. Each still has to be something a fan would say.
function reserveLines(s: MatchNow, min: number): string[] {
  const c = s.facts, lead = s.mine - s.theirs, one = !s.twoLegs, first = s.status === "1H", second = s.status === "2H";
  const nil = lead === 0 && s.mine === 0 && first;
  // "They'll need two" and "I'd take a 1-0" cannot both be her view.
  const leaky = run(c?.results ?? [], (r) => r.conceded > 0) >= 5;
  return holding([
    [nil && min === 0, `What did you make of the line-up?`],
    [nil && min < 30 && one && !leaky && !c?.trophy, `I'd take a boring 1-0 today.`],
    [nil && min < 30, `I'll calm down once they've scored.`],
    [lead === 0 && first && min >= 30, `Just don't let one in right before half-time.`],
    [lead === 0 && s.mine > 0 && s.status === "HT", `What would you change at half-time?`],
    [lead === 0 && second && s.mine === 1 && min >= 61 && one, `Next goal wins this, I reckon.`],
    [lead === 0 && second && min < 61, `I'd settle for one going in off someone's knee.`],
    [lead === 0 && second && min >= 60, `Who would you bring on here?`],
    [lead === 0 && second && min >= 60 && !!s.draws && !needsWin(s), `Would you take a draw from here?`],
    [lead > 0 && first, `Get to half-time like this and I'm happy.`],
    [lead > 0 && second && min < 53, `Don't come out half asleep after the break.`],
    [lead > 0 && second && min >= 60, `Get some fresh legs on before they need them.`],
    [(lead === -1 || lead === -2) && first && one, `Get one before half-time and it's a different game.`],
    [lead === -2 && second && min < 60 && one, `Get one in the next ten minutes and they're back in this.`],
    [lead === -1 && second && min >= 60, `I'd make a change now. Don't wait any longer.`],
    [lead > 0, `Whatever you do, don't sit back on it.`],
    [lead === 1 && s.status !== "HT", `One more and I can breathe.`],
    [lead < 0, `Just get one. Don't care how.`],
    [lead === 0 && (min >= 30 || !nil), `The longer this stays level, the more nervous I get.`],
  ]);
}

/// The match as it stood at the start of an earlier stretch.
function stateAt(s: MatchNow, goals: MatchNow["goals"], status: string, minute: number): MatchNow {
  const g = goals.filter((x) => Math.floor(x.minute) < minute || (status !== "1H" && x.minute < 46)), last = g[g.length - 1];
  return {
    ...s, status, elapsed: minute, goals: g, mine: last?.mine ?? 0, theirs: last?.theirs ?? 0,
    reds: s.reds.filter((r) => r.minute !== null && r.minute < minute),
  };
}

/// What she would say now, having said something else before: the match is
/// walked from kickoff, and each stretch takes the line said least so far, a
/// fact before a reserve. So nothing repeats until everything has been said,
/// without storing what was sent.
function stretchLine(s: MatchNow, goals: MatchNow["goals"]): string {
  const min = minuteOf(s), seed = hash(s.seed);
  const stretches = [
    ...FIRST_HALF.map((m) => ["1H", m] as const), ["HT", 45] as const,
    ...SECOND_HALF.map((m) => ["2H", m] as const), ...EXTRA_TIME.map((m) => ["ET", m] as const),
  ];
  const order = ["1H", "HT", "2H", "ET"], phase = s.status === "BT" ? 3 : order.indexOf(s.status);
  const past = stretches.filter(([p, m]) => order.indexOf(p) < phase || order.indexOf(p) === phase && m <= min);
  const said = new Map<string, number>();
  let line = "";
  past.forEach(([p, m], i) => {
    const now = i === past.length - 1;
    const at = now ? { ...s, goals } : stateAt(s, goals, p, m);
    const facts = [...factLines(at, m), ...redLines(at, false), ...shapeLines(at, m)];
    const turned = facts.map((_, k) => facts[(k + seed) % facts.length]);
    const pool = [...new Set([...turned, ...reserveLines(at, m)])].filter((x) => x.length <= MAX_MATCH_LINE);
    const times = (x: string) => (said.get(x) ?? 0) + (x === line ? 100 : 0);
    const next = pool.reduce((best, x) => times(x) < times(best) ? x : best);
    said.set(next, (said.get(next) ?? 0) + 1);
    line = next;
  });
  return line;
}

/// The line for one side, now. Never empty, never over MAX_MATCH_LINE.
export function matchLine(s: MatchNow): string {
  const goals = trusted(s);
  const fits = (l: string[]) => l.filter((x) => x.length <= MAX_MATCH_LINE);
  const special = specialLines(s);
  if (special) return special[0];

  const red = fits(redLines(s, true)), goal = fits(goalLines(s, goals));
  // Whichever happened last is what everyone is talking about.
  const redAt = s.reds[0]?.minute ?? -1, goalAt = goals[goals.length - 1]?.minute ?? -1;
  if (red.length && (redAt >= goalAt || !goal.length)) return red[0];
  return goal[0] ?? fits(lateLines(s))[0] ?? stretchLine(s, goals);
}
