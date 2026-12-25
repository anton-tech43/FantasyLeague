// deno test backend/supabase/functions/match-watcher/live-detail.test.ts
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { parseLiveDetail } from "./live-detail.ts";

const now = new Date("2026-12-26T15:40:00Z");
const ev = (team: number, type: string, detail: string, name: string | null, elapsed: number, extra: number | null = null, comments: string | null = null) =>
  ({ team: { id: team }, type, detail, comments, player: { name }, time: { elapsed, extra } });
const item = {
  teams: { home: { id: 42 }, away: { id: 63 } },
  events: [
    ev(42, "Goal", "Normal Goal", "Saka", 12),
    ev(63, "Card", "Yellow Card", "Ampadu", 20),
    ev(63, "Card", "Second Yellow card", "Ampadu", 44),
    ev(42, "subst", "Substitution 1", "Rice", 46),
    ev(42, "Goal", "Missed Penalty", "Havertz", 45, 2),
    ev(63, "Var", "Goal Disallowed - offside", "Piroe", 60),
    ev(63, "Var", "Penalty confirmed", "Piroe", 61),
    ev(42, "Goal", "Penalty", "Saka", 120, 1, "Penalty Shootout"),
    ev(63, "Goal", "Missed Penalty", "Piroe", 120, 2, "Penalty Shootout"),
    ev(99, "Card", "Red Card", "Nobody", 70),
    null,
  ],
  statistics: [
    { team: { id: 63 }, statistics: [{ type: "Ball Possession", value: "39%" }, { type: "Total passes", value: 210 }] },
    { team: { id: 42 }, statistics: [{ type: "Ball Possession", value: "61%" }, { type: "Total passes", value: 402 }, { type: "Shots on Goal", value: 5 }] },
  ],
};

Deno.test("live detail: cards, missed penalties, VAR and the shootout; goals and subs left out", () => {
  const d = parseLiveDetail(item, null, now);
  assertEquals(d.events.map((e) => [e.side, e.kind, e.player, e.minute]), [
    ["away", "yellow", "Ampadu", 20],
    ["away", "red", "Ampadu", 44],
    ["home", "missed_penalty", "Havertz", 45],
    ["away", "goal_cancelled", "Piroe", 60],
    ["home", "shootout_scored", "Saka", 120],
    ["away", "shootout_missed", "Piroe", 120],
  ]);
  assertEquals(d.stats, { home: { possession: 61, passes: 402, onTarget: 5 }, away: { possession: 39, passes: 210 } });
});

Deno.test("live detail: an empty poll keeps the last reading", () => {
  const first = parseLiveDetail(item, null, now);
  const blip = parseLiveDetail({ teams: item.teams, events: [], statistics: [] }, first, new Date(now.getTime() + 600_000));
  assertEquals(blip.stats_at, now.toISOString(), "old numbers keep their own age");
  assertEquals(blip.events, first.events);
  assertEquals(blip.stats, first.stats);
  assertEquals(parseLiveDetail(null, null, now), { at: now.toISOString(), api: null, events: [], stats: null, stats_at: null });
});

Deno.test("live detail: a card taken back leaves the page", () => {
  const card = (detail: string, type = "Card") => ev(63, type, detail, "Ampadu", 20);
  const { teams } = item;
  const booked = parseLiveDetail({ teams, events: [card("Yellow Card")] }, null, now);
  assertEquals(booked.events.length, 1);
  // Withdrawn by the feed, which still lists the goal: not a blip.
  assertEquals(parseLiveDetail({ teams, events: [ev(42, "Goal", "Normal Goal", "Saka", 12)] }, booked, now).events, []);
  assertEquals(parseLiveDetail({ teams, events: [card("Red Card"), card("Red card cancelled", "Var")] }, null, now).events, []);
});

Deno.test("live detail: no shot on target is 0, an unlisted type stays missing", () => {
  const stats = (id: number, v: unknown) => ({ team: { id }, statistics: [{ type: "Ball Possession", value: "50%" }, { type: "Shots on Goal", value: v }] });
  const d = parseLiveDetail({ teams: item.teams, statistics: [stats(42, 5), stats(63, null)] }, null, now);
  assertEquals(d.stats, { home: { possession: 50, onTarget: 5 }, away: { possession: 50, onTarget: 0 } });
});

Deno.test("live detail: one dismissal or ruled-out goal sent twice is one row", () => {
  const d = parseLiveDetail({
    ...item,
    events: [
      ev(63, "Card", "Second Yellow card", "Ampadu", 44), ev(63, "Card", "Red Card", "Ampadu", 44),
      ev(63, "Var", "Goal Disallowed - offside", "Piroe", 60), ev(63, "Var", "Goal cancelled", "Piroe", 61),
      ev(63, "Var", "Goal cancelled", "Piroe", 80),
    ],
  }, null, now);
  assertEquals(d.events.map((e) => [e.kind, e.minute]), [["red", 44], ["goal_cancelled", 60], ["goal_cancelled", 80]]);
});
