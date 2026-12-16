// The Champions League night watch path (docs/CL_NIGHT_DESIGN.md): what a poll
// may push, who gets a bell, the stat-fetch cap, the dry run.
//   deno test -A backend/supabase/functions/match-watcher/watch-night.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { ALL_TEMPLATES, type TakeMoment } from "../_shared/match-take.ts";
import { renderWatchPush } from "../_shared/watch-push.ts";
import type { ApiFixture } from "./feed.ts";
import { MAX_STAT_FETCHES, neutralLine, pickStatFetches, standingsLine } from "./watch-line.ts";
import { type BellDevice, deliver, POLLED, receivesBell, scorerFor, stepWatch, type WatchRow, watchPushMode } from "./watch-night.ts";

const KICKOFF = "2026-12-16T20:00:00+00:00";
const NOW = new Date("2026-12-16T21:50:00Z"); // 21:50 London: a result is still news

function fx(status: string, h: number | null, a: number | null, elapsed: number | null = null, round = "League Stage - 6"): ApiFixture {
  return {
    fixture: { id: 1001, status: { short: status, elapsed }, date: KICKOFF },
    league: { id: 2, name: "UEFA Champions League", season: 2026, round },
    teams: { home: { id: 505, name: "Inter" }, away: { id: 541, name: "Real Madrid" } },
    goals: { home: h, away: a },
  };
}
const row = (status: string, h: number | null, a: number | null, markers: string[] = [POLLED]): WatchRow =>
  ({ fixture_id: 1001, status, home_goals: h, away_goals: a, markers });
const events = (prior: WatchRow | null, f: ApiFixture) => stepWatch(prior, f, NOW).pushes.map((p) => p.marker);

Deno.test("first observation is silent: no row, or the seed's row never polled", () => {
  assertEquals(events(null, fx("2H", 2, 1, 60)), []);
  assertEquals(events(row("NS", null, null, []), fx("1H", 1, 0, 12)), []);
  const s = stepWatch(row("NS", null, null, []), fx("1H", 1, 0, 31), NOW);
  assertEquals(s.moment, null, "no take moment on a first poll either");
  assert(s.markersAdd.includes(POLLED), "the first poll marks the row as seen");
  assertEquals("markers" in s.row, false, "markers are merged by add/remove, never upserted whole");
});

Deno.test("transitions: kickoff, goal, half time, full time, each once", () => {
  assertEquals(events(row("NS", null, null), fx("1H", 0, 0, 1)), ["WATCH_KICK"]);
  assertEquals(events(row("1H", 0, 0), fx("1H", 1, 0, 23)), ["WATCH_GOAL:1-0"]);
  assertEquals(stepWatch(row("1H", 0, 0), fx("1H", 0, 1, 23), NOW).pushes[0].side, "away");
  assertEquals(events(row("1H", 1, 0), fx("HT", 1, 0, 45)), ["WATCH_HT"]);
  assertEquals(events(row("2H", 1, 1), fx("FT", 1, 1, 90)), ["WATCH_FT"]);
  assertEquals(events(row("1H", 0, 0, [POLLED, "WATCH_GOAL:1-0"]), fx("1H", 1, 0, 24)), [], "a claimed marker never re-sends");
  assertEquals(events(row("1H", 1, 0), fx("1H", 1, 0, 30)), [], "nothing changed, nothing sent");
  assertEquals(events(row("HT", 1, 0), fx("2H", 1, 0, 46)), [], "the second half starting is not a push");
});

Deno.test("full time after 23:30 London is corrected silently", () => {
  assertEquals(stepWatch(row("2H", 1, 1), fx("FT", 1, 1, 90), new Date("2026-12-16T23:45:00Z")).pushes, []);
});

Deno.test("a goal ruled out: two polls, then WATCH_VAR, and the goal can push again", () => {
  const first = stepWatch(row("2H", 1, 0, [POLLED, "WATCH_GOAL:1-0"]), fx("2H", 0, 0, 70), NOW);
  assertEquals(first.pushes, [], "the first poll below a pushed goal only waits");
  const markers = first.markers;
  assertEquals(first.markersRemove, [], "the goal marker is kept one poll longer");
  assert(markers.some((m) => m.startsWith("VAR_WAIT:1-0")), markers.join(","));
  const second = stepWatch(row("2H", 0, 0, markers), fx("2H", 0, 0, 71), NOW);
  assertEquals(second.pushes.map((p) => p.marker), ["WATCH_VAR:1-0"]);
  assert(second.markersRemove.includes("WATCH_GOAL:1-0"), "a new 1-0 must be able to push");
  const blip = stepWatch(row("2H", 0, 0, markers), fx("2H", 1, 0, 71), NOW);
  assertEquals(blip.pushes, [], "a score back up cancels the wait and does not re-push the goal");
});

