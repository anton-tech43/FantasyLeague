// The "Say this before:" line over Matchday > Before (team_pages.content.cards.
// next_fixture.talking_point), written by team-page-generator's dynamic_only
// refresh on every data-fetcher run. Deterministic, no model call, no I/O.
//
// The sibling of say-lines.ts (the "Say this now:" line after the whistle) and
// built the same way: a ranked catalogue of strict detectors over facts the
// page already holds, each with two or three ways to say it, the first that
// holds winning, so the order is the priority. The variant is picked from the
// fixture and the club, so a re-run reads the same and two clubs do not share
// a sentence. Until 2026-11-10 this was renderClubPreMatch's generic line
// ("Liverpool go in as favourites. A result there would be a bonus."), which
// is now only the fallback.
//
// The voice is the post-match one (Anton): something SHE says out loud that
// shows she knows the game. One true fact and a short take; nothing about him
// or his mood, no present-tense superlatives, every number and name from the
// inputs. A situation whose fact is missing is skipped, never guessed.
//
// What a win does is only ever said BETWEEN THE TWO CLUBS ("a win puts X above
// Y"), because they play each other: nobody else's result can change that. A
// claim about the final table would be hostage to the rest of the weekend.

import { ordinal } from "./last-match.ts";
import { hash, MAX_SAY } from "./say-lines.ts";
import { numberWord } from "./stakes-templates.ts";

export interface PreSayRow { rank: number; points: number; played: number }

export interface PreSayContext {
  /// "<fixture_id>:<team id>". Picks the variant; without it, the first.
  seed?: string;
  team: string;
  opp: string;
  venue: "home" | "away";
  /// Kickoff (ISO): a meeting is "the last one" only when it is recent.
  kickoff?: string;
  /// A Premier League game (the table below is the league's) or a European
  /// league-phase night (`euro`, the competition's own table).
  league: boolean;
  euro?: boolean;
  /// Both clubs' rows in that one table; null unless both have played in it.
  table?: { mine: PreSayRow; theirs: PreSayRow; size: number } | null;
  /// Last-five league form, oldest first ("WWDLW").
  myForm?: string | null;
  oppForm?: string | null;
  /// Meetings, newest first, from our side: the score and where it was played.
  h2h?: Array<{ date: string; mine: number; theirs: number; home: boolean }>;
  /// Our results, newest first, leagues and covered cups, no friendlies.
  results?: Array<{ venue: "home" | "away"; result: "W" | "D" | "L"; scored: number; conceded: number }>;
  derby?: boolean;
  /// The opponent's leading league scorer, as she would say his name.
  scorer?: { name: string; goals: number } | null;
  /// A covered cup tie the night settles: the round a win reaches ("the last
  /// 16"), or `trophy` for the final.
  target?: string | null;
  trophy?: boolean;
}

/// The line she can say, or `fallback` (renderClubPreMatch's generic one) when
/// no situation holds.
export function renderPreSayLine(c: PreSayContext, fallback: string): string {
  return pickPreSay(c)?.line ?? fallback;
}

/// The situation that won and its line; null = the generic fallback.
export function pickPreSay(c: PreSayContext): { id: string; line: string } | null {
  for (const s of SITUATIONS) {
    // A line too long for the card is not said; the next situation is.
    const lines = (s.say(c) ?? []).filter((l) => l.length <= MAX_SAY);
    if (lines.length > 0) return { id: s.id, line: lines[c.seed ? hash(`${c.seed}:${s.id}`) % lines.length : 0] };
  }
  return null;
}

// ─── Wording helpers ─────────────────────────────────────────────────────────

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const points = (n: number) => n === 1 ? "a point" : `${numberWord(n)} points`;
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MIN_PLAYED = 5; // a position after four games is not worth repeating
export const WITHIN_DAYS = 400; // "the last meeting" is not one from three seasons ago

/// Both clubs' rows, once each has played enough for a position to mean something.
export function placed(c: PreSayContext): { mine: PreSayRow; theirs: PreSayRow; size: number } | null {
  const t = c.table;
  return t && t.mine.played >= MIN_PLAYED && t.theirs.played >= MIN_PLAYED ? t : null;
}

