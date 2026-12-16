// match-watcher/watch-night.ts — Champions League night: the watch list's state, stat line and bells.
//
// docs/CL_NIGHT_DESIGN.md. Every league-2 fixture the tick fetched, ours or
// not, keeps a row in watch_fixtures (never match_status_state: no club path
// reads this). Per tick, after the club pushes have gone:
//   1. the state is upserted first; a failed write sends nothing (at most once)
//   2. pushes to the phones that put a bell on the match (PUSH_RULES.md §1),
//      each marker claimed before the send; a phone that follows a side and
//      gets that event from the club path is skipped, the club push wins
//   3. the stat line: _shared/match-take.ts at 30', HT, 70' and FT, neutral
//      (home side first, then away), at most MAX_STAT_FETCHES calls a tick;
//      before kickoff the league-phase positions ("3rd v 21st")
//   4. a match that is over leaves every phone's bells
// The sends are a dry run (logged to pipeline_health) unless the
// WATCH_PUSH_ENABLED secret is "1".

import {
  deactivateTokens,
  fetchAllRows,
  getSupabaseClient,
  isTokenBad,
  isTokenDead,
  markBadTokens,
} from "../_shared/supabase-client.ts";
import { mapWithConcurrency, PUSH_CONCURRENCY } from "../_shared/concurrency.ts";
import { isSingleLegTie, pushSubtitle } from "../_shared/league-helpers.ts";
import {
  formatScorerLine,
  type GoalEvent,
  pickLatestGoalForTeam,
  reconcileGoalEvents,
  toStoredGoalEvents,
} from "../_shared/goal-push.ts";
import { minTierForLiveEvent, resultStillNews, tierReceives } from "../_shared/push-tiers.ts";
import { buildAPNsPayload, sendPushNotification } from "../_shared/apns-client.ts";
import { takeMomentFor, type TakeMoment } from "../_shared/match-take.ts";
import { renderWatchPush, type WatchEvent } from "../_shared/watch-push.ts";
import { FINISHED_STATUSES } from "./constants.ts";
import { type ApiFixture, fetchGoalEvents } from "./feed.ts";
import { MAX_STAT_FETCHES, pickStatFetches, writePreLines, writeWatchTake } from "./watch-line.ts";
import { stepVar } from "./var-correction.ts";

type Supabase = ReturnType<typeof getSupabaseClient>;

export const WATCH_LEAGUE = 2;
/// The terminal set poll_leagues and save_watch_fixtures use.
export const WATCH_TERMINAL = new Set(["FT", "AET", "PEN", "PST", "CANC", "ABD", "AWD", "WO"]);
/// Statuses in which the score can move (a shootout never moves `goals`).
const PLAYING = new Set(["1H", "HT", "2H", "ET", "BT"]);
/// Written on the first poll: the seed's own NS is not an observation.
export const POLLED = "POLLED";
const CATEGORY: Record<WatchEvent, string> = {
  kickoff: "WC_KICKOFF_SOON", goal: "WC_GOAL", var: "WC_GOAL", ht: "WC_HALFTIME", ft: "WC_RESULT",
};

export const watchPushMode = (env: string | undefined = Deno.env.get("WATCH_PUSH_ENABLED")): "live" | "dry_run" =>
  env === "1" ? "live" : "dry_run";

export interface WatchRow {
  fixture_id: number;
  round?: string | null;
  kickoff_time?: string;
  status: string;
  home_goals: number | null;
  away_goals: number | null;
  line?: string | null;
  line_moment?: string | null;
  markers: string[] | null;
  stat_snapshots?: Record<string, unknown> | null;
  goal_events?: unknown;
}

export interface WatchPush {
  event: WatchEvent;
  marker: string;
  /// Goal: which side's score went up ("both" when the two did in one poll).
  side?: "home" | "away" | "both";
  /// Goal ruled out: varLine's `who`.
  who?: string;
}

export interface WatchStep {
  /// The state to upsert; never `markers` (merged by add/remove instead).
  row: Record<string, unknown>;
  status: string;
  /// The markers this poll leaves, and the change from the prior row.
  markers: string[];
  markersAdd: string[];
  markersRemove: string[];
  /// Entering a break or the end: the in-play line is no longer true.
  clearLine: boolean;
  pushes: WatchPush[];
  moment: TakeMoment | null;
  /// Over: the bells come off every phone after this tick's pushes (every
  /// tick the row is terminal; the release is idempotent).
  terminal: boolean;
}

// stepVar speaks the club path's markers; ours are WATCH_GOAL / WATCH_VAR.
const toVar = (m: string) => m.replace(/^WATCH_GOAL:/, "GOAL_PUSH:").replace(/^WATCH_VAR:/, "VAR_PUSH:");
const fromVar = (m: string) => m.replace(/^GOAL_PUSH:/, "WATCH_GOAL:").replace(/^VAR_PUSH:/, "WATCH_VAR:");

