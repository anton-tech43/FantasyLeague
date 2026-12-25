// deno test _shared/match-line.test.ts
// The line that is always there on the Live Activity (match-line.ts).

import { assert, assertEquals, assertMatch } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { fillNotes, type NotesInput, withNewGoal } from "../match-watcher/match-notes.ts";
import type { StoredGoalEvent } from "./goal-push.ts";
import { sideGoals } from "./last-match.ts";
import { type MatchNow, matchLine, MAX_MATCH_LINE } from "./match-line.ts";
import { BANNED } from "./match-take.ts";
import type { PreSayContext } from "./pre-say-lines.ts";

const ev = (side: "home" | "away", minute: number, player: string | null = "Bukayo Saka", o: Partial<StoredGoalEvent> = {}): StoredGoalEvent =>
  ({ side, minute, extra: null, player, isOwnGoal: false, isPenalty: false, ...o });
const facts = (o: Partial<PreSayContext> = {}): PreSayContext => ({
  seed: "1:palace", team: "Crystal Palace", opp: "Nottm Forest", venue: "home", kickoff: "2026-12-26T15:00:00+00:00", league: true, ...o,
});
const table = (mine: [number, number], theirs: [number, number]) => ({
  mine: { rank: mine[0], points: mine[1], played: 17 }, theirs: { rank: theirs[0], points: theirs[1], played: 17 }, size: 20,
});
function now(o: Partial<MatchNow> & { events?: StoredGoalEvent[] } = {}): MatchNow {
  const goals = sideGoals(o.events ?? [], "home"), last = goals[goals.length - 1];
  return {
    seed: "1:palace", status: "1H", elapsed: 20, team: "Crystal Palace", opp: "Nottm Forest", draws: !o.twoLegs,
    mine: last?.mine ?? 0, theirs: last?.theirs ?? 0, goals, reds: [], facts: null, ...o,
  };
}

/// Every line the function can give over every state worth telling apart.
function* states(): Generator<MatchNow> {
  const factSets: Array<PreSayContext | null> = [
    null, facts(), facts({ derby: true }), facts({ league: false, target: "the quarter-finals" }), facts({ league: false, trophy: true }),
    ...([[[18, 12], [1, 40]], [[1, 40], [18, 12]], [[5, 27], [6, 28]], [[5, 28], [6, 27]], [[5, 27], [6, 27]], [[5, 30], [9, 25]], [[7, 25], [6, 28]]] as const)
      .map(([a, b]) => facts({ table: table([...a], [...b]) })),
    facts({ myForm: "LLDDL", oppForm: "DDLLD" }), facts({ myForm: "WWDWW" }),
    ...[[2, 1], [1, 2]].map(([mine, theirs]) => facts({ h2h: [{ date: "2026-09-03", mine, theirs, home: true }] })),
    ...[[2, 1], [1, 2]].map(([mine, theirs]) => facts({ h2h: [1, 2, 3].map((d) => ({ date: `2025-0${d}-03`, mine, theirs, home: true })) })),
    ...(["W", "L"] as const).map((result) => facts({ results: Array(5).fill({ venue: "home", result, scored: 1, conceded: 0 }) })),
  ];
  const games: StoredGoalEvent[][] = [
    [], [ev("home", 5)], [ev("away", 5)], [ev("home", 30, null)], [ev("away", 30, "Alexander Isak", { isPenalty: true })],
    [ev("home", 30, "X", { isOwnGoal: true })], [ev("away", 30, "X", { isOwnGoal: true })], [ev("home", 30, "Y", { isPenalty: true })],
    [ev("home", 10), ev("away", 30)], [ev("away", 10), ev("home", 30)], [ev("home", 10), ev("home", 30), ev("home", 50)],
    [ev("away", 10), ev("away", 30), ev("away", 50)], [ev("away", 10), ev("home", 30), ev("home", 50)], [ev("home", 10), ev("away", 30), ev("away", 50)],
    [ev("home", 10), ev("home", 30), ev("away", 50)], [ev("away", 10), ev("away", 30), ev("home", 50)],
    [ev("away", 1), ev("away", 2), ev("away", 3), ev("away", 4), ev("home", 50)],
  ];
  const clock: Array<[string, number | null]> = [
    ["1H", null], ["1H", 1], ["1H", 14], ["1H", 34], ["1H", 45], ["HT", 45], ["2H", 46], ["2H", 55], ["2H", 66], ["2H", 79], ["2H", 85], ["2H", 90],
    ["ET", 95], ["ET", 118], ["BT", 90], ["BT", 105], ["P", 120], ["INT", 60], ["SUSP", 60],
  ];
  const redSets = [[], [{ ours: true, minute: 33 }], [{ ours: false, minute: 60 }], [{ ours: true, minute: 5 }, { ours: false, minute: null }]];
  for (const f of factSets) for (const events of games) for (const [status, elapsed] of clock) for (const reds of redSets) {
    for (const twoLegs of [false, true]) for (const seed of ["1:palace", "2:palace"]) yield now({ facts: f, events, status, elapsed, reds, twoLegs, seed });
  }
}