Deno.test("terminal statuses release the bells; a level final is held, not finished", () => {
  assertEquals(stepWatch(row("2H", 1, 0), fx("FT", 1, 0, 90), NOW).terminal, true);
  assertEquals(stepWatch(row("NS", null, null), fx("PST", null, null), NOW).terminal, true);
  assertEquals(stepWatch(row("1H", 0, 0), fx("HT", 0, 0, 45), NOW).terminal, false);
  assertEquals(stepWatch(row("FT", 1, 0), fx("FT", 1, 0, 90), NOW).terminal, true, "released every tick it is over (idempotent)");
  const final = stepWatch(row("ET", 1, 1), fx("FT", 1, 1, 120, "Final"), NOW);
  assertEquals([final.status, final.terminal, final.pushes.length], ["BT", false, 0]);
});

Deno.test("bells: only the phone that set one, and the club push wins for a follower", () => {
  const d = (tier: number, team_ids: string[], bells = [1001]): BellDevice =>
    ({ apns_token: "t", tier, team_ids, watch_fixture_ids: bells });
  const sides = ["arsenal"];
  assertEquals(receivesBell(d(2, [], []), 1001, sides, "goal", "Round of 16"), false, "no bell, no push");
  assertEquals(receivesBell(d(1, ["chelsea"]), 1001, sides, "goal", "Round of 16"), true, "a bell, every tier");
  for (const ev of ["kickoff", "goal", "var", "ht", "ft"] as const) {
    assertEquals(receivesBell(d(2, ["arsenal"]), 1001, sides, ev, "League Stage - 6"), false, `Match-fit follower, ${ev}: club push`);
  }
  // Light: the club path sends goals and the result, not kickoff or half time.
  assertEquals(receivesBell(d(1, ["arsenal"]), 1001, sides, "kickoff", "League Stage - 6"), true);
  assertEquals(receivesBell(d(1, ["arsenal"]), 1001, sides, "ht", "League Stage - 6"), true);
  assertEquals(receivesBell(d(1, ["arsenal"]), 1001, sides, "goal", "League Stage - 6"), false);
  assertEquals(receivesBell(d(1, ["arsenal"]), 1001, sides, "ft", "League Stage - 6"), false);
  assertEquals(receivesBell(d(1, ["arsenal"]), 1001, [], "goal", "League Stage - 6"), true, "no club push for that fixture");
  assertEquals(receivesBell({ apns_token: "t", tier: 3, team_id: "arsenal", team_ids: null, watch_fixture_ids: [1001] }, 1001, sides, "goal", undefined), false, "legacy scalar");
});

Deno.test("neutral copy: home side first, the body never repeats the title", () => {
  const c = { home: "Inter", away: "Real Madrid", homeGoals: 1, awayGoals: 0 };
  assertEquals(renderWatchPush("kickoff", c), { title: "Kick-off: Inter v Real Madrid", body: "Under way." });
  assertEquals(renderWatchPush("goal", { ...c, scorer: "L. Martínez 23'." }), { title: "GOAL: Inter 1-0 Real Madrid", body: "L. Martínez 23'." });
  assertEquals(renderWatchPush("goal", { ...c, scorer: null, scoredBy: "Inter" }).body, "Inter score.");
  assertEquals(renderWatchPush("var", { ...c, homeGoals: 0, who: "" }), { title: "No goal: Inter 0-0 Real Madrid", body: "That goal was ruled out by VAR." });
  assertEquals(renderWatchPush("ht", c), { title: "Inter 1-0 Real Madrid", body: "Half time." });
  assertEquals(renderWatchPush("ft", { ...c, homeGoals: 1, awayGoals: 1, pens: { home: 4, away: 3 } }).title, "Inter 1-1 Real Madrid (4-3 on pens)");
  // The take templates speak about a named side, so one line serves both.
  for (const t of ALL_TEMPLATES) assert(!/\b(we|our|ours|us|you|your)\b/i.test(t), `not neutral: ${t}`);
  assertEquals(neutralLine("ht", 1001, { apiId: 505, name: "Inter", goals: 0 }, { apiId: 541, name: "Real Madrid", goals: 0 }, new Map(), null, null, undefined), null, "no stats, silence");
});

