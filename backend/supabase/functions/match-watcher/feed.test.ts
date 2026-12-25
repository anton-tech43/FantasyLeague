// deno test backend/supabase/functions/match-watcher/feed.test.ts
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { enrichPhotos, newestGoal, parseGoalEvents } from "./feed.ts";

const goal = (team: number, id: number, name: string, elapsed: number) =>
  ({ type: "Goal", detail: "Normal Goal", team: { id: team }, player: { id, name }, time: { elapsed, extra: null } });

Deno.test("a goal push never names the previous scorer while the events feed lags", () => {
  // Arsenal 2-0 Man Utd, 20 Dec 2026: the score is up, Hincapié's goal is not in the feed.
  const lagging = parseGoalEvents([goal(42, 1, "Christos Tzolis", 7)]);
  assertEquals(newestGoal(lagging, 42, 2), null);
  const caughtUp = parseGoalEvents([goal(42, 1, "Christos Tzolis", 7), goal(42, 2, "Piero Hincapié", 32)]);
  assertEquals(newestGoal(caughtUp, 42, 2)?.playerName, "Piero Hincapié");
  assertEquals(newestGoal(lagging, 33, 0), null);
});

Deno.test("a scorer goes by the league's display name, in the push and in the stored list", async () => {
  const legal = "Estêvão Willian Almeida de Oliveira Gonçalves";
  const db = { from: () => ({ select: () => ({ in: () => Promise.resolve({ data: [{ api_player_id: 9, known_as: "Estêvão" }] }) }) }) };
  const stored = [9, 10].map((playerApiId) => ({ side: "home" as const, player: legal, playerApiId, minute: 71, extra: null, isOwnGoal: false, isPenalty: false }));
  // deno-lint-ignore no-explicit-any
  const r = await enrichPhotos(db as any, stored as any);
  assertEquals(r.events.map((e) => e.player), ["Estêvão", legal]);
  assertEquals(parseGoalEvents([goal(49, 9, legal, 71)]).map(r.named)[0].playerName, "Estêvão");
});
