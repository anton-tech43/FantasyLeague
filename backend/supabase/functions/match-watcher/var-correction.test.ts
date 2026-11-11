// Deno tests for the "goal ruled out" correction push.
//   deno test -A backend/supabase/functions/match-watcher/var-correction.test.ts
//
// The replay models tick.ts's marker handling around stepVar: trim/wait, then
// merge_fixture_markers (add this tick's list, remove what it retired), then
// the claims (claim_fixture_marker) of the goal push and the correction.

import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { detectGoal, reconcileGoalEvents, type StoredGoalEvent } from "../_shared/goal-push.ts";
import { minTierForLiveEvent } from "../_shared/push-tiers.ts";
import { renderVarPush, varLine } from "../_shared/var-push.ts";
import { rulingOut, stepVar } from "./var-correction.ts";
import fixture from "./var-correction.fixture.json" with { type: "json" };

interface Poll { t: string; home: number; away: number; minute?: number; scorer?: string; live?: boolean }
interface Sent { t: string; score: string; who: string }

/// Replay polls through the same steps tick.ts takes. Returns the goal pushes
/// that were claimed and the corrections that were queued and claimed.
function replay(polls: Poll[], seed: { markers?: string[]; goals?: [number, number]; events?: StoredGoalEvent[] } = {}) {
  let db: string[] = [...(seed.markers ?? [])];
  let prior: { home_goals: number; away_goals: number; goal_events: StoredGoalEvent[] } | null = seed.goals
    ? { home_goals: seed.goals[0], away_goals: seed.goals[1], goal_events: seed.events ?? [] }
    : null;
  const goals: string[] = [];
  const corrections: Sent[] = [];
  const claim = (m: string) => { if (db.includes(m)) return false; db.push(m); return true; };
  for (const p of polls) {
    const live = p.live ?? true;
    const step = stepVar(db, prior, p.home, p.away, live);
    const kept = step.markers;
    let events = prior?.goal_events ?? [];
    if (prior && p.home + p.away > prior.home_goals + prior.away_goals) {
      const side = detectGoal(prior.home_goals, prior.away_goals, p.home, p.away) as "home" | "away";
      events = reconcileGoalEvents(
        [...events, { side, player: p.scorer ?? null, playerApiId: p.scorer ? 1 : null, minute: p.minute ?? null, extra: null, isOwnGoal: false, isPenalty: false }],
        p.home, p.away,
      );
    } else if (prior && (p.home < prior.home_goals || p.away < prior.away_goals)) {
      events = reconcileGoalEvents(events, p.home, p.away);
    }
    const goalMarker = prior && detectGoal(prior.home_goals, prior.away_goals, p.home, p.away) ? `GOAL_PUSH:${p.home}-${p.away}` : null;
    // merge_fixture_markers: add the tick's list, remove what it retired.
    const retired = db.filter((m) => !kept.includes(m));
    db = [...new Set([...db, ...kept])].filter((m) => !retired.includes(m));
    if (prior === null && p.home + p.away === 0) { /* first sight of a 0-0 */ }
    if (goalMarker && claim(goalMarker)) goals.push(`${p.t} ${p.home}-${p.away}`);
    if (step.push && claim(`VAR_PUSH:${step.push.score}`)) corrections.push({ t: p.t, score: step.push.score, who: step.push.who });
    prior = { home_goals: p.home, away_goals: p.away, goal_events: events as StoredGoalEvent[] };
  }
  return { goals, corrections, markers: db };
}

const pushed1_0: Poll[] = [{ t: "t0", home: 0, away: 0 }, { t: "t1", home: 1, away: 0, minute: 30, scorer: "Pedri" }];