/// What a win does between the two, never about anyone else.
export function winEffect(c: PreSayContext, t: { mine: PreSayRow; theirs: PreSayRow }): string {
  const d = t.mine.points - t.theirs.points;
  if (d < 0 && d >= -2) return `a win puts ${c.team} above ${c.opp}`;
  if (d === -3) return `a win draws ${c.team} level with ${c.opp} on points`;
  if (d < -3) return `a win cuts the gap to ${points(-d - 3)}`;
  return `a win puts ${c.team} ${numberWord(d + 3)} clear of ${c.opp}`;
}

const apart = (t: { mine: PreSayRow; theirs: PreSayRow }) => {
  const g = Math.abs(t.mine.points - t.theirs.points);
  return g === 0 ? "level on points" : `${points(g)} apart`;
};

/// "none", because numberWord(0) is "no".
const few = (n: number) => n === 0 ? "none" : numberWord(n);

export const count = (form: string | null | undefined, ch: string): number | null =>
  form && form.length === 5 ? form.split("").filter((x) => x === ch).length : null;

/// How many results in a row, from the newest, satisfy `ok`.
export const run = <T>(xs: readonly T[], ok: (x: T) => boolean): number => {
  let n = 0;
  while (n < xs.length && ok(xs[n])) n++;
  return n;
};

/// Our results at the ground this game is at. A run read from them ("haven't
/// lost in their last four") stays true however long the run really is.
function atGround(c: PreSayContext) {
  return (c.results ?? []).filter((r) => r.venue === c.venue);
}

// ─── The catalogue ───────────────────────────────────────────────────────────

interface Situation {
  id: string;
  /// The ways to say it, or null when the situation does not hold.
  say: (c: PreSayContext) => string[] | null;
}

