// deno test backend/supabase/functions/_shared/say-lines.test.ts

import type { StoredGoalEvent } from "./goal-push.ts";
import { type ScorerInfo, sideGoals, type VerdictInput } from "./last-match.ts";
import {
  formBefore,
  headRun,
  MAX_SAY,
  pickSayLine,
  rankAfter,
  redKnownBy,
  renderSayLine,
  preKickoffTable,
  type SayContext,
  SITUATIONS,
} from "./say-lines.ts";

function assert(c: boolean, m: string): void {
  if (!c) throw new Error("assertion failed: " + m);
}
function eq<T>(a: T, b: T, m: string): void {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
}

let nextId = 100;
/// A goal by its own player unless `id` says otherwise ("P<id> Player<id>").
const ev = (side: "home" | "away", minute: number, more: Partial<StoredGoalEvent> & { id?: number } = {}): StoredGoalEvent => {
  const id = more.id ?? nextId++;
  return { side, player: `P. Player${id}`, playerApiId: id, minute, extra: null, isOwnGoal: false, isPenalty: false, ...more };
};
const H = (m: number, more: Partial<StoredGoalEvent> & { id?: number } = {}) => ev("home", m, more);
const A = (m: number, more: Partial<StoredGoalEvent> & { id?: number } = {}) => ev("away", m, more);

/// The home side's view of a game from its goal list (score and state
/// counted off the list unless given).
function game(events: StoredGoalEvent[], over: Partial<VerdictInput> = {}): VerdictInput {
  const gf = events.filter((e) => e.side === "home").length, ga = events.length - gf;
  const ht = events.filter((e) => e.minute! <= 45);
  const hh = ht.filter((e) => e.side === "home").length;
  const teamScore = over.teamScore ?? gf, oppScore = over.oppScore ?? ga;
  return {
    teamName: "Arsenal", opponentName: "Leeds",
    state: teamScore > oppScore ? "win" : teamScore < oppScore ? "loss" : "draw",
    teamScore, oppScore, ht: { mine: hh, theirs: ht.length - hh },
    goals: sideGoals(events, "home"), mine: {}, theirs: {}, unusualFinish: false, fallback: "", ...over,
  };
}
const id = (v: VerdictInput, ctx: SayContext = {}, info = new Map<number, ScorerInfo>()) => pickSayLine(v, info, false, ctx)?.id ?? null;
const table = (mine: number, theirs: number, played = 10) => ({ table: { mine, theirs, size: 20, played } });