Deno.test("real cases: one correction per ruled-out goal, and the goal pushes match what went out", () => {
  for (const c of fixture.cases) {
    const r = replay(c.polls);
    const finalGoals = c.final.home + c.final.away;
    assertEquals(r.goals.length, c.goal_pushes.length, `${c.fixture_id}: goal pushes`);
    assertEquals(r.corrections.length, c.goal_pushes.length - finalGoals, `${c.fixture_id}: pushes beyond the final goals`);
    assertEquals(r.corrections.map((x) => [x.t, x.score]), c.corrections.map((x) => [x.t, x.score]), `${c.fixture_id}: when`);
    // Copy, both seats: her club first, the corrected score at that moment.
    for (const [i, want] of c.corrections.entries()) {
      const poll = c.polls.find((p) => p.t === want.t)!;
      const copy = renderVarPush({
        home: { id: c.home.id, name: c.home.name, flag: "" }, away: { id: c.away.id, name: c.away.name, flag: "" },
        homeGoals: poll.home, awayGoals: poll.away, who: r.corrections[i].who,
      });
      assertEquals(copy.titles, want.title);
      assertEquals(copy.bodies[c.home.id], want.body);
      assertEquals(copy.bodies[c.away.id], want.body);
    }
    // The state ends where the real one did: the corrected goal's marker gone, VAR_WAIT cleared.
    assert(!r.markers.some((m) => m.startsWith("VAR_WAIT")), `${c.fixture_id}: no wait left`);
  }
});

Deno.test("the Fulham v Newcastle goal: pushed 15:36, one correction at the second lower poll, none for 80' and 83'", () => {
  const c = fixture.cases.find((x) => x.fixture_id === 1557461)!;
  const r = replay(c.polls);
  assertEquals(r.corrections, [{ t: "15:38", score: "0-1", who: "" }]);
});

Deno.test("a blip that recovers next poll: no correction, and no second goal push", () => {
  const r = replay([...pushed1_0, { t: "t2", home: 0, away: 0 }, { t: "t3", home: 1, away: 0, minute: 30, scorer: "Pedri" }, { t: "t4", home: 1, away: 0 }]);
  assertEquals(r.corrections, []);
  assertEquals(r.goals.length, 1);
  assert(r.markers.includes("GOAL_PUSH:1-0"));
  assert(!r.markers.some((m) => m.startsWith("VAR_WAIT")));
});

Deno.test("one poll below is only a wait: nothing is queued yet", () => {
  const r = replay([...pushed1_0, { t: "t2", home: 0, away: 0 }]);
  assertEquals(r.corrections, []);
  assert(r.markers.includes("VAR_WAIT:1-0:home:Pedri"));
  assert(r.markers.includes("GOAL_PUSH:1-0"), "the goal marker waits one poll with it");
});

Deno.test("a goal that was never pushed is never corrected", () => {
  // Row seen at 1-0 with no GOAL_PUSH marker (a push that never claimed, or a goal seen mid-match), then 0-0 twice.
  const r = replay([{ t: "a", home: 0, away: 0 }, { t: "b", home: 0, away: 0 }, { t: "c", home: 0, away: 0 }], { goals: [1, 0], markers: [] });
  assertEquals(r.corrections, []);
  // GOAL_WAIT only (the scorer had not published): trimmed as before, still silent.
  const w = replay([{ t: "a", home: 0, away: 0 }, { t: "b", home: 0, away: 0 }], { goals: [1, 0], markers: ["GOAL_WAIT:1-0:home"] });
  assertEquals(w.corrections, []);
  assert(!w.markers.includes("GOAL_WAIT:1-0:home"));
});

Deno.test("first observation never corrects", () => {
  const s = stepVar(["GOAL_PUSH:1-0"], null, 0, 0, true);
  assertEquals(s.push, null);
  assertEquals(s.markers, ["GOAL_PUSH:1-0"]);
  const r = replay([{ t: "a", home: 0, away: 0 }, { t: "b", home: 0, away: 0 }], {});
  assertEquals(r.corrections, []);
});

Deno.test("two goals ruled out in one match: one correction each, even at the same score", () => {
  const goal = (t: string, h: number, a: number, scorer: string): Poll => ({ t, home: h, away: a, minute: 20, scorer });
  const out = (t: string, h: number, a: number): Poll => ({ t, home: h, away: a });
  const r = replay([
    { t: "0", home: 0, away: 0 },
    goal("1", 1, 0, "Saka"), out("2", 0, 0), out("3", 0, 0), // ruled out, 1-0 again
    goal("4", 1, 0, "Saka"), out("5", 0, 0), out("6", 0, 0), // the same score ruled out a second time
  ]);
  assertEquals(r.corrections.map((c) => c.t), ["3", "6"]);
  assertEquals(r.goals.length, 2);
});

