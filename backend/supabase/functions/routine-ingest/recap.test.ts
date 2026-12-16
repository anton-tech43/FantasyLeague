// deno test backend/supabase/functions/routine-ingest/recap.test.ts
//
// The recap actions through routine-ingest's handler, against a fake PostgREST
// that serves the real round of 12-14 Dec 2026 (_shared/recap-facts.fixture.json).
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handle } from "./ingest.ts";
import { weekOfFrom } from "./recap.ts";

const fx = JSON.parse(Deno.readTextFileSync(new URL("../_shared/recap-facts.fixture.json", import.meta.url)));
const KEY = "k".repeat(64);
const ENV = { ingestKey: KEY, supabaseUrl: "https://db.test", serviceKey: "svc" };
const NOW = new Date("2026-12-14T08:05:00Z");

function fake(o: { prose?: unknown; nextKick?: string; noHull?: boolean } = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const f = (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const path = url.replace("https://db.test/rest/v1/", "");
    calls.push({ method, path, body: init.body ? JSON.parse(init.body as string) : undefined });
    const ok = (b: unknown, status = 200, h: Record<string, string> = {}) =>
      Promise.resolve(new Response(b === null ? null : JSON.stringify(b), { status, headers: { "Content-Type": "application/json", ...h } }));
    if (path.startsWith("teams?")) return ok(fx.teams);
    if (path.startsWith("match_status_state?") && path.includes("kickoff_time=gte.")) {
      return ok(o.nextKick ? [{ kickoff_time: o.nextKick }] : []);
    }
    if (path.startsWith("match_status_state?")) {
      return ok(o.noHull ? fx.matches.filter((m: { fixture_id: number }) => m.fixture_id !== 1557512) : fx.matches);
    }
    if (path.startsWith("raw_fetch_logs?source=eq.api_football_standings")) {
      assert(!path.includes("->0"), "no array index in the URL");
      return ok([{ fetched_at: fx.standings.fetched_at, data: { response: [{ league: { standings: [fx.standings.table] } }] } }]);
    }
    if (path.startsWith("raw_fetch_logs?source=eq.api_football_fixtures_next&select=fetched_at")) {
      return ok([{ fetched_at: fx.fixtures_next[0].fetched_at }]);
    }
    if (path.startsWith("raw_fetch_logs?source=eq.api_football_fixtures_next")) return ok(fx.fixtures_next);
    if (path.startsWith("weekly_recaps?week_of=")) return ok(o.prose === undefined ? [] : [{ prose: o.prose }]);
    return ok(null, 201);
  };
  return { f, calls };
}
async function call(action: string, data: unknown, o = {}) {
  const fk = fake(o);
  const r = await handle(new Request("https://fn.test/routine-ingest", {
    method: "POST", headers: { "x-routine-key": KEY }, body: JSON.stringify({ action, data }),
  }), ENV, fk.f, () => NOW);
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null, writes: fk.calls.filter((c) => c.method === "POST") };
}

Deno.test("recap_facts: this week's facts and whether prose landed", async () => {
  const r = await call("recap_facts", {});
  assertEquals(r.status, 200);
  assertEquals(r.body.facts.week_of, "2026-12-14");
  assertEquals(r.body.facts.surprises[0].fixture_id, 1557509);
  assertEquals(r.body.has_prose, false);
  assertEquals((await call("recap_facts", {}, { prose: { three_lines: ["a", "b", "c"] } })).body.has_prose, true);
  assertEquals(r.writes.length, 0);
});

Deno.test("recap_facts: a snapshot taken after next week's first game gives no table", async () => {
  const r = await call("recap_facts", {}, { nextKick: "2026-12-13T00:00:00Z" });
  assertEquals(r.body.facts.table, null);
  assertEquals(r.body.facts.matches.length, 10);
});

Deno.test("upsert_recap: stores facts computed here, never the caller's", async () => {
  const prose = {
    three_lines: ["Villa won 6-0 at Coventry.", "City and Chelsea drew 3-3.", "Arsenal are top."],
    surprises: [{ fixture_id: 1557509, line: "Villa scored six at Coventry." }],
    matches: [{ fixture_id: 1557514, line: "Nothing at Anfield." }],
  };
  const r = await call("upsert_recap", { week_of: "2026-12-14", prose, facts: { matches: [] } });
  assertEquals(r.status, 201);
  assertEquals(r.writes.length, 1);
  assert(r.writes[0].path.startsWith("weekly_recaps?on_conflict=week_of"));
  const row = r.writes[0].body as Record<string, any>;
  assertEquals(row.facts.matches.length, 10);
  assertEquals(row.prose, prose);
  assertEquals(Object.keys(row).sort(), ["facts", "generated_at", "league_id", "prose", "week_of"]);
});

Deno.test("upsert_recap: no prose writes the facts and leaves the prose column alone", async () => {
  const r = await call("upsert_recap", { prose: null });
  assertEquals(r.status, 201);
  assertEquals("prose" in (r.writes[0].body as object), false);
});

Deno.test("upsert_recap: refuses prose about another week, a non-surprise, a bad shape", async () => {
  const bad = [
    { matches: [{ fixture_id: 1557491, line: "Coventry v Ipswich was last week." }] },
    { surprises: [{ fixture_id: 1557514, line: "Liverpool 0-0 Leeds is no surprise." }] },
    { three_lines: ["only one"] },
    { three_lines: ["a", "b", "x".repeat(300)] },
    { headline: "not a field" },
    { matches: [{ fixture_id: 1557514, line: "one" }, { fixture_id: 1557514, line: "twice" }] },
  ];
  for (const prose of bad) {
    const r = await call("upsert_recap", { prose });
    assertEquals(r.status, 400, JSON.stringify(prose));
    assertEquals(r.writes.length, 0);
  }
});

Deno.test("recap_facts: Hull v Spurs, not yet in match_status_state on Monday morning, comes from the cache", async () => {
  const r = await call("recap_facts", {}, { noHull: true });
  assertEquals(r.body.facts.matches.length, 10);
  const hull = r.body.facts.matches.find((m: { fixture_id: number }) => m.fixture_id === 1557512);
  assertEquals([hull.finished, hull.status, hull.score], [false, "NS", null]);
  assert(r.body.facts.table, "the standings select still finds the table");
});

Deno.test("upsert_recap: prose is plain text", async () => {
  for (const line of ["<b>Villa</b> won.", "Villa [won](https://x.test).", "See https://x.test"]) {
    assertEquals((await call("upsert_recap", { prose: { matches: [{ fixture_id: 1557514, line }] } })).status, 400, line);
  }
});

Deno.test("upsert_recap: week_of must be a recent Monday, never a future one", async () => {
  for (const w of ["2026-12-15", "2026-11-30", "14/12/2026", "2026-12-21"]) assertEquals((await call("upsert_recap", { week_of: w })).status, 400, w);
  assertEquals(weekOfFrom(undefined, new Date("2026-12-16T10:00:00Z")), "2026-12-14");
});

Deno.test("any other action is still unknown", async () => {
  assertEquals((await call("recap_delete", {})).status, 400);
});
