// deno test backend/supabase/functions/team-page-generator/in-progress.test.ts
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { isBeingPlayed, withLiveFixture } from "./in-progress.ts";
import { extractNextFixture } from "./parsers.ts";

const fx = (id: number, date: string, opp: string) => ({
  fixture: { id, date, status: { short: "NS" } }, league: { id: 39, round: "Regular Season - 18" },
  teams: { home: { id: 42, name: "Arsenal" }, away: { id: id, name: opp } },
});
const leeds = fx(63, "2026-12-26T15:00:00Z", "Leeds"), spurs = fx(47, "2026-12-30T20:00:00Z", "Spurs");
const now = new Date("2026-12-26T16:05:00Z");
const next = (p: unknown, done = new Set<number>()) => extractNextFixture(p, 42, now, done)?.opponent;

Deno.test("a match in play stays the next fixture after the feed has dropped it", () => {
  const during = { response: [spurs] }, before = { response: [leeds, spurs] };
  assertEquals(next(withLiveFixture([during, before], 63)), "Leeds");
  assertEquals(next(withLiveFixture([during, before], null)), "Spurs", "whistle: on to the next one");
  assertEquals(withLiveFixture([before], 63), before, "still listed: untouched");
  assertEquals(withLiveFixture([during], 63), during, "never seen: untouched");
  assertEquals(withLiveFixture([{ response: [] }, before], null), before, "empty answer walked past");
  assertEquals(withLiveFixture([], 63), null);
});

Deno.test("being played: in-play statuses, and NS only just after kick-off", () => {
  const kickoff_time = "2026-12-26T16:00:00Z";
  assertEquals(isBeingPlayed({ status: "HT", kickoff_time }, now), true);
  assertEquals(isBeingPlayed({ status: "FT", kickoff_time }, now), false);
  assertEquals(isBeingPlayed({ status: "PST", kickoff_time }, now), false);
  assertEquals(isBeingPlayed({ status: "NS", kickoff_time }, now), true);
  assertEquals(isBeingPlayed({ status: "NS", kickoff_time: "2026-12-26T15:00:00Z" }, now), false);
});