Deno.test("two different goals ruled out in one match", () => {
  const g = (t: string, h: number, a: number, scorer: string, minute: number): Poll => ({ t, home: h, away: a, scorer, minute });
  const r = replay([
    { t: "0", home: 0, away: 0 }, g("1", 1, 0, "Saka", 10), g("2", 2, 0, "Eze", 40),
    { t: "3", home: 1, away: 0 }, { t: "4", home: 1, away: 0 },       // 2-0 ruled out
    g("5", 2, 0, "Eze", 50),
    g("6", 3, 0, "Havertz", 70), { t: "7", home: 2, away: 0 }, { t: "8", home: 2, away: 0 }, // 3-0 ruled out
  ]);
  assertEquals(r.corrections.map((c) => [c.score, c.who]), [["2-0", "Eze"], ["3-0", "Havertz"]]);
});

Deno.test("the other side scoring while we wait, or a bigger drop, is not a ruling", () => {
  const a = replay([...pushed1_0, { t: "t2", home: 0, away: 0 }, { t: "t3", home: 0, away: 1, minute: 33, scorer: "Salah" }]);
  assertEquals(a.corrections, []);
  assert(!a.markers.some((m) => m.startsWith("VAR_WAIT")));
  const two = replay([{ t: "0", home: 0, away: 0 }, { t: "1", home: 1, away: 0, scorer: "A", minute: 1 }, { t: "2", home: 2, away: 0, scorer: "B", minute: 2 },
    { t: "3", home: 0, away: 0 }, { t: "4", home: 0, away: 0 }]);
  assertEquals(two.corrections, []);
});

Deno.test("never off the live statuses", () => {
  const r = replay([...pushed1_0, { t: "t2", home: 0, away: 0 }, { t: "t3", home: 0, away: 0, live: false }]);
  assertEquals(r.corrections, []);
});

Deno.test("who: the side's latest goal, only from a list that matches the score", () => {
  const ev = (side: "home" | "away", player: string | null, minute: number, own = false): StoredGoalEvent =>
    ({ side, player, playerApiId: player ? 1 : null, minute, extra: null, isOwnGoal: own, isPenalty: false });
  const mk = ["GOAL_PUSH:2-0"];
  const who = (events: StoredGoalEvent[]) => rulingOut(mk, { home_goals: 2, away_goals: 0, goal_events: events }, 1, 0)?.who;
  assertEquals(who([ev("home", "Bukayo Saka", 10), ev("home", "E. Estevao", 70)]), "Estevao");
  assertEquals(who([ev("home", "Bukayo Saka", 10), ev("home", "Jan Paul van Hecke", 70)]), "van Hecke");
  assertEquals(who([ev("home", "Bukayo Saka", 10)]), "", "a short list would name the wrong man");
  assertEquals(who([ev("home", "Bukayo Saka", 10), ev("home", "Kai Havertz", 70, true)]), "own");
  assertEquals(who([ev("home", "Bukayo Saka", 10), ev("home", null, 70)]), "");
  assertEquals(rulingOut(["GOAL_PUSH:2-0"], { home_goals: 2, away_goals: 0, goal_events: [] }, 2, 0), null);
});

Deno.test("copy: scorer, fallback, own goal; her club first; no exclamation marks", () => {
  assertEquals(varLine("Estêvão"), "Estêvão's goal was ruled out by VAR.");
  assertEquals(varLine(""), "That goal was ruled out by VAR.");
  assertEquals(varLine("own"), "The own goal was ruled out by VAR.");
  const c = renderVarPush({
    home: { id: "chelsea", name: "Chelsea", flag: "" }, away: { id: "man_utd", name: "Man Utd", flag: "" },
    homeGoals: 2, awayGoals: 0, who: "Estêvão",
  });
  assertEquals(c.titles, { chelsea: "No goal: Chelsea 2-0 Man Utd", man_utd: "No goal: Man Utd 0-2 Chelsea" });
  assertEquals(c.bodies.chelsea, "Estêvão's goal was ruled out by VAR.");
  for (const s of [...Object.values(c.titles!), ...Object.values(c.bodies), varLine("own")]) assert(!s.includes("!") && !s.includes("—"));
});

Deno.test("audience: the same floor as the goal push, in every competition and round", () => {
  for (const [league, round] of [[39, undefined], [48, "Round of 16"], [45, "Round of 64"], [2, "Final"]] as const) {
    assertEquals(minTierForLiveEvent("var", league, round), minTierForLiveEvent("goal", league, round));
  }
});
