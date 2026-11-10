// deno test backend/supabase/functions/_shared/last-match.test.ts

import { ftSituation, type StoredGoalEvent } from "./goal-push.ts";
import {
  classifyFinish,
  type Finish,
  ordinal,
  parseFixtureStats,
  pickThreeNumbers,
  renderGoals,
  renderVerdict,
  type ScorerInfo,
  sideGoals,
  spokenName,
  type VerdictInput,
} from "./last-match.ts";
import { decideTake } from "./match-take.ts";
import { pickSayLine, renderSayLine } from "./say-lines.ts";
import { fullTimeOutcome } from "./match-calls.ts";

function assert(c: boolean, m: string): void {
  if (!c) throw new Error("assertion failed: " + m);
}
function eq<T>(a: T, b: T, m: string): void {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
}

const ev = (side: "home" | "away", minute: number, extra: number | null = null, more: Partial<StoredGoalEvent> = {}): StoredGoalEvent =>
  ({ side, player: "B. Saka", playerApiId: 1460, minute, extra, isOwnGoal: false, isPenalty: false, ...more });

function input(over: Partial<VerdictInput>): VerdictInput {
  return {
    teamName: "Arsenal", opponentName: "Leeds", state: "win", teamScore: 2, oppScore: 1,
    ht: { mine: 1, theirs: 0 }, goals: [], mine: {}, theirs: {}, unusualFinish: false,
    fallback: "Arsenal beat Leeds 2-1 at home in the Premier League.", ...over,
  };
}

Deno.test("ordinal", () => {
  eq([1, 2, 3, 4, 11, 12, 13, 21, 88, 90].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "88th", "90th"], "ordinals");
});

Deno.test("running score is ours-first and in time order, stoppage after the minute", () => {
  const g = sideGoals([ev("home", 88), ev("away", 61), ev("home", 23), ev("away", 45, 2)], "home");
  eq(g.map((x) => `${x.mine}-${x.theirs}`), ["1-0", "1-1", "1-2", "2-2"], "order");
  eq(g[2].shownMinute, "61'", "plain minute");
  eq(sideGoals([ev("home", 45, 2)], "away")[0].shownMinute, "45+2'", "stoppage");
  eq(sideGoals([ev("home", 10)], "away")[0].ours, false, "away perspective");
});

Deno.test("late winner verdict and number", () => {
  const goals = sideGoals([ev("home", 23), ev("away", 61), ev("home", 88)], "home");
  const v = input({ goals, mine: { shots: 5, onTarget: 3 }, theirs: { shots: 11, onTarget: 2 } });
  eq(renderVerdict(v), "Won it in the 88th minute after Leeds had more of the chances.", "verdict");
  // 6–9 is captioned "Not much in it", so the verdict must not say they pushed.
  eq(renderVerdict({ ...v, mine: { shots: 6 }, theirs: { shots: 9 } }), "Won it in the 88th minute.", "close shots");
  const n = pickThreeNumbers(v);
  assert(n.length === 3, "three numbers");
  eq(n[0], { value: "88'", caption: "when the winner went in." }, "winner minute first");
});

Deno.test("crushing win: zero on target leads", () => {
  const goals = sideGoals([ev("home", 12), ev("home", 33), ev("home", 41), ev("home", 77)], "home");
  const v = input({ teamScore: 4, oppScore: 0, ht: { mine: 3, theirs: 0 }, goals,
    mine: { shots: 17, onTarget: 9, possession: 62 }, theirs: { shots: 4, onTarget: 0, possession: 38 } });
  eq(renderVerdict(v), "Over long before the end. Leeds never had a shot on target.", "verdict");
  eq(pickThreeNumbers(v).map((r) => r.value), ["0", "17–4", "3–0"], "numbers");
});

Deno.test("bore draw", () => {
  const v = input({ state: "draw", teamScore: 0, oppScore: 0, ht: { mine: 0, theirs: 0 },
    mine: { shots: 8, onTarget: 1, possession: 68 }, theirs: { shots: 5, onTarget: 1, possession: 32 } });
  eq(renderVerdict(v), "Ninety minutes, 2 shots on target between them.", "verdict");
  eq(pickThreeNumbers(v)[0], { value: "68%", caption: "possession, and nothing to show for it." }, "possession");
});