// Each situation: a game where it holds, and a near miss where it must not.
const CASES: Array<{ id: string; yes: [VerdictInput, SayContext?, Map<number, ScorerInfo>?]; no: [VerdictInput, SayContext?, Map<number, ScorerInfo>?] }> = [
  // Wins
  { id: "win_comeback", yes: [game([A(5), A(9), H(30), H(50), H(70)])], no: [game([A(5), H(9), A(20), H(30), H(70)])] },
  { id: "win_late_winner", yes: [game([H(23), A(61), H(88)])], no: [game([H(23), A(61), H(84)])] },
  { id: "win_ten_men", yes: [game([H(10), A(20), H(30)], { mine: { red: 1 } }), { redBy: { mine: 60, theirs: null } }], no: [game([H(10), A(20), H(30)], { mine: { red: 1 } }), { redBy: { mine: null, theirs: null } }] },
  { id: "win_hat_trick", yes: [game([H(10, { id: 7 }), H(20, { id: 7 }), H(30, { id: 7 })])], no: [game([H(10, { id: 7 }), H(20, { id: 7 }), H(30)])] },
  { id: "win_behind_ht", yes: [game([A(10), H(50), H(60)])], no: [game([A(10), H(40), H(60)])] },
  { id: "win_from_behind", yes: [game([A(10), H(40), H(60)])], no: [game([A(10), H(50), H(60)])] },
  { id: "win_top_side", yes: [game([H(10)]), table(8, 2)], no: [game([H(10)]), table(8, 2, 4)] },
  { id: "win_smash_and_grab", yes: [game([H(10)], { mine: { shots: 5 }, theirs: { shots: 16 } })], no: [game([H(10)], { mine: { shots: 5 }, theirs: { shots: 12 } })] },
  { id: "win_smash_and_grab", yes: [game([H(10)], { mine: { xg: 0.4 }, theirs: { xg: 1.6 } })], no: [game([H(10)], { mine: { xg: 0.8 }, theirs: { xg: 1.6 } })] },
  { id: "win_ends_run", yes: [game([H(10)]), { form: "LDLW" }], no: [game([H(10)]), { form: "LDL" }] },
  { id: "win_ends_run", yes: [game([H(10)]), { form: "LLLW" }], no: [game([H(10)]), { form: "LDW" }] },
  { id: "win_streak", yes: [game([H(10)]), { form: "WWD" }], no: [game([H(10)]), { form: "WW?L" }] },
  { id: "win_shut_out", yes: [game([H(10)], { theirs: { onTarget: 0 } })], no: [game([H(10)], { theirs: { onTarget: 1 } })] },
  { id: "win_keeper_clean_sheet", yes: [game([H(10)], { mine: { saves: 6 } })], no: [game([H(10)], { mine: { saves: 4 } })] },
  { id: "win_their_red", yes: [game([H(10), A(20), H(60)], { theirs: { red: 1 } }), { redBy: { mine: null, theirs: 45 } }], no: [game([H(10), A(20), H(60)], { theirs: { red: 1 } }), { redBy: { mine: null, theirs: 70 } }] },
  { id: "win_big", yes: [game([H(10), H(20), H(50), H(60)])], no: [game([H(10), H(20), H(50), A(60)])] },
  { id: "win_brace", yes: [game([H(10, { id: 7 }), H(50, { id: 7 }), A(60)])], no: [game([H(10), H(50), A(60)])] },
  { id: "win_penalty_decider", yes: [game([H(10, { isPenalty: true })])], no: [game([H(10, { isPenalty: true }), H(20)])] },
  { id: "win_own_goal_decider", yes: [game([H(10, { isOwnGoal: true })])], no: [game([H(10)])] },
  {
    id: "win_first_of_season",
    yes: [game([H(10, { id: 7 }), H(80)]), { kickoff: "2026-11-08T15:00:00Z" }, new Map([[7, { name: "B. Saka", goals: 0, statsUpdatedAt: "2026-11-08T06:00:00Z" }]])],
    no: [game([H(10, { id: 7 }), H(80)]), { kickoff: "2026-11-08T15:00:00Z" }, new Map([[7, { name: "B. Saka", goals: 0, statsUpdatedAt: "2026-11-06T06:00:00Z" }]])],
  },
  { id: "win_dominant", yes: [game([H(10), H(60)], { mine: { shots: 22 }, theirs: { shots: 6 } })], no: [game([H(10), H(60)], { mine: { shots: 15 }, theirs: { shots: 6 } })] },
  { id: "win_one_nil", yes: [game([H(33)])], no: [game([H(33, { player: null, playerApiId: null })])] },
  { id: "win_saw_it_out", yes: [game([H(10), A(20), H(30)])], no: [game([H(10), A(20), H(75)])] },
  { id: "win_led_throughout", yes: [game([H(10), H(50), A(80)])], no: [game([H(10), A(20), H(50)])] },
  { id: "win_winner", yes: [game([H(10), A(20), H(75)])], no: [game([H(10), A(20), H(75, { player: null, playerApiId: null })])] },
  { id: "win_clean_sheet", yes: [game([], { teamScore: 2, oppScore: 0 })], no: [game([], { teamScore: 2, oppScore: 1 })] },
  // Draws
  { id: "draw_from_two_down", yes: [game([A(10), A(30), H(60), H(75)])], no: [game([A(10), H(30), A(40), H(75)])] },
  { id: "draw_blown_lead", yes: [game([H(10), H(20), A(50), A(60)])], no: [game([H(10), A(20), H(30), A(40)])] },
  { id: "draw_late", yes: [game([H(23), A(88)])], no: [game([H(23), A(84)])] },
  { id: "draw_ten_men", yes: [game([H(10), A(50)], { mine: { red: 1 } }), { redBy: { mine: 30, theirs: null } }], no: [game([H(10), A(50)], { mine: { red: 1 } })] },
  { id: "draw_goal_fest", yes: [game([H(10), A(20), H(30), A(40), H(50), A(60)])], no: [game([H(10), A(20), H(30), A(40)])] },
  { id: "draw_top_side", yes: [game([]), table(10, 3)], no: [game([]), table(10, 5)] },
  { id: "draw_lower_side", yes: [game([]), table(3, 15)], no: [game([]), table(8, 15)] },
  { id: "draw_goalless_dominant", yes: [game([], { mine: { shots: 18 }, theirs: { shots: 6 } })], no: [game([], { mine: { shots: 13 }, theirs: { shots: 6 } })] },
  { id: "draw_goalless_held_out", yes: [game([], { mine: { shots: 5 }, theirs: { shots: 15 } })], no: [game([], { mine: { shots: 7, saves: 3 }, theirs: { shots: 14 } })] },
  { id: "draw_run", yes: [game([]), { form: "DWWL" }], no: [game([]), { form: "DWL" }] },
  { id: "draw_run", yes: [game([]), { form: "DLDW" }], no: [game([]), { form: "DLD" }] },
  { id: "draw_goalless_quiet", yes: [game([], { mine: { onTarget: 1 }, theirs: { onTarget: 2 } })], no: [game([], { mine: { onTarget: 2 }, theirs: { onTarget: 2 } })] },
  { id: "draw_pegged_back", yes: [game([H(10), A(50)])], no: [game([A(10), H(50)])] },
  { id: "draw_levelled", yes: [game([A(10), H(50)])], no: [game([H(10), A(50)])] },
  { id: "draw_goalless", yes: [game([])], no: [game([], { teamScore: 1, oppScore: 1 })] },
  // Defeats
  { id: "loss_blown_lead", yes: [game([H(10), H(20), A(50), A(60), A(75)])], no: [game([H(10), A(20), H(30), A(40), A(50)])] },
  { id: "loss_late", yes: [game([H(23), A(61), A(88)])], no: [game([A(30), A(87), H(90, { extra: 1 })])] },
  { id: "loss_gone_by_ht", yes: [game([A(10), A(20), A(30)])], no: [game([A(10), A(20), A(50)])] },
  { id: "loss_ten_men", yes: [game([A(60)], { mine: { red: 1 } }), { redBy: { mine: 30, theirs: null } }], no: [game([A(60)], { mine: { red: 1 } }), { redBy: { mine: 70, theirs: null } }] },
  { id: "loss_hat_trick_against", yes: [game([A(10, { id: 9 }), A(20, { id: 9 }), A(60, { id: 9 })])], no: [game([A(10, { id: 9 }), A(20, { id: 9 }), A(60)])] },
  { id: "loss_to_bottom", yes: [game([A(60)]), table(5, 19)], no: [game([A(60)]), table(5, 17)] },
  { id: "loss_dominated", yes: [game([A(60)], { mine: { shots: 18 }, theirs: { shots: 6 } })], no: [game([A(60)], { mine: { shots: 13 }, theirs: { shots: 6 } })] },
  { id: "loss_dominated", yes: [game([A(60)], { mine: { xg: 1.9 }, theirs: { xg: 0.7 } })], no: [game([A(60)], { mine: { xg: 1.5 }, theirs: { xg: 0.7 } })] },
  { id: "loss_run", yes: [game([A(60)]), { form: "LLW" }], no: [game([A(60)]), { form: "LW" }] },
  { id: "loss_run", yes: [game([A(60)]), { form: "DLDW" }], no: [game([A(60)]), { form: "DLD?" }] },
  { id: "loss_late_consolation", yes: [game([A(10), A(20), H(82)])], no: [game([A(10), A(20), H(79)])] },
  { id: "loss_brace_against", yes: [game([A(10, { id: 9 }), A(60, { id: 9 })])], no: [game([A(10), A(60)])] },
  { id: "loss_penalty_decider", yes: [game([A(10, { isPenalty: true })])], no: [game([A(10)])] },
  { id: "loss_own_goal_decider", yes: [game([A(10, { isOwnGoal: true })])], no: [game([A(10)])] },
  { id: "loss_early_goal", yes: [game([A(10)])], no: [game([A(16)])] },
  { id: "loss_heavy", yes: [game([A(10), A(20), A(60), A(70)])], no: [game([A(10), A(20), H(60), A(70)])] },
  { id: "loss_to_top_side", yes: [game([A(10), A(60)]), table(10, 2)], no: [game([A(10), A(60)]), table(10, 4)] },
  { id: "loss_winner_from_level", yes: [game([H(10), A(20), A(70)])], no: [game([A(30), A(70)])] },
  { id: "loss_never_level", yes: [game([A(30), A(70)])], no: [game([H(10), A(20), A(30)])] },
];