/// One poll of one watch fixture: the row to write and what it may push. Pure.
/// Nothing pushes on the first poll: `prior` without POLLED is the seed's row.
export function stepWatch(prior: WatchRow | null, fx: ApiFixture, now: Date = new Date()): WatchStep {
  const raw = fx.fixture.status.short;
  const h = fx.goals.home, a = fx.goals.away;
  // As tick.ts: a single-leg tie the feed calls finished while level is held.
  const status = raw === "FT" && h != null && h === a && isSingleLegTie(WATCH_LEAGUE, fx.league?.round) ? "BT" : raw;
  const markers = prior?.markers ?? [];
  const was = prior && markers.includes(POLLED) ? prior.status : null;
  const v = stepVar(markers.map(toVar), was ? prior : null, h, a, PLAYING.has(status));
  const next = v.markers.map(fromVar);
  if (!next.includes(POLLED)) next.push(POLLED);

  const pushes: WatchPush[] = [];
  if (was) {
    // On the whistle only: a kickoff seen at 20' is not news.
    const early = (fx.fixture.status.elapsed ?? 0) <= 5;
    if ((was === "NS" || was === "TBD") && status === "1H" && early) pushes.push({ event: "kickoff", marker: "WATCH_KICK" });
    const up = (n: number | null, p: number | null | undefined) => n != null && n > (p ?? 0);
    const hu = up(h, prior!.home_goals), au = up(a, prior!.away_goals);
    if (PLAYING.has(status) && (hu || au)) {
      pushes.push({ event: "goal", marker: `WATCH_GOAL:${h}-${a}`, side: hu && au ? "both" : hu ? "home" : "away" });
    }
    if (v.push) pushes.push({ event: "var", marker: `WATCH_VAR:${v.push.score}`, who: v.push.who });
    if (was === "1H" && status === "HT") pushes.push({ event: "ht", marker: "WATCH_HT" });
    if (
      FINISHED_STATUSES.has(status) && !FINISHED_STATUSES.has(was) &&
      resultStillNews(fx.fixture.date, now)
    ) pushes.push({ event: "ft", marker: "WATCH_FT" });
  }
  return {
    row: {
      fixture_id: fx.fixture.id,
      league_id: WATCH_LEAGUE,
      round: fx.league?.round ?? null,
      kickoff_time: fx.fixture.date,
      status,
      elapsed: fx.fixture.status.elapsed,
      home_api_id: fx.teams.home.id,
      away_api_id: fx.teams.away.id,
      home_name: fx.teams.home.name,
      away_name: fx.teams.away.name,
      home_goals: h,
      away_goals: a,
      updated_at: now.toISOString(),
    },
    status,
    markers: next,
    markersAdd: next.filter((m) => !markers.includes(m)),
    markersRemove: markers.filter((m) => !next.includes(m)),
    clearLine: (status === "HT" && prior?.status !== "HT") ||
      (FINISHED_STATUSES.has(status) && !FINISHED_STATUSES.has(prior?.status ?? "")),
    pushes: pushes.filter((p) => !markers.includes(p.marker)),
    moment: takeMomentFor(status, fx.fixture.status.elapsed, was, markers),
    terminal: WATCH_TERMINAL.has(status),
  };
}

/// The scorer and minute for a goal push, only when the feed's list for that
/// side holds exactly as many goals as its score (as var-correction.ts's
/// whoScored): a lagging list would name the previous scorer. Null otherwise,
/// and for two goals in one poll.
export function scorerFor(
  events: readonly GoalEvent[] | null | undefined,
  side: "home" | "away" | "both" | undefined,
  fx: ApiFixture,
): string | null {
  if (!Array.isArray(events) || (side !== "home" && side !== "away")) return null;
  const teamId = side === "home" ? fx.teams.home.id : fx.teams.away.id;
  const goals = side === "home" ? fx.goals.home : fx.goals.away;
  if (events.filter((e) => e.teamApiId === teamId).length !== goals) return null;
  return formatScorerLine(pickLatestGoalForTeam(events, teamId));
}

export interface BellDevice {
  apns_token: string;
  tier: number | null;
  team_id?: string | null;
  team_ids?: string[] | null;
  apns_environment?: string | null;
  watch_fixture_ids?: number[] | null;
}