Deno.test("unlucky loss and late equalisers", () => {
  const v = input({ state: "loss", teamScore: 0, oppScore: 1, ht: { mine: 0, theirs: 0 },
    goals: sideGoals([ev("away", 71)], "home"),
    mine: { shots: 21, onTarget: 7, xg: 2.4 }, theirs: { shots: 5, onTarget: 2, xg: 0.6 } });
  eq(renderVerdict(v), "Arsenal had the chances, Leeds had the goal.", "verdict");
  assert(pickThreeNumbers(v).some((r) => r.value === "2.4"), "xG shows on an unlucky loss");
  const saved = input({ state: "draw", teamScore: 1, oppScore: 1, goals: sideGoals([ev("away", 30), ev("home", 90, 3)], "home") });
  eq(renderVerdict(saved), "Saved a point in stoppage time.", "late equaliser");
});

Deno.test("extra time falls back to the plain sentence", () => {
  eq(renderVerdict(input({ unusualFinish: true })), "Arsenal beat Leeds 2-1 at home in the Premier League.", "fallback");
});

Deno.test("goal lines: season count only from a sync before kickoff", () => {
  const goals = sideGoals([ev("home", 23, null, { playerApiId: 7 }), ev("home", 88, null, { playerApiId: 7, isPenalty: true }), ev("away", 50)], "home");
  const kickoff = "2026-10-10T14:00:00Z";
  const fresh = renderGoals(goals, "Arsenal", "Leeds", kickoff,
    new Map([[7, { name: "Kai Havertz", number: 29, goals: 2, statsUpdatedAt: "2026-10-10T05:30:00Z" }]]));
  eq(fresh.length, 3, "both sides' goals");
  eq(fresh[0], { ours: true, team: "Arsenal", player: "Kai Havertz", api_player_id: 7, number: 29, minute: "23'", score: "1–0 Arsenal", line: "His 3rd goal of the season." }, "first goal");
  eq(fresh[1].line, "The equaliser.", "their goal, from their side");
  eq([fresh[1].ours, fresh[1].team, fresh[1].score], [false, "Leeds", "1–1 Leeds"], "their goal is named for them");
  eq(fresh[2].line, "His 4th goal of the season, from the penalty spot.", "second goal counts on");
  const stale = renderGoals(goals, "Arsenal", "Leeds", kickoff,
    new Map([[7, { name: "Kai Havertz", number: 29, goals: 3, statsUpdatedAt: "2026-10-10T15:00:00Z" }]]));
  eq(stale[0].line, "The opener.", "no count from a mid-game sync");
  eq(stale[2].line, "Scored from the penalty spot.", "penalty still said");
});

Deno.test("parseFixtureStats", () => {
  const m = parseFixtureStats([
    { team: { id: 42 }, statistics: [{ type: "Total Shots", value: 17 }, { type: "Shots on Goal", value: 6 }, { type: "Ball Possession", value: "61%" }, { type: "expected_goals", value: "2.13" }, { type: "Corner Kicks", value: null }] },
    { team: { id: 63 }, statistics: [{ type: "Total Shots", value: null }] },
    "junk",
  ]);
  // A listed count with a null value is the feed saying "none" (live takes).
  eq(m.get(42), { shots: 17, onTarget: 6, possession: 61, xg: 2.13, corners: 0 }, "home stats");
  eq(m.get(63), {}, "nulls skipped");
  eq(parseFixtureStats(null).size, 0, "null input");
});

Deno.test("renderVerdict: a missing shot count is unknown, not 0", () => {
  const late = sideGoals([ev("home", 23), ev("away", 61), ev("home", 88)], "home");
  eq(renderVerdict(input({ goals: late, mine: { shots: 6 }, theirs: {} })), "Won it in the 88th minute.", "no 'they pushed'");
  const loss = input({ state: "loss", teamScore: 0, oppScore: 1, goals: [], mine: { shots: 12 }, theirs: {} });
  eq(renderVerdict(loss), "Not their day. Leeds were the better side.", "no 'had the chances'");
  eq(renderVerdict({ ...loss, theirs: { shots: 4 } }), "Arsenal had the chances, Leeds had the goal.", "with data, unchanged");
});

