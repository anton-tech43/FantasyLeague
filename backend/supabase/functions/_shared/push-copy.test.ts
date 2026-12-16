// Say it once (Anton, 2026-12-16): the title carries the score and both teams,
// the APNs subtitle the competition, and the body only what it means. This
// file checks that rule across every live push and prints what a lock screen
// shows for a fixed set of fixtures:
//   deno test -A backend/supabase/functions/_shared/push-copy.test.ts

import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { buildAPNsPayload } from "./apns-client.ts";
import {
  type GoalPushCopy,
  knockoutOutcome,
  renderExtraTimePush,
  renderFullTimePush,
  renderGoalPush,
  renderHalfTimePush,
  renderKickoffSoonPush,
  seededRng,
} from "./goal-push.ts";
import { pushSubtitle } from "./league-helpers.ts";
import { renderMatchdayReminder } from "./matchday-reminder-copy.ts";
import { renderVarPush } from "./var-push.ts";
import { renderWatchPush } from "./watch-push.ts";

const ARS = { id: "arsenal", name: "Arsenal", flag: "" };
const BOU = { id: "bournemouth", name: "Bournemouth", flag: "" };
const PSG = { id: "psg", name: "Paris Saint-Germain", flag: "" };

/// Every scoreline in the title ("2-1", "(4-2 on pens)") stays out of the
/// body, and so does the team pair.
function saysItOnce(label: string, c: GoalPushCopy, home: { id: string; name: string }, away: { id: string; name: string }) {
  for (const [side, body] of Object.entries(c.bodies)) {
    const title = c.titles?.[side] ?? c.title;
    for (const score of title.match(/\d+-\d+/g) ?? []) {
      assertEquals(body.includes(score), false, `${label} [${side}] body repeats ${score}: ${body}`);
    }
    assertEquals(body.includes(home.name) && body.includes(away.name), false, `${label} [${side}] body names both teams: ${body}`);
  }
}

Deno.test("say it once: no body repeats its title's score or both teams, whatever the state", () => {
  for (let seed = 0; seed < 40; seed++) {
    const rng = seededRng(seed);
    for (const [hg, ag] of [[0, 0], [1, 0], [0, 1], [1, 1], [2, 0], [0, 2], [2, 1], [1, 2], [3, 3], [4, 0]]) {
      for (const side of ["home", "away", "both"] as const) {
        saysItOnce("goal", renderGoalPush({ home: ARS, away: BOU, homeGoals: hg, awayGoals: ag, side, scorerLine: "Saka 67'.", rng }), ARS, BOU);
      }
      saysItOnce("ht", renderHalfTimePush({ home: ARS, away: BOU, homeGoals: hg, awayGoals: ag, rng }), ARS, BOU);
      saysItOnce("ft", renderFullTimePush({ home: ARS, away: BOU, homeGoals: hg, awayGoals: ag, ht: { home: 0, away: 1 }, rng }), ARS, BOU);
      saysItOnce("var", renderVarPush({ home: ARS, away: BOU, homeGoals: hg, awayGoals: ag, who: "Kluivert" }), ARS, BOU);
    }
    saysItOnce("kickoff", renderKickoffSoonPush({ home: ARS, away: BOU, rng }), ARS, BOU);
    saysItOnce("et", renderExtraTimePush({ home: ARS, away: BOU, goals: 2 }), ARS, BOU);
    saysItOnce("ft pens", renderFullTimePush({
      home: ARS, away: BOU, homeGoals: 1, awayGoals: 1, pens: { home: 4, away: 2 }, rng,
      cupBySide: { arsenal: "through", bournemouth: "out" },
      competitionBySide: { arsenal: knockoutOutcome(48, "Quarter-finals", true), bournemouth: knockoutOutcome(48, "Quarter-finals", false) },
    }), ARS, BOU);
  }
});

Deno.test("say it once: the Champions League bell (watch-push.ts) never repeats its title in the body", () => {
  const home = { id: "home", name: "Inter" }, away = { id: "away", name: "Real Madrid" };
  for (const [hg, ag] of [[0, 0], [1, 0], [0, 1], [2, 1], [3, 3]]) {
    for (const ev of ["kickoff", "goal", "var", "ht", "ft"] as const) {
      for (const extra of [{ scorer: "L. Martínez 23'." }, { scorer: null, scoredBy: "Inter" }, { who: "own" }, { pens: { home: 4, away: 3 } }]) {
        const c = renderWatchPush(ev, { home: home.name, away: away.name, homeGoals: hg, awayGoals: ag, ...extra });
        assertEquals(c.title.startsWith(ev === "ht" || ev === "ft" ? "Inter" : ev === "kickoff" ? "Kick-off: Inter" : ev === "goal" ? "GOAL: Inter" : "No goal: Inter"), true, `home first: ${c.title}`);
        saysItOnce(`watch ${ev}`, { title: c.title, bodies: { home: c.body } }, home, away);
      }
    }
  }
});

