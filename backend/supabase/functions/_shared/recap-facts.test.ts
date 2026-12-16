// recap-facts.test.ts — the weekly recap's facts from the real round of
// 12-14 Dec 2026 (recap-facts.fixture.json, exported read-only).
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { buildRecapFacts, londonToUtc, MAX_SURPRISES, mondayOf, recapWindow, SURPRISE_FLOOR } from "./recap-facts.ts";

const fx = JSON.parse(Deno.readTextFileSync(new URL("./recap-facts.fixture.json", import.meta.url)));
const facts = buildRecapFacts(fx.week_of, fx.matches, fx.teams, fx.standings);

Deno.test("every Premier League match of the week, in kickoff order", () => {
  assertEquals(facts.matches.length, 10);
  assert(facts.matches.every((m) => m.finished && m.score && m.how));
  const ks = facts.matches.map((m) => Date.parse(m.kickoff));
  assertEquals(ks, [...ks].sort((a, b) => a - b));
});

Deno.test("Villa 6-0 at Coventry and City 3-3 Chelsea lead the surprises", () => {
  const ids = facts.surprises.map((s) => s.fixture_id);
  assertEquals(ids.slice(0, 2), [1557509, 1557515]);
  // The leader beating 8th 4-1 at home after four draws is not out of the ordinary.
  assert(!ids.includes(1557507));
  // Palace, 20th, winning after four winless games is; the form is cut short, so "at least".
  const palace = facts.surprises.find((s) => s.fixture_id === 1557510)!;
  assertEquals(palace.why, "Crystal Palace had gone at least four league games without a win");
  assertEquals(facts.surprises[0].fact, "Aston Villa won 6-0 at Coventry");
  assertEquals(facts.surprises[1].fact, "Man City 3-3 Chelsea");
  assert(facts.surprises.length <= MAX_SURPRISES);
  assert(facts.surprises.every((s) => s.score >= SURPRISE_FLOOR));
  // Liverpool 0-0 Leeds is the dullest game of the week and never a surprise.
  assert(!ids.includes(1557514));
});

Deno.test("how it went is classifyFinish's reading", () => {
  const city = facts.matches.find((m) => m.fixture_id === 1557515)!;
  assertEquals(city.how!.situation, "draw_goals");
  assertEquals(city.how!.winner, null);
  const villa = facts.matches.find((m) => m.fixture_id === 1557509)!;
  assertEquals(villa.how!.situation, "win_big");
  assertEquals(villa.how!.line, "Aston Villa won by six");
  assertEquals(villa.goals.length, 6);
  assert(villa.goals.every((g) => g.side === "away" && /^\d+(\+\d+)?'$/.test(g.minute)));
});

Deno.test("the table after the week equals the real table two days later", () => {
  const apiToSlug = new Map(fx.teams.map((t: { api_football_id: number; id: string }) => [t.api_football_id, t.id]));
  const real = new Map(fx.standings_after.table.map((r: { id: number }) => [apiToSlug.get(r.id), r]));
  assertEquals(facts.table!.rows.length, 20);
  for (const r of facts.table!.rows) {
    const x = real.get(r.id) as { rank: number; points: number; played: number; goalsDiff: number };
    assertEquals([r.id, r.rank, r.points, r.played, r.gd], [r.id, x.rank, x.points, x.played, x.goalsDiff]);
  }
  // Hull's Monday win over Spurs came after the snapshot and is added, not taken away.
  const hull = facts.table!.rows.find((r) => r.id === "hull")!;
  assertEquals([hull.rank_before, hull.rank], [9, 6]);
  assertEquals(facts.table!.climbers[0].id, "hull");
});

Deno.test("a Monday-night game match_status_state has not got comes from the cached fixtures", () => {
  // Live at Monday 08:00 there is no row for Hull v Spurs yet: only the cache knows it.
  const early = fx.matches.filter((m: { fixture_id: number }) => m.fixture_id !== 1557512);
  const cached = fx.fixtures_next.flatMap((r: { response: unknown[] }) => r.response);
  assertEquals(buildRecapFacts(fx.week_of, early, fx.teams, fx.standings).matches.length, 9);
  const f = buildRecapFacts(fx.week_of, early, fx.teams, fx.standings, cached);
  assertEquals(f.matches.length, 10); // the next round's fixtures in the cache stay out
  assertEquals(f.matches.at(-1)!.status, "NS");
  const hull = f.matches.find((m) => m.fixture_id === 1557512)!;
  assertEquals([hull.finished, hull.score, hull.how, hull.goals.length], [false, null, null, 0]);
  assertEquals(f.table!.rows.find((r) => r.id === "hull")!.played, 14);
});

Deno.test("no standings: matches and surprises still come, the table is null", () => {
  const f = buildRecapFacts(fx.week_of, fx.matches, fx.teams, null);
  assertEquals(f.table, null);
  assertEquals(f.matches.length, 10);
  assertEquals(f.surprises[0].fixture_id, 1557509);
});

Deno.test("the week runs from last Monday 08:00 London to the end of this Monday", () => {
  const w = recapWindow("2026-12-14");
  assertEquals([w.from.toISOString(), w.to.toISOString()], ["2026-12-07T08:00:00.000Z", "2026-12-15T00:00:00.000Z"]);
  assertEquals(londonToUtc("2026-07-06", 8).toISOString(), "2026-07-06T07:00:00.000Z"); // BST
  assertEquals(mondayOf(new Date("2026-12-14T08:00:00Z")), "2026-12-14");
  assertEquals(mondayOf(new Date("2026-12-16T10:00:00Z")), "2026-12-14");
  assertEquals(mondayOf(new Date("2026-12-13T23:30:00Z")), "2026-12-07"); // still Sunday in London
});

Deno.test("two matches in a week: the second sees the first's result in the form", () => {
  // Palace play again on the Tuesday and win: their winless run already ended on Sunday.
  const again = { ...fx.matches.find((m: { fixture_id: number }) => m.fixture_id === 1557510), fixture_id: 9000001,
    home_team_id: "crystal_palace", away_team_id: "ipswich", home_goals: 1, away_goals: 0, goal_events: [],
    kickoff_time: "2026-12-14T19:45:00+00:00", fired_finished_at: "2026-12-14T21:40:00+00:00" };
  const f = buildRecapFacts(fx.week_of, [...fx.matches, again], fx.teams, fx.standings);
  const runs = f.surprises.filter((s) => s.kinds.includes("run_ended") && s.why.startsWith("Crystal Palace"));
  assertEquals(runs.map((s) => s.fixture_id), [1557510]);
});