// Bug hunt 2026-11-03 (D-C14): five of twenty After cards on 31 Oct–2 Nov
// said one thing in the verdict and the opposite in the numbers beneath it.
// Real rows (team_pages.content.cards.last_match), verdict before → after.
Deno.test("verdict agrees with its own numbers: the 31 Oct–2 Nov cards", () => {
  const card = (o: Partial<VerdictInput>) => {
    const v = input(o);
    return { verdict: renderVerdict(v), numbers: pickThreeNumbers(v) };
  };
  // Brighton 1-0 at Man City: 7–20 shots, 3–5 on target, 38%.
  const brighton = card({ teamName: "Brighton", opponentName: "Man City", teamScore: 1, oppScore: 0, ht: { mine: 1, theirs: 0 },
    goals: sideGoals([ev("away", 11)], "away"), mine: { shots: 7, onTarget: 3, possession: 38 }, theirs: { shots: 20, onTarget: 5, possession: 62 } });
  eq(brighton.verdict, "A clean sheet, and it took some defending.", "brighton (was: Man City hardly got a look in)");
  eq(brighton.numbers[0], { value: "7–20", caption: "shots. Man City had more of it, Brighton had the goal." }, "one goal, singular");
  // Brentford 2-0 v Nottm Forest: 7–15 shots.
  eq(card({ teamName: "Brentford", opponentName: "Nottm Forest", teamScore: 2, oppScore: 0, ht: { mine: 1, theirs: 0 },
    mine: { shots: 7, onTarget: 1 }, theirs: { shots: 15, onTarget: 1 } }).verdict,
    "A clean sheet, and it took some defending.", "brentford");
  // Everton 1-0 at Newcastle: 16–17 shots, "Not much in it".
  eq(card({ teamName: "Everton", opponentName: "Newcastle", teamScore: 1, oppScore: 0, ht: { mine: 0, theirs: 0 },
    mine: { shots: 16, onTarget: 5 }, theirs: { shots: 17, onTarget: 2 } }).verdict,
    "Kept a clean sheet and took the points.", "everton");
  // Bournemouth 2-0 v Leeds: 11–10 shots.
  eq(card({ teamName: "Bournemouth", opponentName: "Leeds", teamScore: 2, oppScore: 0, ht: { mine: 1, theirs: 0 },
    mine: { shots: 11, onTarget: 5 }, theirs: { shots: 10, onTarget: 1 } }).verdict,
    "Kept a clean sheet and took the points.", "bournemouth");
  // Coventry 3-1 v Sunderland: 2–0 at half-time, "The second half was a formality."
  const coventry = card({ teamName: "Coventry", opponentName: "Sunderland", teamScore: 3, oppScore: 1, ht: { mine: 2, theirs: 0 },
    goals: sideGoals([ev("home", 17), ev("home", 37), ev("away", 52), ev("home", 67)], "home"),
    mine: { shots: 12, possession: 43 }, theirs: { shots: 17, possession: 57 } });
  eq(coventry.verdict, "Clear by half-time, and they saw it out.", "coventry (was: without ever making it comfortable)");
  eq(coventry.numbers[0].caption, "at half-time. The second half was a formality.", "the number it now agrees with");
  // The losing sides of the close games: "took their chances", not "the better side".
  eq(card({ state: "loss", teamName: "Sunderland", opponentName: "Coventry", teamScore: 1, oppScore: 3, ht: { mine: 0, theirs: 2 },
    mine: { shots: 17 }, theirs: { shots: 12 } }).verdict, "Not their day. Coventry took their chances.", "sunderland 17–12");
  eq(card({ state: "loss", teamName: "Man Utd", opponentName: "Chelsea", teamScore: 0, oppScore: 2,
    mine: { shots: 12 }, theirs: { shots: 18 } }).verdict, "Not their day. Chelsea were the better side.", "man utd 12–18");
  // Arsenal 1-0 at Liverpool: 10–17 shots but Liverpool had none on target.
  eq(card({ teamName: "Arsenal", opponentName: "Liverpool", teamScore: 1, oppScore: 0,
    mine: { shots: 10, onTarget: 2 }, theirs: { shots: 17, onTarget: 0 } }).verdict,
    "A clean sheet, and Liverpool never had a shot on target.", "arsenal");
});

Deno.test("a goal list that does not add up is not trusted for the winner's minute", () => {
  // 1-0 with a ruled-out 86' still ahead of the real 90' winner: the old code
  // called the 86' the winner.
  const goals = sideGoals([ev("home", 86), ev("home", 90)], "home");
  const v = input({ teamScore: 1, oppScore: 0, goals, mine: { shots: 18 }, theirs: { shots: 12 } });
  eq(renderVerdict(v), "A clean sheet, and Leeds hardly got a look in.", "no phantom late winner");
});