Deno.test("pushSubtitle: Premier League, Champions League, League Cup and FA Cup by round", () => {
  assertEquals(pushSubtitle(39, "Regular Season - 17"), "Premier League");
  assertEquals(pushSubtitle(2, "League Stage - 6"), "Champions League");
  assertEquals(pushSubtitle(2, "Round of 16"), "Champions League, last 16");
  assertEquals(pushSubtitle(48, "Quarter-finals"), "League Cup, quarter-final");
  assertEquals(pushSubtitle(45, "3rd Round"), "FA Cup, 3rd round");
  assertEquals(pushSubtitle(45, undefined), "FA Cup");
  assertEquals(pushSubtitle(1, "Final"), undefined, "the World Championship is retired: unchanged");
  assertEquals(pushSubtitle(null), undefined);
  assertEquals(pushSubtitle(999), undefined, "an unknown league gets no guess");
});

Deno.test("buildAPNsPayload: the subtitle rides along only when given", () => {
  const withSub = buildAPNsPayload("", "b", "live-goal-1", "C", false, "b", "t", "arsenal", "Premier League");
  assertEquals(withSub.aps.alert, { title: "t", subtitle: "Premier League", body: "b" });
  const without = buildAPNsPayload("", "b", "live-goal-1", "C", false, "b", "t", "arsenal");
  assertEquals("subtitle" in without.aps.alert, false);
});

Deno.test("the reminder: the competition in the subtitle, never in the title or body", () => {
  const r = renderMatchdayReminder({
    teamName: "Arsenal", opponent: "Bournemouth", kickoffUtc: new Date("2026-12-16T19:45:00Z"),
    now: new Date("2026-12-16T07:00:00Z"), competition: pushSubtitle(48, "Quarter-finals"), rng: () => 0,
  });
  assertEquals(r.subtitle, "League Cup, quarter-final");
  assertEquals(r.title, "Arsenal play today");
  assertEquals(r.body.includes("League Cup"), false);
});

// The replay: what the lock screen shows, title / subtitle / body, for the
// fixtures in the brief. Read it after any copy change.
Deno.test("replay: title / subtitle / body per push", () => {
  const rows: string[] = [];
  const show = (label: string, c: GoalPushCopy, league: number, round?: string) => {
    for (const [side, body] of Object.entries(c.bodies)) {
      const p = buildAPNsPayload("", body, "x", "C", false, body, c.titles?.[side] ?? c.title, side, pushSubtitle(league, round));
      rows.push(`${label} [${side}]\n  ${p.aps.alert.title}\n  ${p.aps.alert.subtitle ?? "(no subtitle)"}\n  ${p.aps.alert.body}`);
    }
  };
  const rng = () => 0;
  show("PL goal", renderGoalPush({ home: ARS, away: BOU, homeGoals: 2, awayGoals: 1, side: "home", scorerLine: "Saka 67'.", rng }), 39);
  show("CL goal", renderGoalPush({ home: PSG, away: ARS, homeGoals: 1, awayGoals: 1, side: "away", scorerLine: "Ødegaard 71'.", rng }), 2, "League Stage - 6");
  show("Kickoff", renderKickoffSoonPush({ home: ARS, away: BOU, rng }), 39);
  show("Half-time", renderHalfTimePush({ home: PSG, away: ARS, homeGoals: 0, awayGoals: 1, rng }), 2, "League Stage - 6");
  show("Extra time", renderExtraTimePush({ home: ARS, away: BOU, goals: 1 }), 48, "Quarter-finals");
  show("LC full-time on pens", renderFullTimePush({
    home: ARS, away: BOU, homeGoals: 1, awayGoals: 1, pens: { home: 4, away: 2 }, rng,
    cupBySide: { arsenal: "through", bournemouth: "out" },
    competitionBySide: { arsenal: knockoutOutcome(48, "Quarter-finals", true), bournemouth: knockoutOutcome(48, "Quarter-finals", false) },
  }), 48, "Quarter-finals");
  show("PL full-time", renderFullTimePush({ home: ARS, away: BOU, homeGoals: 2, awayGoals: 1, rng }), 39);
  show("VAR", renderVarPush({ home: ARS, away: BOU, homeGoals: 1, awayGoals: 0, who: "Kluivert" }), 39);
  const r = renderMatchdayReminder({
    teamName: "Arsenal", opponent: "Bournemouth", kickoffUtc: new Date("2026-12-16T19:45:00Z"),
    now: new Date("2026-12-16T07:00:00Z"), competition: pushSubtitle(48, "Quarter-finals"), rng,
  });
  rows.push(`Reminder [arsenal]\n  ${r.title}\n  ${r.subtitle}\n  ${r.body}`);
  console.log(rows.join("\n"));
});
