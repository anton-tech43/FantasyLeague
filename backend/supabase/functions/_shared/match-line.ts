// _shared/match-line.ts — the line under the score that is always there.
//
// The Live Activity's note is the live take (match-take.ts) when the match
// statistics stand out. They rarely do: over 122 sides to 2026-12-25 the take
// was silent 96% of the time at 30', 66% at half-time and 52% at 70', and a
// goal clears it. This fills every one of those gaps with a line about THIS
// match (Anton, 2026-12-25: always a line, never a generic one), from what we
// already hold: the score, who scored and when, the red cards, and the facts
// the club page stored before kickoff (next_fixture.say_facts: the table, the
// last meetings, form, a derby, what a cup tie decides).
//
// Pure and deterministic, no model call, no I/O. Three layers, first that
// holds: something that just happened (a goal, a red card), the last ten
// minutes, then the match's own facts read against the score, a new one every
// twelve minutes. Only a match we know nothing about reaches the last resort.
//
// Voice and truth as in pre-say-lines.ts: something SHE says, one fact and a
// short opinion, nothing about him. "As it stands" is only ever about the two
// clubs playing, since every other result can still move. A tie over two legs
// never says who is going through: this score is not the whole of it.

import { ordinal, type SideGoal, spokenName } from "./last-match.ts";
import { count, MONTHS, placed, type PreSayContext, run, winEffect, WITHIN_DAYS } from "./pre-say-lines.ts";
import { hash } from "./say-lines.ts";
import { numberWord } from "./stakes-templates.ts";

/// Two lines at 12 pt on the narrowest phone, both on the Lock Screen and in
/// the expanded island.
export const MAX_MATCH_LINE = 75;
/// How long a goal or a red card is the thing to talk about.
const FRESH_MINUTES = 12;
const BAND_MINUTES = 12;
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
  /// The club page's facts for this fixture, or null.
  facts: PreSayContext | null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pts = (n: number) => n === 1 ? "one point" : `${numberWord(n)} points`;

/// The scorer as she would say him. A legal name of four words that the
/// league's list did not shorten is left out rather than guessed at.
function who(g: SideGoal): string | null {
  if (g.isOwnGoal || !g.player || g.player.trim().split(/\s+/).length > 3) return null;
  return spokenName(g, new Map());
}

function minuteOf(s: MatchNow): number {
  return s.elapsed ?? (s.status === "HT" ? 45 : s.status === "1H" ? 0 : s.status === "2H" ? 46 : 90);
}

/// Goals that add up to the score, else none.
function trusted(s: MatchNow): readonly SideGoal[] {
  const last = s.goals[s.goals.length - 1];
  return last && last.mine === s.mine && last.theirs === s.theirs ? s.goals : [];
}