// ─── Comebacks and blown leads (2026-11-08) ──────────────────────────────────
// Man Utd 3-2 AS Roma, fixture 1635695, 3 Nov: Roma 11', 17' (pen), United 58'
// (pen), 83', 86'. The After card said only "Won it in the 86th minute." and
// "Ask him whether that felt comfortable, or closer than the scoreline says".
// match_status_state.goal_events and stat_snapshots, verbatim (read-only).
const ROMA_EVENTS: StoredGoalEvent[] = [
  { side: "away", extra: null, minute: 11, player: "Matias Soule", isOwnGoal: false, isPenalty: false, playerApiId: 323936 },
  { side: "away", extra: null, minute: 17, player: "Donyell Malen", isOwnGoal: false, isPenalty: true, playerApiId: 249 },
  { side: "home", extra: null, minute: 58, player: "Bruno Fernandes", isOwnGoal: false, isPenalty: true, playerApiId: 1485 },
  { side: "home", extra: null, minute: 83, player: "Matheus Cunha", isOwnGoal: false, isPenalty: false, playerApiId: 1165 },
  { side: "home", extra: null, minute: 86, player: "Matheus Cunha", isOwnGoal: false, isPenalty: false, playerApiId: 1165 },
];
const MU_FT = { xg: 2.8, red: 1, fouls: 10, saves: 2, shots: 15, yellow: 3, corners: 3, onTarget: 6, possession: 53 };
const RO_FT = { xg: 1.59, red: 0, fouls: 14, saves: 2, shots: 7, yellow: 3, corners: 1, onTarget: 4, possession: 47 };
const MU_HT = { xg: 0.16, red: 0, fouls: 3, saves: 1, shots: 5, yellow: 1, corners: 0, onTarget: 1, possession: 54 };
const RO_HT = { xg: 1.4, red: 0, fouls: 9, saves: 1, shots: 6, yellow: 3, corners: 1, onTarget: 3, possession: 46 };
// players rows as writeLastMatch reads them (known_as = the full name here).
const ROMA_INFO = new Map<number, ScorerInfo>([
  [249, { name: "D. Malen" }],
  [1485, { name: "Bruno Fernandes", knownAs: "Bruno Fernandes" }],
  [1165, { name: "Matheus Cunha", knownAs: "Matheus Cunha" }],
]);

const BANNED_SAY = (l: string) =>
  /^(Ask him whether|Give him|Let him|He )/.test(l) || /\bhow he\b/i.test(l) || /\b(he|him)\b/i.test(l);

Deno.test("Man Utd 3-2 Roma: the comeback from 0-2 is the verdict and the line to say", () => {
  const mu = input({ teamName: "Man Utd", opponentName: "AS Roma", teamScore: 3, oppScore: 2, ht: { mine: 0, theirs: 2 },
    goals: sideGoals(ROMA_EVENTS, "home"), mine: MU_FT, theirs: RO_FT });
  eq(renderVerdict(mu), "From 0-2 down after 17 minutes, won it in the 86th minute.", "united verdict");
  const say = renderSayLine(mu, "the old score-only line", ROMA_INFO);
  eq(say, "Two down after 17 minutes, and Cunha scores twice in the last seven minutes. That's a proper comeback.", "united say");
  assert(!BANNED_SAY(say), "her line, not advice about him");
  const n = pickThreeNumbers(mu);
  eq(n[0], { value: "0–2", caption: "at half-time. And they still won it." }, "the half-time number tells the comeback");
  assert(!n.some((r) => r.caption === "at half-time."), "no bare half-time caption");
  // The live take called this turned_it_round; the verdict must agree.
  const take = decideTake("ft", { name: "Man Utd", stats: MU_FT }, { name: "AS Roma", stats: RO_FT },
    { mine: 3, theirs: 2, ht: { mine: 0, theirs: 2 } }, { mine: MU_HT, theirs: RO_HT });
  eq(take?.kind, "turned_it_round", "live take");
  assert(/down|behind/i.test(renderVerdict(mu)), "verdict and take agree");

  const roma = input({ teamName: "AS Roma", opponentName: "Man Utd", state: "loss", teamScore: 2, oppScore: 3,
    ht: { mine: 2, theirs: 0 }, goals: sideGoals(ROMA_EVENTS, "away"), mine: RO_FT, theirs: MU_FT });
  eq(renderVerdict(roma), "Led 2-0, and still lost it in the 86th minute.", "roma verdict");
  eq(renderSayLine(roma, "x", ROMA_INFO), "Two up after 17 minutes, and still lost 2-3. That's going to sting.", "roma say");
  eq(pickThreeNumbers(roma).find((r) => r.value === "2–0")?.caption, "at half-time. And they still lost.", "roma half-time");
});