Deno.test("every situation has a case that fires it and a near miss that does not", () => {
  for (const c of CASES) {
    eq(id(...c.yes), c.id, `${c.id} fires`);
    assert(id(...c.no) !== c.id, `${c.id} near miss fired: ${pickSayLine(c.no[0], c.no[2] ?? new Map(), false, c.no[1] ?? {})?.line}`);
  }
  const covered = new Set(CASES.map((c) => c.id));
  for (const s of SITUATIONS) assert(covered.has(s.id), `no test case for ${s.id}`);
});

Deno.test("the lines say the true fact", () => {
  const say = (v: VerdictInput, ctx: SayContext = {}, info = new Map<number, ScorerInfo>()) => renderSayLine(v, "fallback", info, false, ctx);
  eq(say(game([H(10)]), table(8, 1)), "Beat Leeds, and they were top before kickoff. Statement win.", "top");
  eq(say(game([H(10)]), { form: "LDLW" }), "First win in four games. Needed that one against Leeds.", "first win in four");
  eq(say(game([H(10)]), { form: "LLLW" }), "Beat Leeds, and that ends a run of three defeats. Needed that.", "three defeats");
  eq(say(game([H(10)]), { form: "WWD" }), "Beat Leeds, and that's three wins in a row now. They're flying.", "three in a row");
  eq(say(game([H(10)], { mine: { shots: 5 }, theirs: { shots: 16 } })), "Leeds had 16 shots to their 5, and they still won. Smash and grab.", "outshot");
  eq(say(game([H(10, { isPenalty: true, player: "Bukayo Saka" })])), "Won 1-0 with a penalty from Saka. Cool as you like.", "penalty");
  eq(say(game([A(10), A(20), H(82, { player: "B. Saka" })])), "Saka pulled one back in the 82nd minute, but it came too late.", "consolation");
  eq(say(game([H(10, { player: "M. Odegaard" }), A(50)])), "Odegaard put them ahead, but Leeds levelled in the 50th minute. Should've pushed on.", "pegged back");
  // A 4-4 from 2-4: the last time they were two down, not the first.
  const fourFour = [A(1), A(4), H(16), H(44), A(48), A(53), H(90, { extra: 2 }), H(90, { extra: 6, player: "Patrick Dorgu" })];
  eq(say(game(fourFour)), "Two down after 53 minutes, and Dorgu levels it in stoppage time. That's character.", "4-4 from 2-4");
  eq(say({ ...game(fourFour), goals: sideGoals(fourFour, "away") }),
    "4-2 up after 53 minutes, and pegged back to 4-4 in stoppage time. Should have been won.", "4-4 from 4-2");
  // A red card the snapshots never saw before the winner says nothing about it.
  eq(id(game([H(10), A(20), H(60)], { theirs: { red: 1 } })), "win_saw_it_out", "no red without its minute");
});