export const SITUATIONS: readonly Situation[] = [
  {
    id: "cup_trophy",
    say: (c) => c.trophy
      ? [`Win this one and ${c.team} lift the trophy. No pressure, then.`, `It's a final: win it and ${c.team} have a trophy. Nothing else matters.`]
      : null,
  },
  {
    id: "cup_through",
    say: (c) => c.target
      ? [
        `One game, and the winner is in ${c.target}. ${c.team} can't afford a slow start.`,
        `Win and ${c.team} are through to ${c.target}. Cup ties don't care about form.`,
        `${c.team} are one win from ${c.target}. Anything can happen in a cup tie.`,
      ]
      : null,
  },
  {
    id: "derby",
    say: (c) => {
      if (!c.derby) return null;
      const t = placed(c);
      return t && c.league
        ? [
          `It's ${c.opp}, so forget the table: ${ordinal(t.mine.rank)} against ${ordinal(t.theirs.rank)}. Derbies ignore it.`,
          `${c.team} v ${c.opp} is a derby. ${ordinal(t.mine.rank)} against ${ordinal(t.theirs.rank)} means nothing.`,
          `${ordinal(t.mine.rank)} v ${ordinal(t.theirs.rank)} on paper, but it's ${c.opp}. Expect a proper battle.`,
        ]
        : [`It's ${c.opp}, so it's a derby. Form goes out of the window.`, `${c.team} v ${c.opp} is a derby. Throw the form book away.`];
    },
  },
  {
    id: "six_pointer",
    say: (c) => {
      const t = placed(c);
      if (!t || !c.league || c.euro || t.size < 18 || t.mine.rank < t.size - 2 || t.theirs.rank < t.size - 2) return null;
      return [
        `${ordinal(t.mine.rank)} against ${ordinal(t.theirs.rank)}, ${apart(t)}. Lose this and it's properly worrying.`,
        `Two bottom-three sides, ${apart(t)}. ${cap(winEffect(c, t))}, and the loser's in trouble.`,
        `Bottom-three clash, ${apart(t)}. Nobody can afford to lose this one.`,
      ];
    },
  },
  {
    id: "top_clash",
    say: (c) => {
      const t = placed(c);
      if (!t || !c.league || c.euro || t.mine.rank > 4 || t.theirs.rank > 4) return null;
      return [
        `Top-four clash: ${c.team} ${ordinal(t.mine.rank)}, ${c.opp} ${ordinal(t.theirs.rank)}. ${cap(winEffect(c, t))}. Big one.`,
        `${ordinal(t.mine.rank)} v ${ordinal(t.theirs.rank)}, ${apart(t)}. ${cap(winEffect(c, t))}. Proper game.`,
      ];
    },
  },
  {
    // Close enough that the win itself changes who is above whom.
    id: "win_decides_order",
    say: (c) => {
      const t = placed(c);
      const d = t ? t.mine.points - t.theirs.points : 0;
      if (!t || (!c.league && !c.euro) || d > -1 || d < -3) return null;
      const where = c.euro ? " in the league phase" : "";
      return [
        `${cap(winEffect(c, t))}: ${c.team} are ${ordinal(t.mine.rank)}, ${c.opp} ${ordinal(t.theirs.rank)}${where}. Three points that matter.`,
        `${c.opp} are ${ordinal(t.theirs.rank)}${where}, ${c.team} ${ordinal(t.mine.rank)}, ${apart(t)}. ${cap(winEffect(c, t))}, so there's plenty to play for.`,
        `${cap(winEffect(c, t))}. Only ${points(-d)} between them, so it's worth going for.`,
      ];
    },
  },
  {
    id: "meeting_run",
    say: (c) => {
      const h = c.h2h ?? [];
      const won = run(h, (m) => m.mine > m.theirs);
      if (won >= 3) {
        const n = numberWord(won);
        return [`${c.team} have won the last ${n} against ${c.opp}. ${c.opp} must be sick of it.`, `${c.team} have won the last ${n} against ${c.opp}. Hard habit to break.`];
      }
      const lost = run(h, (m) => m.mine < m.theirs);
      if (lost >= 3) {
        const n = numberWord(lost);
        return [`${c.opp} have won the last ${n} against ${c.team}. Someone has to stop that.`, `${c.team} have lost the last ${n} to ${c.opp}. It's time that changed.`];
      }
      return null;
    },
  },
  {
    id: "last_meeting",
    say: (c) => {
      const m = c.h2h?.[0];
      if (!m || !c.kickoff || m.mine === m.theirs) return null;
      const age = (Date.parse(c.kickoff) - Date.parse(m.date)) / 86_400_000;
      const month = MONTHS[Number(m.date.slice(5, 7)) - 1];
      if (!(age > 0 && age <= WITHIN_DAYS) || !month) return null;
      const score = `${Math.max(m.mine, m.theirs)}-${Math.min(m.mine, m.theirs)}`;
      return m.mine > m.theirs
        ? [
          `${c.team} beat ${c.opp} ${score} ${m.home ? "at home" : "away"} in ${month}. ${c.opp} will want that one back.`,
          `${c.team} won ${score} against ${c.opp} in ${month}. Confidence will be there, and so will the grudge.`,
        ]
        : [
          `${c.opp} beat ${c.team} ${score} in ${month}. This is the chance to put that right.`,
          `${c.team} lost ${score} to ${c.opp} in ${month}. They owe them one.`,
          `${c.opp} won ${score} last time, in ${month}. ${c.team} have a score to settle.`,
        ];
    },
  },
  {
    id: "scorer",
    say: (c) => {
      const s = c.scorer;
      if (!s || !c.league || c.euro || s.goals < 5) return null;
      const n = numberWord(s.goals);
      return [
        `${c.opp}'s ${s.name} has ${n} league goals already. Keep him quiet and ${c.team} are halfway there.`,
        `Watch ${s.name}: ${n} league goals for ${c.opp} so far. He's the danger man.`,
        `${cap(n)} league goals for ${c.opp}'s ${s.name}. If he's on form, ${c.team} will know about it.`,
      ];
    },
  },
  {
    id: "form_gap",
    say: (c) => {
      const a = count(c.myForm, "W"), b = count(c.oppForm, "W");
      if (!c.league || c.euro || a === null || b === null || Math.abs(a - b) < 3) return null;
      const [hi, lo, win, lose] = a > b ? [a, b, c.team, c.opp] : [b, a, c.opp, c.team];
      const fact = `${cap(few(hi))} wins in five league games for ${win}, ${few(lo)} for ${lose}.`;
      return [
        `${fact} ${win} are flying.`,
        `${fact} ${lose} have it all to do.`,
        `${fact} Form says ${win}, but football doesn't always listen.`,
      ];
    },
  },
  {
    id: "opp_winless",
    say: (c) => c.league && !c.euro && count(c.oppForm, "W") === 0
      ? [
        `${c.opp} haven't won any of their last five league games. ${c.team} should fancy this.`,
        `No league win in five for ${c.opp}. ${c.team} will sense an opening.`,
        `${c.opp} are winless in five league games. They'll be desperate, which makes them dangerous.`,
      ]
      : null,
  },
  {
    id: "own_unbeaten",
    say: (c) => c.league && !c.euro && count(c.myForm, "L") === 0 && c.myForm?.length === 5
      ? [
        `${c.team} are unbeaten in their last five league games. Tough to knock them off their stride.`,
        `Five league games without defeat for ${c.team}. That kind of run breeds confidence.`,
      ]
      : null,
  },
  {
    id: "clean_sheets",
    say: (c) => {
      const n = run(c.results ?? [], (r) => r.conceded === 0);
      if (n < 3) return null;
      const w = numberWord(n);
      return [`${c.team} haven't conceded in their last ${w} games. ${c.opp} will find it hard to score.`, `${cap(w)} games without conceding for ${c.team}. That's a proper defence.`];
    },
  },
  {
    id: "scoring_run",
    say: (c) => {
      const n = run(c.results ?? [], (r) => r.scored > 0);
      if (n < 5) return null;
      const w = numberWord(n);
      return [`${c.team} have scored in each of their last ${w} games. ${c.opp} will have to keep up.`, `${cap(w)} games in a row with a goal for ${c.team}. Hard to stop.`];
    },
  },
  {
    id: "ground_run",
    say: (c) => {
      const g = atGround(c), home = c.venue === "home", where = home ? "home" : "away";
      const unbeaten = run(g, (r) => r.result !== "L");
      if (unbeaten >= 4) {
        return [`${c.team} haven't lost in their last ${numberWord(unbeaten)} ${where} games. ${home ? `${c.opp} have a tough ask.` : "They travel well."}`];
      }
      const winless = run(g, (r) => r.result !== "W");
      if (winless >= 3) {
        return [`${c.team} haven't won in their last ${numberWord(winless)} ${where} games. ${home ? "The crowd will want a win." : "A win would settle things."}`];
      }
      return null;
    },
  },
  {
    // What a win does, whatever the gap.
    id: "table_gap",
    say: (c) => {
      const t = placed(c);
      // A cup tie between two league sides is not about the table (bug: an
      // unmapped round left cup_through silent and this claimed league points).
      if (!t || (!c.league && !c.euro)) return null;
      const where = c.euro ? " in the league phase" : "";
      const edge = t.theirs.rank - t.mine.rank;
      const paper = edge >= 5 ? `On paper, ${c.team} should win this.` : edge <= -5 ? `${c.opp} are the favourites on paper.` : "Could go either way.";
      return [
        `${c.team} are ${ordinal(t.mine.rank)}, ${c.opp} ${ordinal(t.theirs.rank)}${where}. ${cap(winEffect(c, t))}. ${paper}`,
        `${ordinal(t.mine.rank)} against ${ordinal(t.theirs.rank)}${where}, ${apart(t)}. ${cap(winEffect(c, t))}, so it's worth three.`,
        `${ordinal(t.mine.rank)} v ${ordinal(t.theirs.rank)}${where}. ${cap(winEffect(c, t))}. ${paper}`,
      ];
    },
  },
];
