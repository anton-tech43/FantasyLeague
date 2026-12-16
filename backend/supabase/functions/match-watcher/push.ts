// match-watcher/push.ts — the alert push to the two playing teams' followers, and its copy helpers.

import { bodyForDevice } from "../_shared/lineup-notable.ts";
import {
  deactivateTokens,
  fetchAllRows,
  getSupabaseClient,
  isTokenBad,
  isTokenDead,
  markBadTokens,
} from "../_shared/supabase-client.ts";
import { mapWithConcurrency, PUSH_CONCURRENCY } from "../_shared/concurrency.ts";
import { parseRound } from "../_shared/league-helpers.ts";
import { type CupResult, type GoalPushCopy, tableLine, type TableRow, withDeepLine } from "../_shared/goal-push.ts";
import { tierReceives, TIER_NOBODY } from "../_shared/push-tiers.ts";
import { buildAPNsPayload, sendPushNotification } from "../_shared/apns-client.ts";
import { type Outcome } from "../_shared/match-calls.ts";
import { FINISHED_STATUSES, LIVE_STATUSES_LA } from "./constants.ts";

/// `mine` against `theirs`, as one of three labels (the half-time "Called it"
/// outcome; full time reads classifyFinish).
export function sideState<T>(mine: number, theirs: number, up: T, level: T, down: T): T {
  return mine > theirs ? up : mine < theirs ? down : level;
}

