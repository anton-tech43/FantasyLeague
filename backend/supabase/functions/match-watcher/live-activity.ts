// match-watcher/live-activity.ts — retiring broadcast channels and the la-end-sweep.

import {
  deactivateTokens,
  fetchAllRows,
  getSupabaseClient,
  isTokenBad,
  isTokenDead,
  markBadTokens,
} from "../_shared/supabase-client.ts";
import { mapWithConcurrency, PUSH_CONCURRENCY } from "../_shared/concurrency.ts";
import { type APNsEnvironment, deleteChannel, sendBroadcast, sendLiveActivityPush } from "../_shared/apns-client.ts";
import { channelList, channelRetireDue, parseLaChannels } from "../_shared/la-channels.ts";
import { type LaAudience } from "../_shared/la-notes.ts";
import { wcStatusLabel } from "../_shared/wc-countries.ts";
import { FINISHED_STATUSES, ENDED_STATUSES, LIVE_STATUSES_LA } from "./constants.ts";
import { logLaChannelOp, logLaSend } from "./observability.ts";

/// The end of a channel: delete it and clear the column. A failed delete
/// keeps the column, so la-end-sweep tries again (and gives up at six hours).
async function retireChannel(
  supabase: ReturnType<typeof getSupabaseClient>,
  fixtureId: number,
  env: APNsEnvironment,
  audience: LaAudience,
  channelId: string,
  giveUp = false,
): Promise<boolean> {
  const del = await deleteChannel(env, channelId);
  await logLaChannelOp(supabase, fixtureId, "delete", env, del, audience);
  if (!del.success && !giveUp) return false;
  const { error } = await supabase.rpc("la_channel_put", {
    p_fixture_id: fixtureId, p_env: env, p_audience: audience, p_channel_id: null, p_expect: channelId,
  });
  if (error) console.warn(`clearing la_channels.${env}.${audience} for ${fixtureId} failed:`, error.message);
  return del.success;
}