/// The goal that just went in, read against the match so far.
function goalLines(s: MatchNow, goals: readonly SideGoal[]): string[] {
  const g = goals[goals.length - 1];
  if (!g || minuteOf(s) - Math.floor(g.minute) > FRESH_MINUTES) return [];
  const { team, opp } = s;
  const lead = s.mine - s.theirs, name = who(g);
  const before = goals.slice(0, -1);
  const tally = name ? goals.filter((x) => !x.isOwnGoal && x.ours === g.ours && x.player === g.player).length : 0;
  const wasBehind = before.some((x) => x.mine < x.theirs), wasAhead = before.some((x) => x.mine > x.theirs);
  const early = g.minute <= 10 && goals.length === 1;
  // Over two games "three down" on the night may still be ahead.
  if (s.twoLegs && Math.abs(lead) >= 2 && tally < 2) return [];
  if (g.ours) {
    if (tally === 3) return [`That's a hat-trick for ${name}. Remember this one.`];
    if (tally === 2) return [`${name} has two now. Just keep giving him the ball.`, `Two for ${name}. He's in the mood today.`];
    if (lead === 0) {
      return name
        ? [`${name} gets ${team} level. Now go and win it.`, `Level through ${name}. That changes everything.`]
        : [`${team} are level. Now go and win it.`];
    }
    if (lead === 1 && wasBehind) return [`${team} were behind. Now they're ahead. What a turnaround.`];
    if (lead === 1 && g.isOwnGoal) return [`An own goal, but ${team} will take it.`];
    if (lead === 1 && g.isPenalty) return [`${name ?? "Scored"} from the spot. ${team} won't care how it went in.`];
    if (lead === 1 && early) return [`${name ? `${name} already` : "Ahead already"}. That's a dream start for ${team}.`];
    if (lead === 1) {
      return name
        ? [`${name} puts ${team} ahead. Now don't sit back on it.`, `${name} with the goal. ${opp} have to come out now.`]
        : [`${team} are ahead. Now don't sit back on it.`];
    }
    if (lead === 2) return [`Two clear. ${opp} have to take risks now.`, `${name ?? "That"} makes it two clear. The next goal is massive.`];
    if (lead > 2) return [`${cap(numberWord(lead))} clear. ${team} can enjoy this one.`];
    if (lead === -1) return [`${name ?? team} pulled one back. ${team} are right in this.`];
    return [`${name ? `${name} got one back` : "One back"}, but ${team} still have a mountain to climb.`];
  }
  if (tally === 3) return [`A hat-trick for ${name}. ${team} never got near him.`];
  if (tally === 2) return [`${name} has two. Why is nobody marking him?`, `Two for ${name}. Someone has to stay with him.`];
  if (lead === 0) return [`${team} were ahead. Now they have to do it all again.`, `Level again. ${team} can't let their heads drop.`];
  if (lead === -1 && wasAhead) return [`${team} had the lead and now they're behind. That stings.`];
  if (lead === -1 && g.isOwnGoal) return [`An own goal. Nobody's fault, just horrible luck.`];
  if (lead === -1 && g.isPenalty) return [`Behind to a penalty. ${team} need to calm down and play.`];
  if (lead === -1 && early) return [`Behind already. At least ${team} have plenty of time.`];
  if (lead === -1) {
    return name
      ? [`${name} puts ${opp} ahead. ${team} need an answer.`, `${name} with the goal. How do ${team} respond?`]
      : [`${opp} are ahead. ${team} need an answer.`];
  }
  if (lead === -2) return [`Two down. The next goal has to be ${team}'s.`];
  if (lead < -2) return [lead === -3 ? `Three down. This is about pride now.` : `${cap(numberWord(-lead))} down. Somebody make it stop.`];
  return [`${opp} got one back. ${team} need to stay calm here.`];
}

/// Eleven against ten. Nothing when both sides have lost a man.
function redLines(s: MatchNow, freshOnly: boolean): string[] {
  const ours = s.reds.filter((r) => r.ours).length, theirs = s.reds.length - ours;
  if (ours === theirs || Math.abs(ours - theirs) > 1 || Math.min(ours, theirs) > 0) return [];
  const at = s.reds[0].minute;
  if (freshOnly && (at === null || minuteOf(s) - at > FRESH_MINUTES)) return [];
  const { team, opp } = s, lead = s.mine - s.theirs;
  if (s.twoLegs) return [`${theirs ? opp : team} are down to ten men. That changes everything.`];
  if (theirs) {
    return lead > 0
      ? [`${opp} are down to ten men. ${team} should see this out.`]
      : lead === 0
      ? [`${opp} are down to ten men. ${team} have to go for it.`]
      : [`${opp} only have ten men. ${team} can still turn this.`];
  }
  return lead > 0
    ? [`Ten men and still ahead. ${team} just have to hang on.`]
    : lead === 0
    ? [`${team} are down to ten men. Staying level would be some effort.`]
    : [`Ten men and behind. That's a long way back for ${team}.`];
}

function lateLines(s: MatchNow): string[] {
  const { team, opp } = s, lead = s.mine - s.theirs;
  if (s.twoLegs) return [];
  if (lead === 1) return [`One goal in it and not long left. ${team} just need to hold on.`, `Nearly there. No silly free kicks now, ${team}.`];
  if (lead === -1) return [`${team} only need one. Get everyone forward.`, `One goal, that's all ${team} need. Just get it in the box.`];
  if (lead === 0) {
    return s.mine === 0
      ? [`Goalless and nearly done. One mistake decides this.`, `Still no goals. Somebody just has to have a go.`]
      : [`${s.mine}-${s.mine} and not long left. Who actually wants to win this?`];
  }
  return lead > 1 ? [`${team} have done the job. ${opp} need a miracle.`] : [`${team} need a miracle now.`];
}

