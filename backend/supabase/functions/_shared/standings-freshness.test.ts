import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { standingsFreshness } from "./standings-freshness.ts";

const row = (played: unknown, update?: unknown) => ({ all: { played }, update });

Deno.test("standingsFreshness: counts clubs below the most played", () => {
  // The 2026-11-08 shape: half the league on 10, half on 9.
  const rows = [row(10), row(10), row(9), row(9), row(10), row(9)];
  assertEquals(standingsFreshness(rows).clubs_on_fewer_games, 3);
});

Deno.test("standingsFreshness: a level table has no games in hand", () => {
  assertEquals(standingsFreshness([row(10), row(10)]).clubs_on_fewer_games, 0);
  assertEquals(standingsFreshness([]).clubs_on_fewer_games, 0);
});

Deno.test("standingsFreshness: newest update stamp wins, junk ignored", () => {
  const rows = [
    row(9, "2026-11-07T00:00:00+00:00"),
    row(9, "2026-11-08T00:00:00+00:00"),
    row(9, "not a date"),
    row(9, null),
    row("9"), // non-number played is skipped, not counted as fewer
  ];
  const f = standingsFreshness(rows);
  assertEquals(f.api_updated_at, "2026-11-08T00:00:00+00:00");
  assertEquals(f.clubs_on_fewer_games, 0);
});

Deno.test("standingsFreshness: no stamp at all is null", () => {
  assertEquals(standingsFreshness([row(1)]).api_updated_at, null);
});
