// deno test backend/supabase/functions/_shared/call-outcomes.test.ts

import type { StoredGoalEvent } from "./goal-push.ts";
import { classifyFinish, sideGoals } from "./last-match.ts";
import { fullTimeOutcome, matchedCalls, type Outcome, type ScorerRole } from "./match-calls.ts";
import { callOutcomes } from "./call-outcomes.ts";

function eq<T>(a: T, b: T, m: string): void {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
}

const ev = (side: "home" | "away", minute: number, extra: number | null, id: number | null, more: Partial<StoredGoalEvent> = {}): StoredGoalEvent =>
  ({ side, player: "X. Player", playerApiId: id, minute, extra, isOwnGoal: false, isPenalty: false, ...more });

const ROLES = new Map<number, ScorerRole | null>([[1, "Attacker"], [2, "Midfielder"], [9, null]]);

/// Arsenal (home) from 0-2 down at half-time to 3-2: a penalty, a stoppage-time
/// winner, and a Leeds own goal credited to Arsenal.
const COMEBACK: StoredGoalEvent[] = [
  ev("away", 10, null, 9),
  ev("away", 33, null, 9),
  ev("home", 50, null, 2, { isPenalty: true }),
  ev("home", 70, null, 8, { isOwnGoal: true }),
  ev("home", 90, 3, 1),
];

function run(events: StoredGoalEvent[], mine: number, theirs: number, ht: { mine: number; theirs: number } | null, pens: { mine: number; theirs: number } | null = null, unusual = false): Outcome[] {
  const goals = sideGoals(events, "home");
  const finish = classifyFinish({ teamScore: mine, oppScore: theirs, goals, ht, unusualFinish: unusual, pens });
  return callOutcomes({ goals, roles: ROLES, ht, finish });
}

Deno.test("callOutcomes: every goal in order, then half-time, then full time", () => {
  const out = run(COMEBACK, 3, 2, { mine: 0, theirs: 2 });
  eq(out, [
    { kind: "goal", side: "them", scorerRole: null, penalty: false, ownGoal: false, minute: 10 },
    { kind: "goal", side: "them", scorerRole: null, penalty: false, ownGoal: false, minute: 33 },
    { kind: "goal", side: "us", scorerRole: "Midfielder", penalty: true, ownGoal: false, minute: 50 },
    // An own goal is credited to the side it benefited and carries no role.
    { kind: "goal", side: "us", scorerRole: null, penalty: false, ownGoal: true, minute: 70 },
    // 90+3 is minute 90, as the live push sends it.
    { kind: "goal", side: "us", scorerRole: "Attacker", penalty: false, ownGoal: false, minute: 90 },
    { kind: "halftime", state: "behind", conceded: 2 },
    { kind: "fulltime", state: "win", cleanSheet: false, comeback: true },
  ], "comeback outcomes");
});

Deno.test("callOutcomes: the other side's view flips side and half-time state, not the goals", () => {
  const goals = sideGoals(COMEBACK, "away");
  const finish = classifyFinish({ teamScore: 2, oppScore: 3, goals, ht: { mine: 2, theirs: 0 }, unusualFinish: false });
  const out = callOutcomes({ goals, roles: ROLES, ht: { mine: 2, theirs: 0 }, finish });
  eq(out.filter((o) => o.kind === "goal").map((o) => o.kind === "goal" && o.side), ["us", "us", "them", "them", "them"], "sides");
  eq(out.at(-2), { kind: "halftime", state: "ahead", conceded: 0 }, "ahead at the break, conceded none");
  eq(out.at(-1), { kind: "fulltime", state: "loss", cleanSheet: false, comeback: false }, "lost from ahead is no comeback");
});

Deno.test("callOutcomes: full time is exactly fullTimeOutcome(classifyFinish), a shootout decides the state", () => {
  const goals = sideGoals([ev("home", 20, null, 1), ev("away", 80, null, 9)], "home");
  const pens = { mine: 4, theirs: 5 };
  const finish = classifyFinish({ teamScore: 1, oppScore: 1, goals, ht: { mine: 1, theirs: 0 }, unusualFinish: true, pens });
  const out = callOutcomes({ goals, roles: ROLES, ht: { mine: 1, theirs: 0 }, finish });
  eq(out.at(-1), fullTimeOutcome(finish), "same function as the push");
  eq(out.at(-1), { kind: "fulltime", state: "loss", cleanSheet: false, comeback: false }, "lost the shootout");
});

Deno.test("callOutcomes: a 0-0 is a half-time and a full time; unknown half-time is left out, never a 0-0", () => {
  eq(run([], 0, 0, { mine: 0, theirs: 0 }), [
    { kind: "halftime", state: "level", conceded: 0 },
    { kind: "fulltime", state: "draw", cleanSheet: true, comeback: false },
  ], "goalless");
  eq(run([], 0, 0, null).map((o) => o.kind), ["fulltime"], "no half-time score, no half-time outcome");
});

Deno.test("callOutcomes: an unknown scorer id or a position the feed invented is no role", () => {
  const out = run([ev("home", 5, null, 12345)], 1, 0, null);
  eq(out[0], { kind: "goal", side: "us", scorerRole: null, penalty: false, ownGoal: false, minute: 5 }, "unknown id");
  const noId = run([ev("home", 5, null, null)], 1, 0, null);
  eq(noId[0].kind === "goal" && noId[0].scorerRole, null, "no id");
});

Deno.test("callOutcomes: the outcomes resolve picks through the real matcher", () => {
  const out = run(COMEBACK, 3, 2, { mine: 0, theirs: 2 });
  const stored = {
    fixture_id: 7,
    picks: [
      { id: "pen", line: "A penalty.", trigger: { kind: "goal", side: "us", penalty: true } },
      { id: "late", line: "Late.", trigger: { kind: "goal", side: "us", minuteFrom: 85 } },
      { id: "ht", line: "Behind.", trigger: { kind: "halftime", state: "behind", conceded: 2 } },
      { id: "comeback", line: "Comeback.", trigger: { kind: "fulltime", state: "win", comeback: true } },
      { id: "clean", line: "Clean sheet.", trigger: { kind: "fulltime", cleanSheet: true } },
    ],
  };
  const came = new Set(out.flatMap((o) => matchedCalls(stored, 7, o).map((p) => p.id)));
  eq([...came].sort(), ["comeback", "ht", "late", "pen"], "came up");
});