Deno.test("stat fetches: at most four a tick, full time and half time first", () => {
  const moments = (["30", "70", "ht", "30", "ft", "70"] as const).map((m, i) => ({ id: i, moment: m as TakeMoment | null }));
  const picked = pickStatFetches([...moments, { id: 9, moment: null }]);
  assertEquals(picked.length, MAX_STAT_FETCHES);
  assertEquals(picked.map((p) => p.moment), ["ft", "ht", "70", "70"]);
});

Deno.test("dry run unless WATCH_PUSH_ENABLED is 1: nothing is sent", async () => {
  assertEquals(watchPushMode(undefined), "dry_run");
  assertEquals(watchPushMode("true"), "dry_run");
  assertEquals(watchPushMode("1"), "live");
  let calls = 0;
  const send = () => { calls++; return Promise.resolve({ success: true }); };
  assertEquals((await deliver("dry_run", ["a", "b"], send)).sent, 0);
  assertEquals(calls, 0);
  assertEquals((await deliver("live", ["a", "b"], send)).sent, 2);
  assertEquals(calls, 2);
});

Deno.test("before kickoff: the two league-phase places, else nothing", () => {
  const table = { response: [{ league: { standings: [[
    { rank: 3, team: { id: 505 }, all: { played: 5 } },
    { rank: 21, team: { id: 541 }, all: { played: 5 } },
  ]] } }] };
  assertEquals(standingsLine(table, "League Stage - 6", 505, 541), "3rd v 21st");
  assertEquals(standingsLine(table, "Round of 16", 505, 541), null, "a knockout round has no table line");
  assertEquals(standingsLine(table, "League Stage - 6", 505, 999), null);
  const fresh = { response: [{ league: { standings: [[{ rank: 1, team: { id: 505 }, all: { played: 0 } }, { rank: 2, team: { id: 541 }, all: { played: 0 } }]] } }] };
  assertEquals(standingsLine(fresh, "League Stage - 1", 505, 541), null, "nobody has played");
  assertEquals(standingsLine(null, "League Stage - 6", 505, 541), null);
});

Deno.test("kickoff only on the whistle: a 1H first seen past 5' sends no Kick-off", () => {
  assertEquals(events(row("NS", null, null), fx("1H", 0, 0, 5)), ["WATCH_KICK"]);
  assertEquals(events(row("NS", null, null), fx("1H", 0, 0, 12)), []);
});

Deno.test("the line clears on entering half time or the end; not on a later poll", () => {
  assertEquals(stepWatch(row("1H", 1, 0), fx("HT", 1, 0, 45), NOW).clearLine, true);
  assertEquals(stepWatch(row("2H", 1, 1), fx("FT", 1, 1, 90), NOW).clearLine, true);
  assertEquals(stepWatch(row("ET", 2, 2), fx("PEN", 2, 2, 120, "Final"), NOW).clearLine, true, "extra time: no ft take, still cleared");
  assertEquals(stepWatch(row("HT", 1, 0), fx("HT", 1, 0, 45), NOW).clearLine, false);
  assertEquals(stepWatch(row("1H", 1, 0), fx("1H", 1, 0, 33), NOW).clearLine, false);
});

Deno.test("scorer named only when that side's list matches its score", () => {
  const ev = (teamApiId: number, playerName: string, minute: number) =>
    ({ teamApiId, playerName, minute, extra: null, isOwnGoal: false, isPenalty: false });
  assertEquals(scorerFor([ev(505, "Lautaro", 23)], "home", fx("1H", 1, 0, 24)), "Lautaro 23'.");
  assertEquals(scorerFor([ev(505, "Lautaro", 23)], "home", fx("2H", 2, 0, 60)), null, "lagging list: the previous scorer would be named");
  assertEquals(scorerFor([ev(505, "Lautaro", 23), ev(541, "Mbappé", 50)], "both", fx("2H", 1, 1, 51)), null);
  assertEquals(renderWatchPush("goal", { home: "Inter", away: "Real Madrid", homeGoals: 2, awayGoals: 0, scorer: null, scoredBy: "Inter" }).body, "Inter score.");
});