Deno.test("falls back to the talking point only with nothing true to say", () => {
  eq(renderSayLine(game([], { teamScore: 2, oppScore: 1 }), "fallback", new Map()), "fallback", "a win with no goal list and no context");
  eq(renderSayLine({ ...game([H(10)]), unusualFinish: true }, "fallback", new Map()), "fallback", "extra time");
  eq(renderSayLine(game([H(10)]), "Through to the last 16.", new Map(), true), "Through to the last 16.", "settled tie");
  // The same win, with form, now has something to say.
  eq(pickSayLine(game([], { teamScore: 2, oppScore: 1 }), new Map(), false, { form: "WWL" })?.id, "win_streak", "form needs no goal list");
});

Deno.test("the variant is the same every time and differs across clubs", () => {
  const v = game([H(10, { id: 7, player: "B. Saka" }), A(20), H(30, { id: 7, player: "B. Saka" })]);
  const lines = new Set<string>();
  for (let i = 0; i < 40; i++) {
    const seed = `${1557400 + i}:arsenal`;
    const a = renderSayLine(v, "x", new Map(), false, { seed });
    eq(renderSayLine(v, "x", new Map(), false, { seed }), a, "stable");
    lines.add(a);
  }
  assert(lines.size >= 2, "more than one variant in use");
  eq(renderSayLine(v, "x", new Map()), "Two goals for Saka in a 2-1 win. What a day.", "no seed: the first variant");
});