/// Direct APNs alert to the followers of the two PLAYING teams (kickoff-soon /
/// goal / half-time / full-time), WC countries and PL clubs alike. Unlike
/// consequence content_items, which wait on notification-sender's hourly sweep
/// (5-75 min), these fire immediately from the tick that observed the event,
/// since a goal alert is worthless an hour late. Recipients: device_tokens
/// following either playing team (country_id/country_ids or team_id/team_ids)
/// whose tier reaches `minTier` (TIERS.md §6.3 — Light gets the result, Match-fit
/// adds kickoff and half-time, Deep gets the goals; an early domestic cup round
/// is the result only, a semi-final or final is everyone's). The body is the
/// follower's perspective (copy.bodies keyed
/// by team slug); the title is shared. content_id is a non-UUID sentinel so an
/// app tap just opens the app (AppDelegate only deep-links when content_id
/// parses as a UUID). Returns the number of pushes successfully dispatched.
/// Best-effort and self-contained: a token-query or send error never aborts
/// the tick.
export async function sendPlayingTeamPush(
  supabase: ReturnType<typeof getSupabaseClient>,
  args: {
    homeTeamId: string;
    awayTeamId: string;
    copy: GoalPushCopy;
    category: string;
    fixtureId: number;
    label: string; // "goal" | "ht" | "ft" — content_id discriminator + logs
    /// Lowest device tier that receives this push, from minTierForLiveEvent().
    /// TIER_NOBODY suppresses it entirely (an early cup round's goal alerts).
    minTier: number;
    /// Once-only key in match_status_state.briefs_fired ("PREKICK_PUSH",
    /// "GOAL_PUSH:0-1", "HT_PUSH", "FT_PUSH"), claimed atomically in the
    /// database right before sending (migration 103). Two overlapping ticks
    /// cannot both win it.
    marker: string;
    // Optional country_id → content_item UUID. When present for a follower's
    // country, the push deep-links to that article (FT result); otherwise the
    // content_id is a non-UUID sentinel and the tap just opens the app.
    contentIdByCountry?: Record<string, string>;
    /// "Called it": what just happened, keyed by playing-team slug exactly as
    /// `copy.bodies` is, because the outcome is as perspective-dependent as the
    /// copy — one side's "ahead" is the other's "behind", and conceded, clean
    /// sheet and comeback cannot be derived by flipping a single Outcome.
    /// Absent (kickoff, and a tick where both sides scored) means no pick can
    /// resolve and the bodies go out untouched.
    // ponytail: still computed per side, read by nothing since saved
    // sayings stopped being pushed (2026-10-02). Kept for the next feature
    // that wants the per-side outcome; delete if none has by the next pass.
    outcomeByTeam?: Record<string, Outcome>;
    /// The factual lead this push's bodies already start with ("Pedri 47'."),
    /// the ONE part of the body that survives when a pick lands. Goals only;
    /// half-time and full-time have no scorer to name.
    scorerLead?: string | null;
    /// Full time only: where the result leaves each playing side in the
    /// league ("Up to 4th."), for Deep devices (LOCK-02-12).
    deepLineByTeam?: Record<string, string>;
    /// Kickoff-soon only: the bodies for a device that follows both sides,
    /// so a derby follower never gets one side's lineup line (withLineupNotes).
    derbyBodies?: Record<string, string>;
  },
): Promise<number> {
  try {
    // Suppressed for every tier — do not even ask the database. Log it, or an
    // audit asking "why did nobody get a kickoff push for that cup tie" finds
    // silence and cannot tell a deliberate floor from a broken send.
    if (args.minTier >= TIER_NOBODY) {
      console.log(`sendPlayingTeamPush ${args.label} fixture=${args.fixtureId}: suppressed for every tier (early cup round)`);
      return 0;
    }
    // Match a device that follows either playing team via the legacy scalars
    // (old apps) OR the multi-follow arrays (new apps), country or club. One
    // row per device (UNIQUE apns_token) so a device that follows BOTH playing
    // teams still appears once → one push.
    const { data: claimed, error: claimErr } = await supabase.rpc("claim_fixture_marker", {
      p_fixture_id: args.fixtureId,
      p_marker: args.marker,
    });
    if (claimErr) {
      console.warn(`sendPlayingTeamPush ${args.label} fixture=${args.fixtureId}: marker claim failed, sending anyway:`, claimErr.message);
    } else if (claimed === false) {
      console.log(`sendPlayingTeamPush ${args.label} fixture=${args.fixtureId}: ${args.marker} already sent, skipping`);
      return 0;
    }
    const playing = `${args.homeTeamId},${args.awayTeamId}`;
    // Paged (QA-04): one PostgREST response caps at 1000 rows, and a big
    // club's goal push would silently reach only the first thousand.
    let tokens: Array<Record<string, unknown>> = [];
    let tokensErr: { message: string } | null = null;
    try {
      tokens = await fetchAllRows((from, to) =>
        supabase
          .from("device_tokens")
          .select("apns_token, tier, country_id, country_ids, team_id, team_ids, apns_environment, match_calls")
          .or(
            `country_id.in.(${playing}),country_ids.ov.{${playing}},` +
              `team_id.in.(${playing}),team_ids.ov.{${playing}}`,
          )
          .eq("is_active", true)
          .order("apns_token")
          .range(from, to)
      );
    } catch (e) {
      tokensErr = { message: e instanceof Error ? e.message : String(e) };
    }
    if (tokensErr) {
      // The fired marker is already persisted, so this push is lost, not
      // retried. Say so where an audit looks: a silent zero here is
      // indistinguishable from "nobody follows either club".
      console.error(`sendPlayingTeamPush ${args.label} fixture=${args.fixtureId}: device_tokens query failed:`, tokensErr.message);
      await supabase.from("pipeline_health").insert({
        team_id: args.homeTeamId,
        stage: "apns_send",
        status: "failure",
        target: `live_${args.label}:${args.fixtureId}`,
        error_class: "device_tokens_query_failed",
        message: `live ${args.label}: recipients unknown, push not sent: ${tokensErr.message}`.slice(0, 400),
      }).then(({ error }) => error && console.warn("pipeline_health insert failed:", error.message));
      return 0;
    }

    // Per-country tallies so we can write one apns_send pipeline_health row per
    // playing team — the live goal/HT/FT/kickoff pushes were previously invisible
    // to audits (only the briefs_fired markers proved a push was attempted, never
    // whether APNs accepted it). This is how the 429 was caught for the sweep
    // pushes; now the live pushes get the same visibility.
    // Resolve each device to the followed country + its perspective copy
    // FIRST (pure, fast), skipping devices that matched only on a stale scalar
    // or have no body for this match. Then fan the sends out with bounded
    // concurrency — a marquee country's goal could reach tens of thousands of
    // followers, and the old sequential loop blew the 400s wall-clock ceiling
    // mid-match (SCALING_50K.md §1). This runs on the every-minute tick, so it
    // MUST stay sub-minute.
    type Recipient = {
      token: string;
      country: string;
      payload: ReturnType<typeof buildAPNsPayload>;
      env: "development" | "production";
    };
    const recipients: Recipient[] = [];
    let tierSkipped = 0;
    for (const t of tokens ?? []) {
      if (!tierReceives(t.tier as number | null, args.minTier)) { tierSkipped++; continue; }
      // Which of THIS device's followed teams is in the match decides the
      // perspective copy. Prefer home when a device follows both sides (they
      // play each other) so the single push is deterministic.
      const followed = [
        ...((t.country_ids as string[] | null) ?? (t.country_id ? [t.country_id as string] : [])),
        ...((t.team_ids as string[] | null) ?? (t.team_id ? [t.team_id as string] : [])),
      ];
      const pick = bodyForDevice(followed, args.homeTeamId, args.awayTeamId, args.copy.bodies, args.derbyBodies);
      if (!pick) continue; // matched on stale scalar only — not actually following
      const { side: country, body } = pick;
      if (!body) continue; // follower of a team not in this match — shouldn't happen
      // Her saved sayings are not pushed (Anton, 2026-10-02). A goal push lands
      // a minute or two after the goal, too late to say anything in the
      // moment; the slip is hers to read in the app. The break and the final
      // whistle carry a line to say for everyone instead (withSaying, in the
      // HT/FT copy), which needs nothing saved.
      const finalBody = t.tier === 3 ? withDeepLine(body, args.deepLineByTeam?.[country]) : body;
      const contentId = args.contentIdByCountry?.[country] ?? `live-${args.label}-${args.fixtureId}`;
      const payload = buildAPNsPayload(
        "", // teamShortName fallback unused — we pass pushTitle below
        finalBody, // headline fallback
        contentId, // UUID (deep-links to the article) or non-UUID sentinel (just opens)
        args.category,
        false,
        finalBody, // push_text (lock-screen body)
        args.copy.titles?.[country] ?? args.copy.title, // push_title: her club first
        country, // the followed side: the app opens on this club's feed
        args.copy.subtitle, // the competition (pushSubtitle, stamped in queueAlerts)
      );
      const env = t.apns_environment === "production" ? "production" : "development";
      recipients.push({ token: t.apns_token as string, country, payload, env });
    }

    const results = await mapWithConcurrency(recipients, PUSH_CONCURRENCY, async (r) => {
      const res = await sendPushNotification(r.token, r.payload, r.env);
      return { country: r.country, token: r.token, env: r.env, res };
    });

    // Tally per country (for the per-country pipeline_health rows) and collect
    // every dead token for ONE batched deactivation instead of an UPDATE each.
    if (tierSkipped > 0) {
      console.log(`sendPlayingTeamPush ${args.label} fixture=${args.fixtureId}: ${tierSkipped} device(s) below tier ${args.minTier}`);
    }
    const stats = new Map<string, { sent: number; failed: number; reason?: string; status?: number }>();
    let sent = 0;
    const deadTokens: string[] = [];
    for (const { country, token, res } of results) {
      if (isTokenDead(res)) deadTokens.push(token);
      const s = stats.get(country) ?? { sent: 0, failed: 0 };
      if (res.success) {
        s.sent++;
        sent++;
      } else {
        s.failed++;
        s.reason = res.reason;
        s.status = res.status;
      }
      stats.set(country, s);
    }
    await deactivateTokens(supabase, "device_tokens", deadTokens);
    await markBadTokens(supabase, "device_tokens", results.filter((r) => isTokenBad(r.res)));

    // Best-effort observability: never let a logging error break the send.
    try {
      for (const [country, s] of stats) {
        const total = s.sent + s.failed;
        const status = s.failed === 0 ? "success" : s.sent === 0 ? "failure" : "partial";
        await supabase.from("pipeline_health").insert({
          team_id: country,
          stage: "apns_send",
          status,
          target: `live_${args.label}:${country}:${args.fixtureId}`,
          http_status: s.status ?? null,
          response_excerpt: s.failed > 0 ? (s.reason ?? "unknown").slice(0, 200) : null,
          error_class: status === "success" ? "success" : "apns_send_failed",
          message: `live ${args.label}: ${s.sent} sent, ${s.failed} failed of ${total}`,
        });
      }
    } catch (logErr) {
      console.error("sendPlayingTeamPush logging failed (non-fatal):", logErr);
    }

    return sent;
  } catch (e) {
    console.error(`sendPlayingTeamPush failed for fixture ${args.fixtureId} [${args.label}] (non-fatal):`, e);
    return 0;
  }
}

