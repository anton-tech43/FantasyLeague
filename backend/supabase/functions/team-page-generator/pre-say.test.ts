// deno test --allow-read backend/supabase/functions/team-page-generator/pre-say.test.ts
//
// Real-shaped inputs: trimmed copies of three team_pages rows and their
// api_football_fixtures_last payloads as read on 2026-11-10.

import { pickPreSay, renderPreSayLine } from "../_shared/pre-say-lines.ts";
import { buildPreSayContext, isInjured, preMatchSay, type PreSayInput } from "./pre-say.ts";

function eq<T>(a: T, b: T, m: string): void {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
}
function ok(c: boolean, m: string): void {
  if (!c) throw new Error("assertion failed: " + m);
}

const fx = (date: string, league: number, home: [number, string], away: [number, string], goals: [number, number]) => ({
  fixture: { date, status: { short: "FT" } }, league: { id: league, name: "x", round: "Regular Season - 1" },
  teams: { home: { id: home[0], name: home[1] }, away: { id: away[0], name: away[1] } },
  goals: { home: goals[0], away: goals[1] }, score: { penalty: { home: null, away: null }, extratime: { home: null, away: null } },
});
const row = (team_id_api_football: number, rank: number, points: number) => ({ team_id_api_football, rank, points, played: 10 });
const filler = Array.from({ length: 18 }, (_, i) => row(1000 + i, i + 1, 30 - i));

/// Manchester United (33, 18th, 8 points) away at Liverpool (40, 4th, 18 points): a derby.
const UNITED: PreSayInput = {
  team: { id: "man_utd", api_football_id: 33, short_name: "Man Utd" },
  fixture: { opponent: "Liverpool", date: "2026-11-22T16:30:00+00:00", venue: "away", fixture_id: 1557473, opponent_api_id: 40, league_id: 39 },
  cards: {
    standings: { entries: [row(40, 4, 18), row(33, 18, 8), ...filler] },
    matchup: {
      fixture_id: 1557473,
      h2h: [
        { away: "Liverpool", date: "2026-05-03", home: "Manchester United", score: "3-2" },
        { away: "Manchester United", date: "2025-10-19", home: "Liverpool", score: "1-2" },
        { away: "Manchester United", date: "2025-01-05", home: "Liverpool", score: "2-2" },
      ],
    },
    rivalry: { rival: "Liverpool", text: "Liverpool: the big one. If [his name] supports Manchester United..." },
  },
  preMatch: { teamName: "Manchester United", opponentName: "Liverpool", venue: "away", myPosition: 18, oppPosition: 4, myForm: "DDLLD", oppForm: "LWWLW" },
  useEuro: false,
  lastPayloads: [{ response: [fx("2026-11-08T16:30:00+00:00", 39, [33, "Manchester United"], [66, "Aston Villa"], [4, 4])] }],
  scorer: { name: "Isak", goals: 7 },
  opponentShort: "Liverpool",
};

/// Tottenham (47, 11th, 12 points) at home to Ipswich (57, 14th, 11 points): nothing special, the table line.
const SPURS: PreSayInput = {
  team: { id: "spurs", api_football_id: 47, short_name: "Spurs" },
  fixture: { opponent: "Ipswich", date: "2026-11-21T15:00:00+00:00", venue: "home", fixture_id: 1557476, opponent_api_id: 57, league_id: 39 },
  cards: {
    standings: { entries: [row(47, 11, 12), row(57, 14, 11), ...filler] },
    matchup: {
      fixture_id: 1557476,
      h2h: [
        { away: "Tottenham", date: "2025-02-22", home: "Ipswich", score: "1-4" },
        { away: "Ipswich", date: "2024-11-10", home: "Tottenham", score: "1-2" },
      ],
    },
    rivalry: { rival: "Arsenal" },
  },
  preMatch: { teamName: "Tottenham Hotspur", opponentName: "Ipswich Town", venue: "home", myPosition: 11, oppPosition: 14, myForm: "DWWWL", oppForm: "WLDDL" },
  useEuro: false,
  lastPayloads: [{ response: [fx("2026-11-07T12:30:00+00:00", 39, [63, "Leeds"], [47, "Tottenham"], [1, 0])] }],
  scorer: { name: "Enciso", goals: 2 },
  opponentShort: "Ipswich",
};

// deno-lint-ignore no-explicit-any
const build = (i: PreSayInput) => buildPreSayContext(i as any);
const GENERIC = "generic fallback";

Deno.test("buildPreSayContext reads the page: table rows, derby, meetings from our side, results", () => {
  const c = build(UNITED);
  eq(c.table, { mine: { rank: 18, points: 8, played: 10 }, theirs: { rank: 4, points: 18, played: 10 }, size: 20 }, "table");
  eq(c.derby, true, "Liverpool is the rival");
  eq(c.h2h, [
    { date: "2026-05-03", mine: 3, theirs: 2, home: true },
    { date: "2025-10-19", mine: 2, theirs: 1, home: false },
    { date: "2025-01-05", mine: 2, theirs: 2, home: false },
  ], "meetings, our goals first, wherever the feed lists us");
  eq(c.results, [{ venue: "home", result: "D", scored: 4, conceded: 4 }], "results from the fixtures_last payload");
  eq(c.seed, "1557473:man_utd", "seed");
  eq(build(SPURS).derby, false, "Arsenal is not Ipswich");
});

