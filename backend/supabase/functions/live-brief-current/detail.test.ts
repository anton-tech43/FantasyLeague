// deno test backend/supabase/functions/live-brief-current/detail.test.ts
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { buildDetail } from "./detail.ts";

const goal = (side: "home" | "away", player: string, minute: number, extra: number | null = null, o: Record<string, boolean> = {}) =>
  ({ side, player, minute, extra, isOwnGoal: false, isPenalty: false, ...o });
const base = {
  home_team_id: "arsenal", away_team_id: "leeds", home_goals: 2, away_goals: 1,
  goal_events: [goal("home", "Saka", 45, 2, { isPenalty: true }), goal("away", "Gabriel", 60, null, { isOwnGoal: true }), goal("home", " Rice", 12)],
};
const nameOf = (id: string) => ({ arsenal: "Arsenal", leeds: "Leeds" } as Record<string, string>)[id];

Deno.test("detail: one timeline in match order, goals from the held list, an own goal unnamed", () => {
  const d = buildDetail({
    ...base,
    live_detail: {
      api: { home: 42, away: 63 },
      events: [
        { side: "home", kind: "shootout_scored", player: "Saka", minute: 1, extra: null },
        { side: "away", kind: "yellow", player: "Ampadu", minute: 45, extra: 1 },
      ],
      stats: { home: { possession: 61, passes: 402, onTarget: 5 }, away: { possession: 39, passes: 210 } },
    },
  }, nameOf);
  assertEquals(d.events.map((e) => `${e.minute} ${e.side} ${e.kind} ${e.player}`), [
    "12' home goal Rice", "45+1' away yellow Ampadu", "45+2' home penalty Saka",
    "60' away own_goal null", " home shootout_scored Saka",
  ]);
  assertEquals(d.possession, { home: 61, away: 39 });
  assertEquals(d.passes, { home: 402, away: 210 });
  assertEquals(d.shots_on_target, null, "one side missing: no pair");
  assertEquals(d.home, { id: "arsenal", name: "Arsenal", api_id: 42, goals: 2 });
});

Deno.test("detail: before the first reading there is still a score and the goals", () => {
  const d = buildDetail({ ...base, goal_events: null, live_detail: null }, nameOf);
  assertEquals(d.events, []);
  assertEquals(d.possession, null);
});

Deno.test("detail: numbers older than ten minutes are not shown", () => {
  const stats = { home: { possession: 61 }, away: { possession: 39 } };
  const stats_at = "2026-12-26T13:00:00Z";
  const seen = (now: string) => buildDetail({ ...base, live_detail: { stats_at, stats } }, nameOf, new Date(now)).possession;
  assertEquals(seen("2026-12-26T13:09:00Z"), { home: 61, away: 39 });
  assertEquals(seen("2026-12-26T13:11:00Z"), null);
});