/// The facts the club page held before kickoff, read against the score now.
/// One entry per fact, so the rotation never says the same thing twice running.
function factLines(s: MatchNow): string[] {
  const c = s.facts;
  if (!c) return [];
  const { team, opp } = s;
  const lead = s.mine - s.theirs, up = lead > 0, down = lead < 0;
  const opening = s.mine + s.theirs === 0 && s.status === "1H" && minuteOf(s) < 30;
  const out: string[] = [];
  /// The same fact as she would say it now: still early, level, ahead, behind.
  const say = (early: string | null, level: string | null, ahead: string | null, behind: string | null) => {
    const l = opening ? early ?? level : up ? ahead : down ? behind : level;
    if (l) out.push(l);
  };

  if (!s.twoLegs && c.trophy) {
    say(`It's a final. Whoever scores first will feel it.`, `Level in a final. One goal could win the trophy.`,
      `As it stands, ${team} win the trophy. Don't say it out loud.`, `It's a final. ${team} have to throw everything at this.`);
  } else if (!s.twoLegs && c.target) {
    say(`Winner's in ${c.target}. No second chances today.`, `One goal could put ${team} in ${c.target}.`,
      `As it stands, ${team} are in ${c.target}.`, `As it stands, ${team} are out. It's now or never.`);
  }
  if (c.derby) {
    say(`It's a derby. Nobody wants to make the first mistake.`, `Level in a derby. Nobody wants to blink first.`,
      `Winning a derby. ${team} fans will bring this up for months.`, `Losing a derby hurts double. ${team} have to respond.`);
  }

  const t = c.league || c.euro ? placed(c) : null;
  if (t) {
    const d = t.mine.points - t.theirs.points, now = d + (up ? 3 : down ? -3 : 0);
    // Between these two only; level on points is left at that, no goal difference.
    const g = Math.abs(now);
    if (up || down) {
      const [hi, lo] = now > 0 ? [team, opp] : [opp, team];
      const flipped = up ? d < 0 && now > 0 : d > 0 && now < 0;
      const closing = up ? now < 0 : now > 0;
      if (now === 0) out.push(`As it stands, ${team} and ${opp} are level on points.`);
      else if (flipped) out.push(`As it stands, ${hi} go above ${lo} in the table.`);
      else if (!closing) out.push(`As it stands, ${hi} are ${pts(g)} clear of ${lo}.`);
      else if (g <= 6) out.push(up ? `As it stands, the gap to ${opp} is down to ${pts(g)}.` : `As it stands, ${team} are only ${pts(g)} ahead of ${opp}.`);
    } else if (opening) out.push(`${cap(winEffect(c, t))}. That's what this is about.`);
    else if (d < 0 && d > -3) out.push(`One goal would put ${team} above ${opp} in the table.`);
    else if (d > 0 && d < 3) out.push(`Lose this and ${team} drop below ${opp}. No pressure.`);
    else if (d === 0) out.push(`Level here and level on points. One goal splits them.`);
    else out.push(d < 0 ? `A draw keeps ${team} ${pts(g)} behind ${opp}. They need more.` : `A draw keeps ${team} ${pts(g)} ahead of ${opp}. Not a disaster.`);
    const gap = t.theirs.rank - t.mine.rank, a = ordinal(t.mine.rank), b = ordinal(t.theirs.rank);
    if (gap >= 8) say(`${a} against ${b}. ${team} should be winning this.`, `${a} against ${b}, and you'd never know it.`, null, `${a} losing to ${b}. Nobody saw this coming.`);
    if (Math.abs(gap) < 8) say(`${a} against ${b}. This could go either way.`, Math.abs(gap) <= 4 ? `${a} against ${b}, and it's as tight as it looks.` : null, null, null);
    if (gap <= -8) say(`${a} against ${b}. Nobody expects much from ${team} here.`, `${a} holding ${b}. ${team} should be proud of this.`, `${a} beating ${b}. This is why people love football.`, null);
  }

  const h = c.h2h ?? [];
  const won = run(h, (m) => m.mine > m.theirs), lost = run(h, (m) => m.mine < m.theirs);
  const m = h[0];
  const age = m && c.kickoff ? (Date.parse(c.kickoff) - Date.parse(m.date)) / 86_400_000 : 0;
  const month = m ? MONTHS[Number(m.date.slice(5, 7)) - 1] : undefined;
  if (won >= 3) {
    const n = numberWord(won);
    say(`${team} have won the last ${n} against ${opp}. Hard habit to break.`, `${cap(n)} wins in a row against ${opp}. A draw would feel like a loss.`,
      `${team} won the last ${n} against ${opp}. Here comes another.`, `${team} won the last ${n} against ${opp}. Not going so well today.`);
  } else if (lost >= 3) {
    const n = numberWord(lost);
    say(`${team} lost the last ${n} against ${opp}. That has to end.`, `${team} lost the last ${n} to ${opp}. Level isn't bad at all.`,
      `${team} lost the last ${n} against ${opp}. Finally.`, `${team} lost the last ${n} against ${opp}. Not again.`);
  } else if (m && month && m.mine !== m.theirs && age > 0 && age <= WITHIN_DAYS) {
    const score = `${Math.max(m.mine, m.theirs)}-${Math.min(m.mine, m.theirs)}`;
    if (m.mine > m.theirs) {
      say(`${team} beat ${opp} ${score} in ${month}. ${opp} will want revenge.`, `${team} beat ${opp} ${score} in ${month}. This is much tighter.`,
        `${team} beat ${opp} in ${month} too. They must be sick of them.`, `${team} beat ${opp} in ${month}. This is the payback.`);
    } else {
      say(`${team} lost ${score} to ${opp} in ${month}. They owe them one.`, `${opp} won ${score} in ${month}. ${team} are making it harder today.`,
        `${team} lost to ${opp} in ${month}. This is payback.`, `${team} lost to ${opp} in ${month} too. They can't crack them.`);
    }
  }

  if (c.league) {
    if (count(c.myForm, "W") === 0) {
      say(`No league win in five for ${team}. They really need this one.`, `No league win in five for ${team}. A draw doesn't fix that.`,
        `No league win in five for ${team}. Please just hold on to this.`, `No league win in five for ${team}, and now this.`);
    } else if (count(c.myForm, "L") === 0) {
      say(`Five league games unbeaten for ${team}. They'll fancy this.`, `Five league games unbeaten. A draw keeps ${team}'s run going.`,
        `Five league games unbeaten, and ${team} are ahead here too.`, `${team} are unbeaten in five league games. That's in danger now.`);
    }
    if (count(c.oppForm, "W") === 0) {
      say(`${opp} haven't won in five league games. Go at them.`, `${opp} haven't won in five league games. ${team} should want more.`,
        `${opp} haven't won in five league games. You can see why.`, `${opp} hadn't won in five league games. Of course it's today.`);
    }
  }
  const ground = (c.results ?? []).filter((x) => x.venue === c.venue), where = c.venue === "home" ? "home" : "away";
  const unbeaten = run(ground, (x) => x.result !== "L"), winless = run(ground, (x) => x.result !== "W");
  if (unbeaten >= 4) {
    const n = numberWord(unbeaten);
    say(`${team} haven't lost in ${n} ${where} games. Tough to beat.`, `${team} haven't lost in ${n} ${where} games. They won't panic.`,
      `${team} haven't lost in ${n} ${where} games. You can tell.`, `${team} hadn't lost in ${n} ${where} games. They have to dig deep.`);
  } else if (winless >= 3) {
    const n = numberWord(winless);
    say(`${team} haven't won in ${n} ${where} games. Time to end that.`, `${team} haven't won in ${n} ${where} games. It's there for them.`,
      `No win in ${n} ${where} games for ${team}, until now. Hopefully.`, `${team} haven't won in ${n} ${where} games. Same old story.`);
  }
  const scoring = run(c.results ?? [], (x) => x.scored > 0);
  if (scoring >= 5 && s.mine === 0) out.push(`${team} have scored in their last ${numberWord(scoring)} games. It'll come.`);
  const sheets = run(c.results ?? [], (r) => r.conceded === 0);
  if (sheets >= 3 && s.theirs <= 1) {
    const n = numberWord(sheets);
    out.push(s.theirs === 0
      ? `${team} haven't let a goal in for ${n} games. That's a proper defence.`
      : `That's the first goal ${team} have let in for ${n} games.`);
  }
  return out;
}