Deno.test("a derby between 18th and 4th names both positions", () => {
  const line = pickPreSay(build(UNITED))!;
  eq(line.id, "derby", "derby first");
  ok(line.line.includes("18th") && line.line.includes("4th") && line.line.includes("Liverpool"), line.line);
  ok(!line.line.includes("[") && !/his name/.test(line.line), "the rivalry card's fan text never reaches the line");
});

Deno.test("the table line says what a win does, from the points in the table", () => {
  const c = build(SPURS);
  const got = pickPreSay(c)!;
  eq(got.id, "table_gap", "no meeting in range, no run, nobody in form");
  // 12 points against 11: a win is four clear (12 + 3 - 11), a point apart now.
  ok(got.line.includes("four clear of Ipswich"), got.line);
  ok(got.line.includes("11th") && got.line.includes("14th"), got.line);
  // Her names, one form per line: never "Tottenham Hotspur" against "Ipswich".
  ok(!got.line.includes("Tottenham") && !got.line.includes("Town"), got.line);
});

Deno.test("a missing table, or a cup opponent, falls back to the generic line", () => {
  const noTable = { ...SPURS, preMatch: { ...SPURS.preMatch, myPosition: null, oppPosition: null } };
  eq(renderPreSayLine(build(noTable), GENERIC), GENERIC, "positions are null unless both are in the table");
  const cup = { ...SPURS, fixture: { ...SPURS.fixture, league_id: 48 }, cards: { ...SPURS.cards, standings: { entries: [] }, matchup: undefined }, preMatch: { ...SPURS.preMatch, myPosition: null, oppPosition: null } };
  eq(renderPreSayLine(build(cup), GENERIC), GENERIC, "no table, no meetings: generic");
  const cupTie = { ...cup, preMatch: { ...cup.preMatch, knockoutLine: "Through to the last 16." } };
  ok(renderPreSayLine(build(cupTie), GENERIC).includes("the last 16"), "a cup tie says what the night decides");
  // A matchup card for another fixture is last week's: its meetings are not used.
  eq(build({ ...SPURS, fixture: { ...SPURS.fixture, fixture_id: 1 } }).h2h, [], "stale matchup");
});

Deno.test("a meeting whose names fit neither side is skipped, not guessed", () => {
  const odd = { ...SPURS, cards: { ...SPURS.cards, matchup: { fixture_id: 1557476, h2h: [{ away: "Norwich", date: "2026-05-03", home: "Watford", score: "1-0" }] } } };
  eq(build(odd).h2h, [], "unmatched names");
});

Deno.test("names are teams.short_name for both clubs, the feed name for a club outside our twenty", () => {
  const c = build(UNITED);
  eq([c.team, c.opp], ["Man Utd", "Liverpool"], "short names");
  const cup = { ...SPURS, opponentShort: undefined, preMatch: { ...SPURS.preMatch, opponentName: "Fleetwood Town" } };
  eq([build(cup).team, build(cup).opp], ["Spurs", "Fleetwood Town"], "an opponent we do not hold keeps the feed's name");
  // No short name on file: the display name, for both.
  eq(build({ ...SPURS, team: { id: "spurs", api_football_id: 47 }, opponentShort: null }).team, "Tottenham Hotspur", "display name");
});

Deno.test("a cup tie between two league sides never claims league points", () => {
  // Standings and positions present, but no knockout line (an unmapped round).
  const cup = { ...SPURS, fixture: { ...SPURS.fixture, league_id: 48 } };
  const line = renderPreSayLine(build(cup), GENERIC);
  ok(!/puts .* (above|clear|level)/.test(line), `no table claim in a cup tie: ${line}`);
});

Deno.test("say_facts: today's before kickoff, frozen after it, never another fixture's", async () => {
  // A cup fixture reads no scorer, so no database.
  // deno-lint-ignore no-explicit-any
  const a: any = { ...SPURS, fixture: { ...SPURS.fixture, league_id: 48 }, fallback: GENERIC };
  const ko = Date.parse(a.fixture.date), seed = build(a).seed;
  // deno-lint-ignore no-explicit-any
  const run = (prevFacts: unknown, now: number) => preMatchSay(null as any, { ...a, prevFacts }, now);
  eq((await run({ seed, team: "old" }, ko - 1)).say_facts?.team, "Spurs", "refreshed before kickoff");
  eq((await run({ seed, team: "old" }, ko + 1)).say_facts?.team, "old", "frozen once it has kicked off");
  eq((await run({ seed: "1:spurs", team: "old" }, ko + 1)).say_facts, undefined, "another fixture's facts are dropped");
});

Deno.test("an injured top scorer is not named", () => {
  const list = [{ name: "O. McBurnie", reason: "injured" }, { name: "P. Groß" }, { name: "Gabriel Magalhães" }];
  const out = (...n: Array<string | null>) => isInjured(n, list);
  eq([out("McBurnie"), out("Gross", "Pascal Gross"), out("Gabriel", "Gabriel Magalhaes")], [true, true, true], "by any name, accents aside");
  eq([out("Isak", "A. Isak", null), isInjured(["Isak"], null), isInjured(["Isak"], {})], [false, false, false], "not listed, or no list");
});