Deno.test("a comeback the half-time score cannot see: 0-0, then 0-2, then 3-2", () => {
  const goals = sideGoals([ev("away", 55), ev("away", 60), ev("home", 70), ev("home", 80), ev("home", 88)], "home");
  const v = input({ teamScore: 3, oppScore: 2, ht: { mine: 0, theirs: 0 }, goals });
  eq(renderVerdict(v), "From 0-2 down after 60 minutes, won it in the 88th minute.", "late winner variant");
  // Every goal is "B. Saka" in this fixture: a hat-trick after the 0-2.
  eq(renderSayLine(v, "x", new Map()), "Two down after 60 minutes, and Saka scores a hat-trick after the break. That's a proper comeback.", "say");
  const early = input({ teamScore: 3, oppScore: 2, ht: { mine: 0, theirs: 0 },
    goals: sideGoals([ev("away", 5), ev("away", 9), ev("home", 30, null, { playerApiId: 1 }), ev("home", 50, null, { playerApiId: 2, player: "K. Havertz" }), ev("home", 70, null, { playerApiId: 3, player: "Gabriel Magalhães" })], "home") });
  eq(renderVerdict(early), "From 0-2 down after 9 minutes to win 3-2.", "not late");
  eq(renderSayLine(early, "x", new Map([[3, { name: "Gabriel Magalhães", knownAs: "Gabriel" }]])),
    "Two down after 9 minutes, and they win 3-2. That's a proper comeback.", "no brace, no late winner");
});

Deno.test("a draw from 0-2 down is not 'Honours even'", () => {
  const goals = sideGoals([ev("away", 10), ev("away", 30), ev("home", 60), ev("home", 75)], "home");
  const v = input({ state: "draw", teamScore: 2, oppScore: 2, ht: { mine: 0, theirs: 2 }, goals });
  eq(renderVerdict(v), "From 0-2 down after 30 minutes, and pulled it back to 2-2.", "verdict");
  eq(pickThreeNumbers(v)[0], { value: "0–2", caption: "at half-time. They fought back to draw." }, "half-time");
  eq(renderSayLine(v, "x", new Map()), "Two down after 30 minutes, and they still got back to 2-2. That's character.", "say");
  const late = input({ state: "draw", teamScore: 2, oppScore: 2, ht: { mine: 0, theirs: 2 },
    goals: sideGoals([ev("away", 10), ev("away", 30), ev("home", 60), ev("home", 89)], "home") });
  eq(renderVerdict(late), "From 0-2 down, and level again in the 89th minute.", "late leveller");
  eq(renderSayLine(late, "x", new Map()), "Two down after 30 minutes, and Saka levels it in the 89th minute. That's character.", "late say");
});

Deno.test("a blown 2-0 lead: lost, and drawn", () => {
  const goals = sideGoals([ev("home", 10), ev("home", 20), ev("away", 50), ev("away", 60), ev("away", 75)], "home");
  const v = input({ state: "loss", teamScore: 2, oppScore: 3, ht: { mine: 2, theirs: 0 }, goals,
    mine: { shots: 14 }, theirs: { shots: 6 } });
  // Before the "had the chances" line: the lead is the bigger fact.
  eq(renderVerdict(v), "Led 2-0 after 20 minutes, and still lost 2-3.", "loss verdict");
  eq(renderSayLine(v, "x", new Map()), "Two up after 20 minutes, and still lost 2-3. That's going to sting.", "loss say");
  const drawn = input({ state: "draw", teamScore: 2, oppScore: 2, ht: { mine: 2, theirs: 0 },
    goals: sideGoals([ev("home", 10), ev("home", 20), ev("away", 50), ev("away", 90, 2)], "home") });
  eq(renderVerdict(drawn), "Led 2-0, and let it slip in stoppage time.", "late draw");
  eq(pickThreeNumbers(drawn)[0].caption, "at half-time. And they let it slip.", "half-time");
  eq(renderSayLine(drawn, "x", new Map()), "2-0 up after 20 minutes, and pegged back to 2-2 in stoppage time. Should have been won.", "draw say");
});

Deno.test("a late winner from level keeps its verdict, and names the scorer", () => {
  const goals = sideGoals([ev("home", 23), ev("away", 61), ev("home", 88)], "home");
  const v = input({ goals, mine: { shots: 6 }, theirs: { shots: 9 } });
  eq(renderVerdict(v), "Won it in the 88th minute.", "unchanged");
  eq(renderSayLine(v, "x", new Map()), "Saka wins it in the 88th minute. Late winners are the best ones.", "say");
  const behind = input({ ht: { mine: 0, theirs: 1 }, goals: sideGoals([ev("away", 23), ev("home", 61), ev("home", 88)], "home") });
  eq(renderVerdict(behind), "Behind at half-time, and won it in the 88th minute.", "behind at the break, late winner");
  eq(renderSayLine(behind, "x", new Map()), "Behind at half-time, and Saka wins it in the 88th minute. They never stopped going.", "say");
});