const BANNED = [
  /\b(he|him|his)\b/i, // never about him, and no pronoun she would have to explain
  /^(Ask|Give|Let|Tell)\b/,
  /how (he|you) feel/i,
  /Fine margins|A win's a win|That's football|tough one to take/i,
  /[–—]/,
];

Deno.test("voice sweep: every line is hers, specific and short, across shapes and contexts", () => {
  const H_ = (m: number, x: number | null = null, more = {}) => ev("home", m, { extra: x, ...more });
  const A_ = (m: number, x: number | null = null, more = {}) => ev("away", m, { extra: x, ...more });
  const lists: StoredGoalEvent[][] = [
    [A_(11), A_(17), H_(58), H_(83), H_(86)], [A_(55), A_(60), H_(70), H_(80), H_(90, 4)], [A_(5), A_(9), H_(30), H_(50), H_(70)],
    [A_(10), A_(30), H_(60), H_(75)], [A_(10), A_(30), H_(60), H_(89)], [H_(10), H_(20), A_(50), A_(60), A_(75)],
    [H_(10), H_(20), A_(50), A_(60), A_(88)], [H_(10), H_(20), A_(50), A_(90, 2)], [H_(10), H_(20), A_(50), A_(60)],
    [H_(23), A_(61), H_(88)], [A_(23), H_(61), H_(88)], [A_(30), H_(60), H_(70)], [H_(5), H_(50)], [H_(40)], [H_(5), H_(20), H_(60), A_(70)],
    [A_(30), H_(89)], [H_(30), A_(89)], [A_(30), A_(87), H_(90, 1)], [H_(1), A_(2)], [], [A_(10), A_(20), A_(30), H_(40), H_(50), H_(60)],
    [H_(45, 3, { isPenalty: true })], [A_(12, null, { isOwnGoal: true })], [H_(10, null, { id: 5 }), H_(20, null, { id: 5 }), H_(30, null, { id: 5 }), H_(40), A_(80)],
    [A_(10, null, { id: 6 }), A_(30, null, { id: 6 }), A_(50, null, { id: 6 }), A_(60), A_(70)], [H_(10), A_(20), H_(30), A_(40), H_(50), A_(60), H_(70), A_(80)],
  ];
  const stats = [
    {}, { mine: { shots: 4, onTarget: 1, saves: 7, red: 1 }, theirs: { shots: 20, onTarget: 0, saves: 1, red: 0 } },
    { mine: { shots: 22, onTarget: 9, xg: 3.1, red: 0 }, theirs: { shots: 3, onTarget: 1, saves: 8, red: 2, xg: 0.2 } },
  ];
  const ctxs: SayContext[] = [
    {}, { form: "LLLLW", table: { mine: 3, theirs: 19, size: 20, played: 12 }, redBy: { mine: 30, theirs: 30 } },
    { form: "WWWWD", table: { mine: 18, theirs: 1, size: 20, played: 12 }, venue: "away", redBy: { mine: 70, theirs: 45 } },
    { form: "DLDLW", table: { mine: 12, theirs: 2, size: 20, played: 6 } },
  ];
  let n = 0;
  for (const list of lists) {
    for (const side of ["home", "away"] as const) {
      const gf = list.filter((e) => e.side === side).length, ga = list.length - gf;
      const ht = list.filter((e) => e.minute! <= 45), hh = ht.filter((e) => e.side === side).length;
      for (const [teamName, opponentName] of [["Paris Saint Germain", "Kauno Žalgiris"], ["Spurs", "Wolverhampton Wanderers"]]) {
        for (const s of stats) {
          for (const ctx of ctxs) {
            for (const seed of ["1:a", "2:b", "3:c"]) {
              const v: VerdictInput = {
                teamName, opponentName, teamScore: gf, oppScore: ga, state: gf > ga ? "win" : gf < ga ? "loss" : "draw",
                ht: { mine: hh, theirs: ht.length - hh }, goals: sideGoals(list, side), mine: {}, theirs: {}, unusualFinish: false, fallback: "", ...s,
              };
              const r = pickSayLine(v, new Map(), false, { ...ctx, seed });
              if (!r) continue;
              n++;
              assert(r.line.length <= MAX_SAY, `too long (${r.line.length}): ${r.line}`);
              for (const b of BANNED) assert(!b.test(r.line), `${r.id} breaks ${b}: ${r.line}`);
              assert(/[.!]$/.test(r.line), `ends a sentence: ${r.line}`);
              assert(!/undefined|null|NaN|\$\{/.test(r.line), `a hole in the line: ${r.line}`);
            }
          }
        }
      }
    }
  }
  assert(n > 1000, `swept ${n} lines`);
  // Every phrasing of every situation, not only the one a seed picked.
  for (const c of CASES) {
    const [v, ctx = {}, info = new Map()] = c.yes;
    for (const opponentName of ["Paris Saint Germain", "Spurs"]) {
      for (let i = 0; i < 32; i++) {
        const r = pickSayLine({ ...v, opponentName }, info, false, { ...ctx, seed: `s${i}` })!;
        assert(r.line.length <= MAX_SAY, `too long: ${r.line}`);
        for (const b of BANNED) assert(!b.test(r.line), `${c.id} variant breaks ${b}: ${r.line}`);
      }
    }
  }
});

Deno.test("headRun: an exact run or nothing", () => {
  const W = (c: string) => c === "W";
  eq(headRun("WWL", W), 2, "two then a loss");
  eq(headRun("WW", W), null, "runs off the end of what we hold");
  eq(headRun("WW?L", W), null, "runs into a shootout");
  eq(headRun("LWW", W), 0, "no run");
  eq(headRun(null, W), null, "no form");
});

Deno.test("formBefore: newest first, friendlies out, shootouts unknown, nothing after kickoff", () => {
  const fx = (date: string, home: number, away: number, hg: number, ag: number, status = "FT", league = { id: 39, name: "Premier League" }) =>
    ({ fixture: { date, status: { short: status } }, league, teams: { home: { id: home }, away: { id: away } }, goals: { home: hg, away: ag } });
  const resp = [
    fx("2026-11-07T15:00:00+00:00", 42, 64, 1, 0), // this game itself: not before kickoff
    fx("2026-11-04T20:00:00+00:00", 560, 42, 1, 2),
    fx("2026-10-27T20:00:00+00:00", 1, 42, 1, 1, "PEN", { id: 48, name: "League Cup" }),
    fx("2026-10-24T14:00:00+00:00", 42, 45, 0, 2),
    fx("2026-08-01T14:00:00+00:00", 42, 99, 5, 0, "FT", { id: 667, name: "Friendlies Clubs" }),
    fx("2026-10-18T15:30:00+00:00", 65, 42, 1, 1),
  ];
  eq(formBefore(resp, 42, "2026-11-07T15:00:00Z"), "W?LD", "form");
  eq(formBefore("nope", 42, "2026-11-07T15:00:00Z"), "", "junk");
});

Deno.test("redKnownBy: the earliest snapshot that counted the red", () => {
  const snaps = { "30": { elapsed: 30, home: { red: 0 }, away: { red: 0 } }, ht: { elapsed: 45, home: { red: 1 }, away: { red: 0 } }, "70": { elapsed: 71, home: { red: 1 }, away: { red: 1 } } };
  eq(redKnownBy(snaps, "home"), 45, "home by half-time");
  eq(redKnownBy(snaps, "away"), 71, "away by 71");
  eq(redKnownBy({ ft: { home: { red: 1 } } }, "home"), null, "only at full time: unknown");
  eq(redKnownBy(null, "home"), null, "no snapshots");
});

Deno.test("rankAfter: applies or takes back results, ties have no position", () => {
  const rows = [
    { apiId: 1, points: 10, gd: 5, gf: 10 }, { apiId: 2, points: 9, gd: 3, gf: 8 },
    { apiId: 3, points: 7, gd: 0, gf: 6 }, { apiId: 4, points: 7, gd: 0, gf: 6 },
  ];
  const r = rankAfter(rows, [{ home: 2, away: 1, hg: 2, ag: 0 }])!;
  eq([r.get(2), r.get(1), r.get(3), r.get(4)], [1, 2, null, null], "applied; 3 and 4 level on everything");
  const back = rankAfter([{ apiId: 2, points: 12, gd: 5, gf: 10 }, { apiId: 1, points: 10, gd: 3, gf: 10 }], [{ home: 2, away: 1, hg: 2, ag: 0 }], -1)!;
  eq([back.get(1), back.get(2)], [1, 2], "taken back");
  eq(rankAfter(rows, [{ home: 1, away: 99, hg: 1, ag: 0 }]), null, "a club not in the table");
});

Deno.test("preKickoffTable: a clean snapshot plus the results since, or nothing", () => {
  const row = (id: number, points: number, played = 9) => ({ team: { id }, points, goalsDiff: 0, all: { played, goals: { for: 10 } } });
  const log = (at: string, rows: unknown[]) => ({ fetched_at: at, data: { response: [{ league: { id: 39, standings: [rows] } }] } });
  const rows = [row(1, 20), row(2, 18), row(3, 15), row(4, 3)];
  const g = (kickoff: string, home: number, away: number, hg: number, ag: number, status = "FT") => ({ kickoff, status, home, away, hg, ag });
  const kickoff = "2026-11-08T17:30:00Z";
  const sides = [{ apiId: 3, oppApiId: 4 }, { apiId: 4, oppApiId: 3 }];
  // A 12:30 game: the 14:00 snapshot was taken while it was on, the 10:00 one
  // is clean; the result after it is applied (4 beat 1: 4 still 4th, 1 still top).
  const games = [g("2026-11-08T12:30:00Z", 4, 2, 3, 0)];
  const t = preKickoffTable([log("2026-11-08T14:00:00Z", [row(2, 99)]), log("2026-11-08T10:00:00Z", rows)], games, kickoff, sides)!;
  eq(t.get(3), { mine: 3, theirs: 4, size: 4, played: 9 }, "ours");
  eq(t.get(4), { mine: 4, theirs: 3, size: 4, played: 10 }, "theirs, with the 12:30 game counted");
  // A 15:30 game may still have been on at 17:30.
  eq(preKickoffTable([log("2026-11-08T10:00:00Z", rows)], [g("2026-11-08T15:30:00Z", 1, 2, 1, 0)], kickoff, sides), null, "game still on");
  // A game after the snapshot with no result we can trust.
  eq(preKickoffTable([log("2026-11-08T10:00:00Z", rows)], [g("2026-11-08T12:30:00Z", 1, 2, 0, 0, "NS")], kickoff, sides), null, "unknown status");
  eq(preKickoffTable([], games, kickoff, sides), null, "no snapshot");
});