/// How a settled tie ended for one side, for the full-time push. Null when
/// the game settled nothing (league, first leg).
export function cupResult(through: boolean | null, leagueId: number, round: string | undefined): CupResult | null {
  if (through === null) return null;
  if (!through) return "out";
  return parseRound(round, leagueId).stage === 1 ? "won" : "through";
}

// ─── Where a league result leaves the two sides (Deep full-time push) ──────
// LOCK-02-12: the consequence cards no longer push; a Deep follower reads the
// table move in the full-time push instead. Silence over a wrong position: no
// line while any other league game is still being played, and only from a
// standings snapshot taken when no league game was in play (three hours clear
// of every kickoff before it), with every league result since then applied.
export async function deepTableLines(
  supabase: ReturnType<typeof getSupabaseClient>,
  a: { fixtureId: number; leagueId: number; kickoff: string; homeTeamId: string; awayTeamId: string; homeApiId: number; awayApiId: number; homeGoals: number; awayGoals: number },
  apiIdBySlug: Map<string, number>,
): Promise<Record<string, string> | undefined> {
  const since = new Date(Date.now() - 2 * 86400_000).toISOString();
  const { data: games } = await supabase.from("match_status_state")
    .select("fixture_id, status, kickoff_time, home_team_id, away_team_id, home_goals, away_goals")
    .eq("league_id", a.leagueId).gte("kickoff_time", new Date(Date.now() - 51 * 3600_000).toISOString());
  const others = (games ?? []).filter((g) => g.fixture_id !== a.fixtureId);
  const now = Date.now();
  const inPlay = (g: Record<string, unknown>) => LIVE_STATUSES_LA.has(g.status as string) ||
    (g.status === "NS" && Date.parse(g.kickoff_time as string) <= now);
  if (others.some(inPlay)) return undefined;

  const { data: logs } = await supabase.from("raw_fetch_logs").select("data, fetched_at")
    .eq("source", "api_football_standings").eq("team_id", a.homeTeamId)
    .gte("fetched_at", since).order("fetched_at", { ascending: false }).limit(30);
  const kickoffs = [...others.map((g) => Date.parse(g.kickoff_time as string)), Date.parse(a.kickoff)];
  const snap = (logs ?? []).find((l) => {
    const at = Date.parse(l.fetched_at as string);
    return !kickoffs.some((k) => k <= at && at - k < 3 * 3600_000);
  });
  // deno-lint-ignore no-explicit-any
  const table = (snap?.data as any)?.response?.[0]?.league?.standings?.[0] as Array<Record<string, any>> | undefined;
  if (!snap || !Array.isArray(table) || table.length === 0) return undefined;
  const at = Date.parse(snap.fetched_at as string);
  const rows: TableRow[] = table.map((r) => ({
    apiId: r.team?.id, rank: r.rank, points: r.points, gd: r.goalsDiff, gf: r.all?.goals?.for ?? 0,
  }));
  const results = others.filter((g) => FINISHED_STATUSES.has(g.status as string) && Date.parse(g.kickoff_time as string) > at)
    .map((g) => ({
      home: apiIdBySlug.get(g.home_team_id as string) ?? -1, away: apiIdBySlug.get(g.away_team_id as string) ?? -1,
      hg: (g.home_goals as number) ?? 0, ag: (g.away_goals as number) ?? 0,
    }));
  results.push({ home: a.homeApiId, away: a.awayApiId, hg: a.homeGoals, ag: a.awayGoals });
  const out: Record<string, string> = {};
  for (const [slug, id] of [[a.homeTeamId, a.homeApiId], [a.awayTeamId, a.awayApiId]] as const) {
    const line = tableLine(rows, results, id);
    if (line) out[slug] = line;
  }
  return out;
}