Deno.test("say line falls back to the talking point when it cannot be sure", () => {
  const short = input({ teamScore: 3, oppScore: 2, goals: sideGoals([ev("away", 11), ev("home", 86)], "home") });
  eq(renderSayLine(short, "fallback", new Map()), "fallback", "a goal list short of the score");
  eq(renderSayLine({ ...short, unusualFinish: true }, "fallback", new Map()), "fallback", "extra time");
  const cup = input({ goals: sideGoals([ev("home", 23), ev("away", 61), ev("home", 88)], "home") });
  eq(renderSayLine(cup, "Through to the last 16. Now it's about who they draw.", new Map(), true),
    "Through to the last 16. Now it's about who they draw.", "a settled tie says what it settled");
  // 0-1, 0-2 at 87', 1-2: the 87' was not from level.
  const notLevel = input({ state: "loss", teamScore: 1, oppScore: 2, goals: sideGoals([ev("away", 30), ev("away", 87), ev("home", 90, 1)], "home") });
  eq(renderSayLine(notLevel, "fallback", new Map()), "Saka pulled one back in stoppage time, but it came too late.", "no 'level until' after trailing");
});

Deno.test("renderGoals: a short list keeps its scorers but claims no running score", () => {
  const goals = sideGoals([ev("away", 11), ev("home", 86, null, { playerApiId: 7, isPenalty: true })], "home");
  const out = renderGoals(goals, "Man Utd", "AS Roma", "2026-11-03T20:00:00Z",
    new Map([[7, { name: "Bruno Fernandes", number: 8, goals: 4, statsUpdatedAt: "2026-11-03T05:00:00Z" }]]), false);
  eq(out.map((g) => [g.score, g.line]), [["AS Roma", "A goal for AS Roma."], ["Man Utd", "Scored from the penalty spot."]], "no score, no count");
});

Deno.test("spokenName: the name she would say", () => {
  const g = (player: string, id: number | null = null) => sideGoals([ev("home", 10, null, { player, playerApiId: id })], "home")[0];
  eq(spokenName(g("D. Malen"), new Map()), "Malen", "initial dropped");
  eq(spokenName(g("Matheus Cunha", 1), new Map([[1, { name: "Matheus Cunha", knownAs: "Matheus Cunha" }]])), "Cunha", "known_as = full name → surname");
  eq(spokenName(g("Gabriel", 2), new Map([[2, { name: "Gabriel Magalhães", knownAs: "Gabriel" }]])), "Gabriel", "league's own short name");
  eq(spokenName(g("Virgil van Dijk"), new Map()), "van Dijk", "particle kept");
  eq(spokenName(g("M. Ødegaard", 3), new Map([[3, { name: "M. Ødegaard", knownAs: "Martin Ødegaard" }]])), "Ødegaard", "full known name → surname");
  eq(spokenName(g("E. Le Fée", 4), new Map([[4, { name: "E. Le Fée", knownAs: "Enzo Le Fée" }]])), "Le Fée", "Le kept");
});

Deno.test("verdicts fit two rows and say lines are hers to say, across every branch", () => {
  // The longest names a card has carried, and a long European one.
  const names = ["Crystal Palace", "Paris Saint Germain"];
  const shapes: [number, number, StoredGoalEvent[]][] = [];
  const H = (m: number, x: number | null = null) => ev("home", m, x);
  const A = (m: number, x: number | null = null) => ev("away", m, x);
  for (const list of [
    [A(11), A(17), H(58), H(83), H(86)], [A(55), A(60), H(70), H(80), H(90, 4)], [A(5), A(9), H(30), H(50), H(70)],
    [A(10), A(30), H(60), H(75)], [A(10), A(30), H(60), H(89)], [H(10), H(20), A(50), A(60), A(75)],
    [H(10), H(20), A(50), A(60), A(88)], [H(10), H(20), A(50), A(90, 2)], [H(10), H(20), A(50), A(60)],
    [H(23), A(61), H(88)], [A(23), H(61), H(88)], [A(30), H(60), H(70)], [H(5), H(50)], [H(40)], [H(5), H(20), H(60), A(70)],
    [A(30), H(89)], [H(30), A(89)], [A(30), A(87), H(90, 1)], [H(1), A(2)], [], [A(10), A(20), A(30), H(40), H(50), H(60)],
  ]) {
    const h = list.filter((e) => e.side === "home").length, a = list.length - h;
    shapes.push([h, a, list]);
  }
  for (const [h, a, list] of shapes) {
    for (const side of ["home", "away"] as const) {
      const [gf, ga] = side === "home" ? [h, a] : [a, h];
      const ht = list.filter((e) => e.minute! <= 45);
      const hh = ht.filter((e) => e.side === side).length;
      for (const [teamName, opponentName] of [[names[1], names[0]], [names[0], names[1]]]) {
        for (const stats of [{}, { mine: { shots: 4, onTarget: 1 }, theirs: { shots: 20, onTarget: 0 } }]) {
          const v = input({ teamName, opponentName, teamScore: gf, oppScore: ga, state: gf > ga ? "win" : gf < ga ? "loss" : "draw",
            ht: { mine: hh, theirs: ht.length - hh }, goals: sideGoals(list, side), ...stats });
          const verdict = renderVerdict(v);
          // ponytail: about 80 characters of Cormorant fill two rows at the
          // 18pt design size on a phone; past that MatchdayView.verdictSize
          // steps the type down (to 12pt) rather than add a row. Upgrade: a
          // width check against the font metrics if a verdict gets longer.
          assert(verdict.length <= 80, `too long for two rows (${verdict.length}): ${verdict}`);
          const say = renderSayLine(v, "fallback", new Map());
          assert(!BANNED_SAY(say), `coaching line: ${say}`);
          assert(!/[–—]/.test(verdict + say), "no dashes");
        }
      }
    }
  }
});

