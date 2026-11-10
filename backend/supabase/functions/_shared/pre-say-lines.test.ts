// deno test backend/supabase/functions/_shared/pre-say-lines.test.ts

import { MAX_SAY } from "./say-lines.ts";
import { type PreSayContext, pickPreSay, renderPreSayLine, SITUATIONS } from "./pre-say-lines.ts";

function eq<T>(a: T, b: T, m: string): void {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
}
function ok(c: boolean, m: string): void {
  if (!c) throw new Error("assertion failed: " + m);
}

const base: PreSayContext = { seed: "1557473:man_utd", team: "Manchester United", opp: "Liverpool", venue: "away", kickoff: "2026-11-22T16:30:00+00:00", league: true };
const row = (rank: number, points: number, played = 10) => ({ rank, points, played });
const table = (mine: ReturnType<typeof row>, theirs: ReturnType<typeof row>) => ({ mine, theirs, size: 20 });

// One case per situation, shaped like the rows team-page-generator holds.
const CASES: Array<{ id: string; ctx: Partial<PreSayContext>; has: RegExp[] }> = [
  { id: "cup_trophy", ctx: { league: false, trophy: true }, has: [/lift the trophy/] },
  { id: "cup_through", ctx: { league: false, target: "the last 16" }, has: [/the last 16/] },
  { id: "derby", ctx: { derby: true, table: table(row(18, 8), row(4, 18)) }, has: [/18th/, /4th/] },
  { id: "derby", ctx: { derby: true }, has: [/derby/] },
  { id: "six_pointer", ctx: { table: table(row(19, 7), row(18, 8)) }, has: [/19th|bottom-three/i, /a point apart|a win puts|lose/i] },
  { id: "top_clash", ctx: { table: table(row(2, 24), row(4, 20)) }, has: [/2nd/, /4th/, /seven clear/] },
  { id: "win_decides_order", ctx: { table: table(row(6, 17), row(5, 18)) }, has: [/a win puts Manchester United above Liverpool/i, /5th|6th|a point/] },
  { id: "meeting_run", ctx: { h2h: [1, 2, 3].map((i) => ({ date: `2025-0${i}-01`, mine: 2, theirs: 1, home: true })) }, has: [/last three/] },
  { id: "last_meeting", ctx: { h2h: [{ date: "2026-05-03", mine: 3, theirs: 2, home: true }] }, has: [/3-2/, /in May/] },
  { id: "scorer", ctx: { scorer: { name: "Isak", goals: 7 } }, has: [/Isak/, /seven league goals/] },
  { id: "form_gap", ctx: { myForm: "LLLDL", oppForm: "WWWDW" }, has: [/Four wins in/, /Liverpool, none for Manchester United/] },
  { id: "opp_winless", ctx: { oppForm: "DLDDL" }, has: [/haven't won any of their last five/] },
  { id: "own_unbeaten", ctx: { myForm: "WDWWD" }, has: [/unbeaten in their last five/] },
  { id: "clean_sheets", ctx: { results: [0, 0, 0, 1].map((c) => ({ venue: "home" as const, result: "W" as const, scored: 1, conceded: c })) }, has: [/last three games/] },
  { id: "scoring_run", ctx: { results: Array(6).fill({ venue: "home", result: "W", scored: 2, conceded: 1 }) }, has: [/last six games/] },
  { id: "ground_run", ctx: { results: Array(4).fill({ venue: "away", result: "D", scored: 1, conceded: 1 }) }, has: [/last four away games/] },
  { id: "table_gap", ctx: { table: table(row(11, 12), row(14, 11)) }, has: [/11th/, /14th/, /four clear/] },
];

Deno.test("each situation holds on its own facts, wins, and says what the inputs say", () => {
  for (const c of CASES) {
    const ctx = { ...base, ...c.ctx };
    const got = pickPreSay(ctx);
    eq(got?.id, c.id, `${c.id}: the situation that wins`);
    // The picked line is one of the situation's variants, and between them the variants carry the inputs.
    const variants = SITUATIONS.find((x) => x.id === c.id)!.say(ctx)!;
    ok(variants.includes(got!.line), `${c.id}: "${got!.line}" is one of its variants`);
    for (const re of c.has) ok(variants.some((v) => re.test(v)), `${c.id}: no variant matches ${re}: ${variants.join(" | ")}`);
  }
});

Deno.test("every line, every variant: no placeholder, no stray value, fits the card", () => {
  const sink: PreSayContext = {
    ...base, derby: true, trophy: true, target: "the quarter-finals", scorer: { name: "Haaland", goals: 9 },
    table: table(row(2, 20), row(3, 19)), myForm: "WWWWW", oppForm: "LLLLL",
    h2h: [{ date: "2026-05-03", mine: 3, theirs: 2, home: true }, { date: "2025-10-19", mine: 2, theirs: 1, home: false }, { date: "2025-01-05", mine: 2, theirs: 1, home: true }],
    results: Array(6).fill({ venue: "away", result: "W", scored: 2, conceded: 0 }),
  };
  let lines = 0;
  for (const s of SITUATIONS) {
    const said = s.say(sink) ?? [];
    // A variant too long for the card is dropped at run time, so one must fit.
    if (said.length > 0) ok(said.some((l) => l.length <= MAX_SAY), `${s.id}: no variant fits the card`);
    for (const l of said) {
      lines++;
      ok(!/[{}]|undefined|NaN|null|\[object|\s{2}|\bno points\b/.test(l), `${s.id}: stray value in "${l}"`);
      ok(/^[A-Z0-9]/.test(l) && /[.!]$/.test(l), `${s.id}: "${l}" is a sentence`);
      // A fact and a take, never a bare stat.
      ok((l.match(/[.!](\s|$)/g) ?? []).length >= 2, `${s.id}: "${l}" has no take`);
      ok(!/\bask him\b|\bhis mood\b|\bhe's in a\b/i.test(l), `${s.id}: "${l}" is about him`);
    }
  }
  ok(lines >= SITUATIONS.length, "every situation said something");
});

Deno.test("what a win does is stated between the two clubs and matches the points", () => {
  const say = (mine: number, theirs: number) =>
    pickPreSay({ ...base, table: table(row(9, mine), row(8, theirs)) })!.line;
  ok(/a win puts Manchester United above Liverpool/i.test(say(10, 11)), "a point behind: above");
  ok(/level with Liverpool on points/i.test(say(10, 13)), "three behind: level");
  ok(/cuts the gap to four points/i.test(say(10, 17)), "seven behind: four");
  ok(/three clear of Liverpool/i.test(say(10, 10)), "level: three clear");
  ok(/seven clear of Liverpool/i.test(say(14, 10)), "four ahead: seven clear");
  const gap = (mine: number, theirs: number) => SITUATIONS.find((s) => s.id === "table_gap")!.say({ ...base, table: table(row(9, mine), row(8, theirs)) })!.join(" | ");
  ok(/a point apart/.test(gap(10, 11)) && /level on points/.test(gap(10, 10)) && /four points apart/.test(gap(14, 10)), "the gap phrase")
});

Deno.test("a missing field skips its situation, and the generic line is the last fallback", () => {
  const generic = "Liverpool go in as favourites. A result there would be a bonus.";
  eq(renderPreSayLine({ ...base }, generic), generic, "nothing known: fallback");
  eq(pickPreSay({ ...base }), null, "nothing known: no situation");
  // A table with a club that has played four games says nothing about positions.
  eq(pickPreSay({ ...base, table: table(row(1, 12, 4), row(2, 10, 4)) }), null, "too early in the season");
  // A table-less cup tie still has its stake, a league-only fact does not leak into it.
  eq(pickPreSay({ ...base, league: false, scorer: { name: "Isak", goals: 7 }, oppForm: "DDDDD" }), null, "league facts stay in the league");
  // An old meeting, a draw, and a scorer on four are not worth saying.
  eq(pickPreSay({ ...base, h2h: [{ date: "2024-05-03", mine: 3, theirs: 2, home: true }] }), null, "meeting too old");
  eq(pickPreSay({ ...base, h2h: [{ date: "2026-05-03", mine: 1, theirs: 1, home: true }] }), null, "a draw is not a result to say");
  eq(pickPreSay({ ...base, scorer: { name: "Isak", goals: 4 } }), null, "four goals is not a threat");
  eq(pickPreSay({ ...base, results: [{ venue: "away", result: "W", scored: 1, conceded: 0 }] }), null, "one clean sheet is not a run");
});

Deno.test("deterministic per fixture and club, and the seed spreads the variants", () => {
  const ctx = { ...base, table: table(row(11, 12), row(14, 11)) };
  eq(pickPreSay(ctx), pickPreSay({ ...ctx }), "a re-run reads the same");
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) seen.add(pickPreSay({ ...ctx, seed: `${1000 + i}:x` })!.line);
  ok(seen.size === 2, `both variants appear across seeds, got ${seen.size}`);
  eq(pickPreSay({ ...ctx, seed: undefined })!.line, pickPreSay({ ...ctx, seed: undefined })!.line, "no seed: the first");
});