/// Does this phone get this bell push? It put a bell on the match, and the
/// club path is not already sending it the same event: following a side we
/// push for (`clubSides`, active clubs in the fixture) at a tier that event
/// reaches. A Light follower still gets kickoff and half time from the bell.
export function receivesBell(
  d: BellDevice,
  fixtureId: number,
  clubSides: readonly string[],
  event: WatchEvent,
  round: string | null | undefined,
): boolean {
  if (!(d.watch_fixture_ids ?? []).includes(fixtureId)) return false;
  // As push.ts: the arrays when present, the legacy scalar only without them.
  const followed = d.team_ids ?? (d.team_id ? [d.team_id] : []);
  if (!clubSides.some((s) => followed.includes(s))) return true;
  return !tierReceives(d.tier, minTierForLiveEvent(event, WATCH_LEAGUE, round ?? undefined));
}

/// Sends, or in a dry run only counts. `send` is injected for the test.
export async function deliver<R, S extends { success: boolean }>(
  mode: "live" | "dry_run",
  recipients: readonly R[],
  send: (r: R) => Promise<S>,
): Promise<{ sent: number; failed: number; results: Array<{ r: R; res: S }> }> {
  if (mode === "dry_run") return { sent: 0, failed: 0, results: [] };
  const results = await mapWithConcurrency(recipients, PUSH_CONCURRENCY, async (r) => ({ r, res: await send(r) }));
  const sent = results.filter((x) => x.res.success).length;
  return { sent, failed: results.length - sent, results };
}

const health = (supabase: Supabase, row: Record<string, unknown>) =>
  supabase.from("pipeline_health").insert(row).then(({ error }) => error && console.warn("watch: pipeline_health insert failed:", error.message));

/// One tick of the watch list. Never throws past its caller's catch on purpose
/// either: every phase is best-effort and the club pushes have already gone.
export async function watchNight(
  supabase: Supabase,
  fixtures: readonly ApiFixture[],
  apiKey: string,
  teamIdMap: ReadonlyMap<number, string>,
  activeTeamIds: ReadonlySet<string>,
): Promise<void> {
  const fxs = fixtures.filter((f, i) =>
    f?.league?.id === WATCH_LEAGUE && f.fixture?.id && f.fixture.date && f.teams?.home?.name && f.teams?.away?.name &&
    fixtures.findIndex((g) => g?.fixture?.id === f.fixture.id) === i
  );
  if (fxs.length === 0) return;
  const { data: rows, error } = await supabase.from("watch_fixtures")
    .select("fixture_id, round, status, home_goals, away_goals, line, line_moment, markers, stat_snapshots, goal_events")
    .in("fixture_id", fxs.map((f) => f.fixture.id));
  // A failed read is not a first observation: skip the tick, as tick.ts does.
  if (error) return console.warn("watch: prior read failed, skipped:", error.message);
  const prior = new Map((rows as WatchRow[] ?? []).map((r) => [r.fixture_id, r]));
  const steps = fxs.map((fx) => ({ fx, prior: prior.get(fx.fixture.id) ?? null, ...stepWatch(prior.get(fx.fixture.id) ?? null, fx) }));
  const { error: upErr } = await supabase.from("watch_fixtures").upsert(steps.map((s) => s.row), { onConflict: "fixture_id" });
  if (upErr) return console.warn("watch: state upsert failed, nothing sent:", upErr.message);
  // Markers by add/remove, never a whole-array write: a claim since our read survives.
  const merged = new Set<number>();
  for (const s of steps) {
    if (s.markersAdd.length === 0 && s.markersRemove.length === 0) { merged.add(s.fx.fixture.id); continue; }
    const { error: mErr } = await supabase.rpc("merge_watch_markers", {
      p_fixture_id: s.fx.fixture.id, p_add: s.markersAdd, p_remove: s.markersRemove,
    });
    if (mErr) console.warn(`watch: marker merge failed for ${s.fx.fixture.id}, no bells this tick:`, mErr.message);
    else merged.add(s.fx.fixture.id);
  }

  // ── Bells ──
  const mode = watchPushMode();
  const withPushes = steps.filter((s) => s.pushes.length > 0 && merged.has(s.fx.fixture.id));
  let devices: BellDevice[] = [];
  if (withPushes.length > 0) {
    try {
      devices = await fetchAllRows<BellDevice>((from, to) =>
        supabase.from("device_tokens")
          .select("apns_token, tier, team_id, team_ids, apns_environment, watch_fixture_ids")
          .overlaps("watch_fixture_ids", withPushes.map((s) => s.fx.fixture.id))
          .eq("is_active", true)
          .order("apns_token")
          .range(from, to)
      );
    } catch (e) {
      console.warn("watch: device_tokens read failed, no bell pushes this tick:", e instanceof Error ? e.message : String(e));
    }
  }
  for (const s of withPushes) {
    const id = s.fx.fixture.id;
    if (!devices.some((d) => (d.watch_fixture_ids ?? []).includes(id))) continue;
    try {
      await sendBells(supabase, s, devices, mode, apiKey, teamIdMap, activeTeamIds);
    } catch (e) {
      console.warn(`watch: bells for fixture ${id} failed:`, e instanceof Error ? e.message : String(e));
    }
  }

  // ── Stat line ──
  const taken = new Set<number>();
  await mapWithConcurrency(pickStatFetches(steps), MAX_STAT_FETCHES, async (s) => {
    try {
      if (await writeWatchTake(supabase, s, apiKey)) taken.add(s.fx.fixture.id);
    } catch (e) {
      console.warn(`watch: take for fixture ${s.fx.fixture.id} failed:`, e instanceof Error ? e.message : String(e));
    }
  });
  // A break or the end with no take written (over the cap, extra time, a
  // failed call): the in-play line is cleared rather than left standing.
  for (const s of steps.filter((x) => x.clearLine && !taken.has(x.fx.fixture.id))) {
    await supabase.from("watch_fixtures").update({ line: null, line_moment: s.status }).eq("fixture_id", s.fx.fixture.id);
  }
  await writePreLines(supabase, steps);

  // ── Over: the bells come off ──
  for (const s of steps.filter((x) => x.terminal)) {
    const { error: relErr } = await supabase.rpc("release_watch_fixture", { p_fixture_id: s.fx.fixture.id });
    if (relErr) console.warn(`watch: release ${s.fx.fixture.id} failed:`, relErr.message);
  }
}