// ─── classifyFinish: one reading for every surface ──────────────────────────

const H = (m: number, x: number | null = null) => ev("home", m, x);
const A = (m: number, x: number | null = null) => ev("away", m, x);

/// One finished match from the home side: the list, the score it adds up to
/// unless given, the half-time score, extra time and a shootout.
interface FinishCase {
  name: string;
  events: StoredGoalEvent[];
  score?: [number, number];
  ht: { mine: number; theirs: number } | null;
  et?: boolean;
  pens?: { mine: number; theirs: number };
  want: Partial<Finish>;
}
const FINISH_CASES: FinishCase[] = [
  { name: "Roma: 0-2, then 3-2 with an 86th-minute winner", events: [A(11), A(17), H(58), H(83), H(86)], ht: { mine: 0, theirs: 2 },
    want: { state: "win", situation: "win_comeback_big", comeback: true, maxDeficit: 2, behindAtHt: true } },
  { name: "0-2 after 30, 2-2 at half-time, won 3-2", events: [A(10), A(30), H(35), H(44), H(70)], ht: { mine: 2, theirs: 2 },
    want: { situation: "win_comeback_big", comeback: true, maxDeficit: 2, behindAtHt: false, lateDecider: null } },
  { name: "0-1 at half-time, won 2-1", events: [A(20), H(60), H(70)], ht: { mine: 0, theirs: 1 },
    want: { situation: "win_comeback", comeback: true, maxDeficit: 1, behindAtHt: true } },
  { name: "led 2-0, drew 2-2", events: [H(10), H(20), A(50), A(60)], ht: { mine: 2, theirs: 0 },
    want: { state: "draw", situation: "draw_blown_lead_big", blownLead: true, maxLead: 2, comeback: false } },
  { name: "led 2-0, lost 2-3", events: [H(10), H(20), A(50), A(60), A(75)], ht: { mine: 2, theirs: 0 },
    want: { state: "loss", situation: "loss_blown_lead_big", blownLead: true, maxLead: 2 } },
  { name: "winner at 90+3", events: [H(10), A(50), H(90, 3)], ht: { mine: 1, theirs: 0 },
    want: { situation: "win_late", comeback: false } },
  { name: "behind at the break, winner at 90+2", events: [A(30), H(60), H(90, 2)], ht: { mine: 0, theirs: 1 },
    want: { situation: "win_late", comeback: true, behindAtHt: true } },
  { name: "won after extra time, behind at the break", events: [A(20), H(80), H(105)], ht: { mine: 0, theirs: 1 }, et: true,
    want: { state: "win", afterEtOrPens: true, comeback: false, lateDecider: null, situation: "win_narrow" } },
  { name: "won on penalties after trailing at half-time", events: [A(20), H(70)], ht: { mine: 0, theirs: 1 }, et: true,
    pens: { mine: 4, theirs: 2 }, want: { state: "win", afterEtOrPens: true, comeback: false, lateDecider: null } },
  { name: "a list short of a goal: the half-time score decides", events: [A(20)], score: [2, 1], ht: { mine: 0, theirs: 1 },
    want: { trusted: false, situation: "win_comeback", comeback: true, maxDeficit: 1, lateDecider: null } },
  { name: "no list at all, two down at half-time", events: [], score: [3, 2], ht: { mine: 0, theirs: 2 },
    want: { trusted: false, situation: "win_comeback_big", maxDeficit: 2 } },
];