/// What the match itself looks like: always true, needs no facts.
function shapeLines(s: MatchNow, goals: readonly SideGoal[]): string[] {
  const { team, opp } = s, lead = s.mine - s.theirs, total = s.mine + s.theirs, min = minuteOf(s);
  const out: string[] = [];
  if (total >= 4) out.push(`${cap(numberWord(total))} goals already. Nobody came to defend today.`);
  if (total === 0 && s.status === "HT") out.push(`No goals at the break. ${team} need to be braver after it.`);
  if (total === 0 && s.status === "2H" && min >= 60) out.push(`Still goalless after an hour. One goal probably wins this.`);
  if (goals.length === 1) {
    const g = goals[0], name = who(g);
    if (name) out.push(g.ours ? `${name}'s goal is the difference. A second would settle it.` : `${name}'s goal is the difference. It's only one, ${team}.`);
  }
  if (goals.length >= 2 && lead !== 0) {
    const wasUp = goals.some((g) => g.mine > g.theirs), wasDown = goals.some((g) => g.mine < g.theirs);
    if (lead > 0 && wasDown) out.push(`${team} were behind in this. That takes character.`);
    if (lead < 0 && wasUp) out.push(`${team} were ahead in this. They've thrown it away.`);
  }
  if (Math.abs(lead) === 2) out.push(lead > 0 ? `Two up. If ${opp} get one, it gets nervous.` : `Two down. Get one back and ${opp} will panic.`);
  if (s.twoLegs && lead !== 0) out.push(`${lead > 0 ? team : opp} lead on the night, but it's decided over two games.`);
  return out;
}