type Step = WatchStep & { fx: ApiFixture; prior: WatchRow | null };

async function sendBells(
  supabase: Supabase,
  s: Step,
  devices: BellDevice[],
  mode: "live" | "dry_run",
  apiKey: string,
  teamIdMap: ReadonlyMap<number, string>,
  activeTeamIds: ReadonlySet<string>,
): Promise<void> {
  const { fx } = s;
  const id = fx.fixture.id, round = fx.league?.round;
  const clubSides = [teamIdMap.get(fx.teams.home.id), teamIdMap.get(fx.teams.away.id)]
    .filter((x): x is string => !!x && activeTeamIds.has(x));
  let goalEvents: GoalEvent[] | null = null;
  for (const p of s.pushes) {
    const { data: claimed, error: claimErr } = await supabase.rpc("claim_watch_marker", { p_fixture_id: id, p_marker: p.marker });
    if (claimErr || claimed === false) continue;
    const recipients = devices.filter((d) => receivesBell(d, id, clubSides, p.event, round));
    if (recipients.length === 0) continue;
    let scorer: string | null = null;
    if (p.event === "goal") {
      goalEvents ??= await fetchGoalEvents(id, apiKey);
      scorer = scorerFor(goalEvents, p.side, fx);
      // Kept so a goal ruled out can name him (stepVar reads goal_events).
      const stored = reconcileGoalEvents(toStoredGoalEvents(goalEvents, fx.teams.home.id, fx.teams.away.id), fx.goals.home ?? 0, fx.goals.away ?? 0);
      await supabase.from("watch_fixtures").update({ goal_events: stored }).eq("fixture_id", id);
    }
    const pens = fx.score?.penalty;
    const copy = renderWatchPush(p.event, {
      home: fx.teams.home.name,
      away: fx.teams.away.name,
      homeGoals: fx.goals.home ?? 0,
      awayGoals: fx.goals.away ?? 0,
      pens: s.status === "PEN" && pens?.home != null && pens?.away != null ? { home: pens.home, away: pens.away } : null,
      scorer,
      scoredBy: p.side === "home" ? fx.teams.home.name : p.side === "away" ? fx.teams.away.name : null,
      who: p.who,
    });
    const payload = buildAPNsPayload("", copy.body, `watch-${p.event}-${id}`, CATEGORY[p.event], false, copy.body, copy.title, null, pushSubtitle(WATCH_LEAGUE, round));
    const env = (d: BellDevice) => d.apns_environment === "production" ? "production" : "development";
    const out = await deliver(mode, recipients, (d) => sendPushNotification(d.apns_token, payload, env(d)));
    await deactivateTokens(supabase, "device_tokens", out.results.filter((x) => isTokenDead(x.res)).map((x) => x.r.apns_token));
    await markBadTokens(supabase, "device_tokens", out.results.filter((x) => isTokenBad(x.res)).map((x) => ({ token: x.r.apns_token, env: env(x.r) })));
    await health(supabase, {
      stage: "apns_send",
      status: mode === "dry_run" ? "skipped" : out.failed === 0 ? "success" : out.sent === 0 ? "failure" : "partial",
      target: `watch_${p.event}:${id}`,
      error_class: mode === "dry_run" ? "dry_run" : out.failed === 0 ? "success" : "apns_send_failed",
      message: (mode === "dry_run"
        ? `dry run: would send to ${recipients.length} | ${copy.title} | ${copy.body}`
        : `watch ${p.event}: ${out.sent} sent, ${out.failed} failed of ${recipients.length}`).slice(0, 400),
    });
  }
}