function finishInput(c: FinishCase): VerdictInput & { pens?: { mine: number; theirs: number } } {
  const gf = c.score?.[0] ?? c.events.filter((e) => e.side === "home").length;
  const ga = c.score?.[1] ?? c.events.length - gf;
  const [a, b] = c.pens && gf === ga ? [c.pens.mine, c.pens.theirs] : [gf, ga];
  return {
    ...input({
      teamScore: gf, oppScore: ga, state: a > b ? "win" : a < b ? "loss" : "draw", ht: c.ht,
      goals: sideGoals(c.events, "home"), unusualFinish: !!c.et, fallback: "FALLBACK",
    }),
    pens: c.pens,
  };
}

Deno.test("classifyFinish: comebacks from the goal list, late deciders, extra time", () => {
  for (const c of FINISH_CASES) {
    const f = classifyFinish(finishInput(c));
    for (const [k, v] of Object.entries(c.want)) eq(f[k as keyof Finish], v, `${c.name}: ${k}`);
  }
  eq(classifyFinish(finishInput(FINISH_CASES[0])).lateDecider?.minute, "86'", "Roma winner minute");
  const stoppage = classifyFinish(finishInput(FINISH_CASES[5])).lateDecider;
  eq([stoppage?.minute, stoppage?.when], ["90+3'", "in stoppage time"], "90+3 is stoppage time");
});

Deno.test("push, verdict, say line and Called it tell the same story", () => {
  const COMEBACK_SAY = new Set(["win_comeback", "win_behind_ht", "win_from_behind"]);
  const LATE_SAY = new Set(["win_late_winner", "draw_late", "loss_late"]);
  for (const c of FINISH_CASES) {
    const v = finishInput(c);
    const f = classifyFinish(v);
    const push = ftSituation({
      mine: v.teamScore, theirs: v.oppScore, goals: c.events, extraTime: !!c.et, pens: c.pens ?? null,
      ctx: { side: "home", ht: c.ht },
    });
    const verdict = renderVerdict(v);
    const say = pickSayLine(v, new Map(), false, {})?.id ?? null;
    const called = fullTimeOutcome(f);
    const at = `${c.name}: push ${push.situation}, verdict "${verdict}", say ${say}`;

    eq(called.state, f.state, `${at}: Called it state`);
    // A fact, not the lead story: the pick that asks for a comeback says
    // "Behind at the break", so it lands exactly when they were, and won.
    eq(called.comeback, f.comeback && f.behindAtHt === true, `${at}: Called it lands only from behind at the break`);
    if (called.comeback) assert(/behind at half-time|down/i.test(verdict), `${at}: verdict says they were behind`);
    if (!f.comeback) assert(!called.comeback, `${at}: Called it comeback`);
    if (f.situation === "win_comeback" || f.situation === "win_comeback_big") {
      assert(push.situation === "win_comeback" || push.situation === "win_from_behind", `${at}: push says comeback`);
      eq(push.situation === "win_comeback", f.behindAtHt === true, `${at}: "at the break" only when it was`);
      assert(/behind|down/i.test(verdict), `${at}: verdict says they were behind`);
      assert(say !== null && COMEBACK_SAY.has(say), `${at}: say line is a comeback`);
    } else {
      assert(!/comeback|from_behind/.test(push.situation), `${at}: push leads with no comeback`);
      assert(say === null || !COMEBACK_SAY.has(say), `${at}: say line leads with no comeback`);
      if (f.state === "win" && !f.behindAtHt) assert(!/behind|down/i.test(verdict), `${at}: verdict claims no comeback`);
    }
    const late = f.lateDecider;
    if (late && /late/.test(f.situation)) {
      eq(push.when, late.when, `${at}: push minute`);
      assert(verdict.includes(late.when), `${at}: verdict minute`);
      assert(say !== null && LATE_SAY.has(say), `${at}: say line is the late goal`);
    }
    if (late?.minute.includes("+")) assert(!/90th minute/.test(verdict), `${at}: stoppage reads as stoppage`);
    if (f.afterEtOrPens) {
      assert(!/comeback|from_behind|late/.test(push.situation), `${at}: no comeback or late push after extra time`);
      eq(verdict, "FALLBACK", `${at}: verdict falls back`);
      eq(say, null, `${at}: no say line`);
      assert(!pickThreeNumbers(v).some((n) => /came from behind|still won|winner went in/.test(n.caption)), `${at}: numbers claim nothing`);
    }
  }
});