/// True of any match with these names and this score; only when nothing above is.
function lastResort(s: MatchNow): string {
  const lead = s.mine - s.theirs;
  if (lead > 0) return `${s.team} are ahead. Don't sit back on it.`;
  if (lead < 0) return `${s.team} are behind. They need a goal.`;
  return s.mine === 0 ? `${s.team} just need that first goal.` : `All square. ${s.team} have to want it more.`;
}

function specialLines(s: MatchNow): string[] | null {
  const lead = s.mine - s.theirs;
  switch (s.status) {
    case "INT":
    case "SUSP":
      return [`They've stopped the game. Now we wait.`];
    case "P":
      return [`Penalties. I can't watch.`];
    case "BT":
      if (lead === 0) return [`Still level. This one isn't done yet.`];
      break;
    case "ET":
      if (lead === 0) return [`Extra time. Everyone's tired, so one mistake decides it.`];
  }
  return null;
}

/// The line for one side, now. Never empty, never over MAX_MATCH_LINE.
export function matchLine(s: MatchNow): string {
  const goals = trusted(s), seed = hash(s.seed), min = minuteOf(s);
  const fits = (l: string[]) => l.filter((x) => x.length <= MAX_MATCH_LINE);
  const special = specialLines(s);
  if (special) return special[0];
  const variant = (l: string[]) => l[seed % l.length];

  const red = fits(redLines(s, true)), goal = fits(goalLines(s, goals));
  // Whichever happened last is what everyone is talking about.
  const redAt = s.reds[0]?.minute ?? -1, goalAt = goals[goals.length - 1]?.minute ?? -1;
  if (red.length && (redAt >= goalAt || !goal.length)) return variant(red);
  if (goal.length) return variant(goal);

  if (min >= (s.status === "ET" ? 115 : LATE_MINUTE) && s.status !== "HT") {
    const late = fits(lateLines(s));
    if (late.length) return variant(late);
  }
  // One fact per stretch of the match, so she has something new each time.
  const pool = fits([...factLines(s), ...redLines(s, false), ...shapeLines(s, goals)]);
  if (pool.length === 0) return lastResort(s);
  const band = s.status === "HT" ? 4 : s.status === "1H" ? Math.floor(min / BAND_MINUTES) : 5 + Math.floor((min - 45) / BAND_MINUTES);
  return pool[(seed + band) % pool.length];
}