Deno.test("there is always a line: never empty, never too long, no stray value, no banned word", () => {
  let n = 0;
  for (const s of states()) {
    const line = matchLine(s);
    n++;
    assert(line.length > 0 && line.length <= MAX_MATCH_LINE, `${line.length}: ${line}`);
    assert(!/undefined|null|NaN|\$\{|\bone points\b| {2}/.test(line), line);
    assert(!BANNED.some((b) => line.toLowerCase().includes(b)), line);
    // Over two games this score settles nothing.
    if (s.twoLegs && !s.facts?.league) assert(!/are in the|are out|win the trophy|only need one|one down|one in it|Damage|gone|the point|a draw|penalties written|wins this|Win this|Lose this/i.test(line), line);
    assertEquals(matchLine(s), line);
  }
  assert(n > 50_000, String(n));
});

Deno.test("the longest names we hold still get a line about the match, not the last resort", () => {
  const s = now({ facts: facts({ table: table([18, 12], [1, 40]), derby: true }), elapsed: 10 });
  assert(!/more nervous I get|Don't care how|Whatever you do/.test(matchLine(s)), matchLine(s));
});

Deno.test("a goal is the line for twelve minutes, by the name she would say", () => {
  assertMatch(matchLine(now({ events: [ev("home", 30)], elapsed: 34 })), /Saka/);
  assertMatch(matchLine(now({ events: [ev("home", 20), ev("home", 30)], elapsed: 34 })), /Saka has two now/);
  assertMatch(matchLine(now({ events: [ev("home", 20), ev("away", 30)], elapsed: 34 })), /Calm it down/);
  // An own goal never names the man, nor does a four-word legal name.
  assert(!/Saka/.test(matchLine(now({ events: [ev("home", 30, "Bukayo Saka", { isOwnGoal: true })], elapsed: 31 }))));
  assert(!/Rocha/.test(matchLine(now({ events: [ev("home", 30, "Alysson Edward Franco da Rocha")], elapsed: 31 }))));
});

Deno.test("a goal list that does not add up to the score names nobody", () => {
  // 2-0 on the board, the feed still has the first goal only.
  const line = matchLine(now({ events: [ev("home", 20)], mine: 2, theirs: 0, elapsed: 31 }));
  assert(!/Saka/.test(line), line);
});

Deno.test("the table: only between the two clubs, the sums right, and silent when the gap is wide", () => {
  const line = (us: boolean, a: [number, number], b: [number, number]) => {
    const events = us ? [ev("home", 5, null)] : [ev("away", 5, null)], seen = new Set<string>();
    for (let t = 20; t < 80; t++) seen.add(matchLine(now({ events, elapsed: t, status: "2H", facts: facts({ table: table(a, b) }) })));
    return [...seen].filter((l) => /^(Stay|Win|Lose) /.test(l));
  };
  assertEquals(line(true, [7, 25], [6, 27]), ["Stay like this and Crystal Palace jump above Nottm Forest."]);
  assertEquals(line(false, [6, 27], [7, 25]), ["Stay like this and Nottm Forest go above them. Can't have that."]);
  assertEquals(line(true, [7, 24], [6, 27]), ["Stay like this and Crystal Palace have caught Nottm Forest."]);
  assertEquals(line(true, [6, 27], [7, 25]), ["Win this and it's five points to Nottm Forest. That's a proper gap."]);
  assertEquals(line(true, [9, 21], [6, 27]), ["Win this and Nottm Forest are just three points away."]);
  assertEquals(line(true, [18, 10], [1, 40]), []);
  assertEquals(line(true, [1, 40], [18, 10]), []);
});

Deno.test("a run of meetings back to 2019 is no habit, and a year-old month is not named", () => {
  const all = (h2h: PreSayContext["h2h"]) => {
    const seen = new Set<string>();
    for (let t = 0; t < 30; t++) seen.add(matchLine(now({ elapsed: t, facts: facts({ h2h }) })));
    return [...seen].join(" ");
  };
  const won = (...dates: string[]) => dates.map((date) => ({ date, mine: 2, theirs: 1, home: true }));
  assertMatch(all(won("2026-05-01", "2025-12-01", "2025-05-01")), /lost the last three/);
  assert(!/last three/.test(all(won("2026-05-01", "2021-12-01", "2019-04-01"))));
  assertMatch(all(won("2026-05-01")), /in May/);
  assert(!/December/.test(all(won("2025-12-20"))));
});

Deno.test("she never tells him what he can see: no score read out, no derby announced", () => {
  for (const s of states()) assert(!/\bderby\b|as it stands|are behind\.|could go either way/i.test(matchLine(s)), matchLine(s));
});

Deno.test("fillNotes: the take wins, the match line fills the rest, and another match's facts are not used", () => {
  const a: NotesInput = {
    fixtureId: 1, leagueId: 39, round: "Regular Season - 18", status: "2H", elapsed: 60,
    home: { id: "palace", name: "Crystal Palace", goals: 0 }, away: { id: "forest", name: "Nottm Forest", goals: 0 }, events: null, detail: null,
  };
  const n = fillNotes({ home: "A take." }, a, new Map());
  assertEquals(n.home, "A take.");
  assert(n.away && n.neutral && n.neutral !== "A take.");
  const old = new Map([["forest", facts({ seed: "99:forest", team: "Nottm Forest", opp: "Leeds", derby: true })]]);
  assertEquals(fillNotes({}, a, old), fillNotes({}, a, new Map()));
});

Deno.test("the update that brings a goal already talks about it, without a name", () => {
  const a: NotesInput = {
    fixtureId: 1, leagueId: 39, round: "Regular Season - 18", status: "2H", elapsed: 60,
    home: { id: "palace", name: "Crystal Palace", goals: 1 }, away: { id: "forest", name: "Nottm Forest", goals: 1 },
    events: [ev("home", 20)], detail: null,
  };
  const n = fillNotes({}, a, new Map());
  assertMatch(n.home!, /Calm it down/);
  assertMatch(n.away!, /level/);
  // The scorer of the first goal is never given the second.
  assert(!/Saka/.test(n.home! + n.away!));
  assertEquals(withNewGoal([ev("home", 20)], 2, 1, 60).length, 1, "two missing: not guessed");
  assertEquals(withNewGoal([ev("home", 20)], 0, 0, 60).length, 1, "a goal ruled out adds nothing");
});

Deno.test("extra time is not the last minutes until the last minutes", () => {
  const s = { events: [ev("home", 20), ev("away", 30), ev("home", 40)], status: "ET" };
  for (const seed of ["1:x", "2:x", "3:x"]) {
    assert(!/corner|silly free kicks/.test(matchLine(now({ ...s, elapsed: 96, seed }))));
    assertMatch(matchLine(now({ ...s, elapsed: 117, seed })), /corner|silly free kicks/);
  }
});

Deno.test("nothing is said twice in a row, and never the same two lines all half", () => {
  for (const [events, c] of [[[], facts()], [[ev("home", 5, "Saka")], facts()], [[ev("away", 5, "Isak")], null], [[], null]] as const) {
    const said: string[] = [];
    for (const [status, t] of [["1H", 0], ["1H", 6], ["1H", 18], ["1H", 30], ["HT", 45], ["2H", 46], ["2H", 53], ["2H", 61], ["2H", 70]] as const) {
      said.push(matchLine(now({ events: events.filter((e) => e.minute! <= t), elapsed: t, status, facts: c })));
    }
    said.forEach((l, i) => assert(i === 0 || l !== said[i - 1] || /calm down/.test(l), `${l} twice in a row`));
    for (const l of said) assert(said.filter((x) => x === l).length <= 2, `${l} more than twice: ${said.join(" | ")}`);
  }
});

Deno.test("the clock is right: no half-time line at half-time, no corner flag with extra time to play", () => {
  const at = (status: string, elapsed: number, ...events: ReturnType<typeof ev>[]) => matchLine(now({ status, elapsed, events }));
  assert(!/half-time without|five minutes/.test(at("HT", 45, ev("away", 20, null), ev("away", 38, null))));
  assert(!/corner|free kicks/.test(at("ET", 95, ev("home", 93, null))), at("ET", 95, ev("home", 93, null)));
  assert(!/corner|free kicks/.test(at("BT", 105, ev("home", 93, null))));
  assertMatch(at("2H", 74, ev("away", 73, null)), /that's all .* need/);
});

Deno.test("she holds one view of a draw, whatever the facts", () => {
  const good = /I'd take (it|that)|Level isn't bad|You'd take a point/, bad = /draw's no good|draw would feel|need another one|need to win one/;
  const meet = (mine: number, theirs: number) => ["2026-05-01", "2025-12-01", "2025-05-01"].map((date) => ({ date, mine, theirs, home: true }));
  const res = (r: "W" | "D" | "L") => Array.from({ length: 10 }, () => ({ result: r, scored: 1, conceded: 1, venue: "away" }));
  for (const a of [[9, 21], [6, 27], [12, 24]] as const) for (const b of [[6, 27], [7, 25], [2, 34]] as const) {
    for (const h2h of [undefined, meet(2, 1), meet(1, 2)]) for (const myForm of ["DDDLL", "WDDDW", "WLWLW"]) for (const r of ["D", "L"] as const) {
      const said = new Set<string>();
      for (let t = 0; t < 80; t += 1) {
        const c = facts({ venue: "away", table: table(a as [number, number], b as [number, number]), h2h, myForm, results: res(r) } as Partial<PreSayContext>);
        said.add(matchLine(now({ status: t < 45 ? "1H" : "2H", elapsed: t, facts: c })));
      }
      const all = [...said].join(" | ");
      assert(!(good.test(all) && bad.test(all)), all);
    }
  }
});

Deno.test("extra time and a held tie: no second-half advice, no substitutes before penalties", () => {
  const goals = [ev("away", 20, null), ev("home", 40, null), ev("home", 50, null), ev("away", 60, null)];
  const line = (more: ReturnType<typeof ev>[], status: string, elapsed: number) => matchLine(now({ status, elapsed, events: [...goals, ...more] }));
  assert(!/70 minutes|three of them/.test(line([ev("away", 91, null), ev("away", 93, null)], "ET", 94)));
  assert(!/70 minutes|three of them/.test(line([ev("away", 91, null), ev("away", 92, null), ev("away", 93, null)], "ET", 94)));
  assert(!/subs/.test(line([], "BT", 90)));
});