/// End every Live Activity whose match is over and was not ended by the
/// full-time tick.
///
/// The FT tick sends one end push to the update tokens it knows about, and then
/// the fixture drops out of polling for good — so a token registered late, a
/// failed send, a scheduler outage through full time (21–25 Oct), or a match
/// that was abandoned instead of finished (only FT/AET/PEN counted) left the
/// activity on her lock screen until iOS gave up hours later. On 2026-10-27
/// there were 22 still active for one abandoned match. Runs every 10 minutes
/// from pg_cron (`la-end-sweep`, migration 135), gated by la_sweep_due().
export async function sweepLiveActivities(
  supabase: ReturnType<typeof getSupabaseClient>,
): Promise<Response> {
  const cutoff = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
  // Past this, give up on a token whatever happened: iOS has ended the
  // activity itself by then, and a token that keeps failing must not keep
  // the 10-minute sweep firing.
  const giveUp = new Date(Date.now() - 6 * 3600 * 1000).toISOString();
  const rows = await fetchAllRows((from, to) =>
    supabase.from("live_activity_tokens")
      .select("token, apns_environment, fixture_id, created_at")
      .eq("kind", "update").eq("is_active", true)
      .order("token").range(from, to)
  ) as Array<{ token: string; apns_environment: string; fixture_id: number | null; created_at: string }>;
  const fixtureIds = [...new Set(rows.map((r) => r.fixture_id).filter((f): f is number => f != null))];
  const { data: states } = fixtureIds.length
    ? await supabase.from("match_status_state")
      .select("fixture_id, status, kickoff_time, home_goals, away_goals, la_note")
      .in("fixture_id", fixtureIds)
    : { data: [] as Array<Record<string, unknown>> };
  const byFixture = new Map((states ?? []).map((st) => [st.fixture_id as number, st]));

  const due = rows.filter((r) => {
    const st = r.fixture_id != null ? byFixture.get(r.fixture_id) : undefined;
    if (!st) return r.created_at < cutoff;
    // Three hours past kickoff is over only if it is not still being played
    // (a late kickoff, extra time, penalties). Same rule as la_sweep_due (138).
    return ENDED_STATUSES.has(st.status as string) ||
      ((st.kickoff_time as string) < cutoff && !LIVE_STATUSES_LA.has(st.status as string)) ||
      (st.kickoff_time as string) < giveUp;
  });

  const sent = await mapWithConcurrency(due, PUSH_CONCURRENCY, (r) => {
    const st = r.fixture_id != null ? byFixture.get(r.fixture_id) : undefined;
    return sendLiveActivityPush(r.token, {
      event: "end",
      contentState: {
        homeScore: (st?.home_goals as number | null) ?? 0,
        awayScore: (st?.away_goals as number | null) ?? 0,
        statusLabel: st ? wcStatusLabel(st.status as string) : "FT",
        elapsed: null,
        clockStart: null,
        // The shootout result, as the full-time end would have said it.
        ...(st?.la_note ? { note: st.la_note as string } : {}),
      },
      // Over already: gone from the lock screen in a minute, not four hours.
      dismissalSeconds: 60,
      environment: r.apns_environment === "production" ? "production" : "development",
    }).then((res) => ({ token: r.token, env: r.apns_environment, res }));
  });
  // Ended or dead, these tokens have nothing left to receive. A transient
  // failure stays active for the next sweep, until the six-hour give-up.
  const old = new Set(due.filter((r) => {
    const st = r.fixture_id != null ? byFixture.get(r.fixture_id) : undefined;
    return ((st?.kickoff_time as string | undefined) ?? r.created_at) < giveUp;
  }).map((r) => r.token));
  await deactivateTokens(supabase, "live_activity_tokens",
    sent.filter((x) => x.res.success || isTokenDead(x.res) || old.has(x.token)).map((x) => x.token));
  await markBadTokens(supabase, "live_activity_tokens", sent.filter((x) => isTokenBad(x.res)));
  const fixtureOf = new Map(due.map((r) => [r.token, r.fixture_id]));
  const byFix = new Map<number | null, Array<typeof sent[number]["res"]>>();
  for (const x of sent) {
    const f = fixtureOf.get(x.token) ?? null;
    byFix.set(f, [...(byFix.get(f) ?? []), x.res]);
  }
  for (const [fixture, results] of byFix) await logLaSend(supabase, fixture, "end", 10, results, "sweep");
  const ok = sent.filter((s) => s.res.success).length;
  console.log(`la-end-sweep: ${due.length} due, ${ok} ended, ${due.length - ok} failed (kept for the next sweep unless dead or 6 h old)`);
  const reasons: Record<string, number> = {};
  for (const x of sent) if (!x.res.success) {
    const k = `${x.res.status ?? "?"} ${x.res.reason ?? ""}`.trim();
    reasons[k] = (reasons[k] ?? 0) + 1;
  }
  // Channels on a fixture that is over (157): kept after the full-time end so
  // a phone offline at the whistle can still be reached (P-C7). Once
  // channelRetireDue says so, send the end again and delete. ponytail: after
  // extra time the whistle is ~2h35 past kickoff, so this second end can cut
  // the final score's 30 minutes by a few; rare, accepted.
  const channelsSwept: Array<Record<string, unknown>> = [];
  const { data: chanRows } = await supabase.from("match_status_state")
    .select("fixture_id, status, kickoff_time, home_goals, away_goals, la_note, la_channels")
    .not("la_channels", "is", null);
  for (const st of chanRows ?? []) {
    const status = st.status as string;
    const kickoff = st.kickoff_time as string;
    const over = channelRetireDue({
      ended: ENDED_STATUSES.has(status),
      finished: FINISHED_STATUSES.has(status),
      live: LIVE_STATUSES_LA.has(status),
      kickoffMs: Date.parse(kickoff),
      nowMs: Date.now(),
    });
    if (!over) continue;
    // The end carries no take note, so every audience gets the same one.
    for (const { env, audience, channelId } of channelList(parseLaChannels(st.la_channels))) {
      const res = await sendBroadcast(channelId, {
        event: "end",
        contentState: {
          homeScore: (st.home_goals as number | null) ?? 0,
          awayScore: (st.away_goals as number | null) ?? 0,
          statusLabel: wcStatusLabel(status),
          elapsed: null,
          clockStart: null,
          ...(st.la_note ? { note: st.la_note as string } : {}),
        },
        dismissalSeconds: 60,
        environment: env,
      });
      await logLaSend(supabase, st.fixture_id as number, "end", 10, [res], `sweep:channel:${audience}`);
      const deleted = await retireChannel(supabase, st.fixture_id as number, env, audience, channelId, kickoff < giveUp);
      channelsSwept.push({ fixture_id: st.fixture_id, env, audience, end: res.success, deleted });
    }
  }

  return new Response(JSON.stringify({ swept: due.length, ended: ok, failures: reasons, channels: channelsSwept }), {
    headers: { "Content-Type": "application/json" },
  });
}
