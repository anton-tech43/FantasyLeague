// match-watcher/constants.ts — status sets, feed base URL, timeouts, Live Activity constants.

import { type APNsEnvironment } from "../_shared/apns-client.ts";
import { laChannelMode, laChannelPrefixes } from "../_shared/la-channels.ts";

export const FINISHED_STATUSES = new Set(["FT", "AET", "PEN"]);
// Live = match is in play (or in HT pause). Both halves + extra time
// brackets. We DON'T include "TBD"/"PST" (postponed) or "INT" (interrupted)
// — those aren't moments worth commenting on.
export const LIVE_STATUSES = new Set(["1H", "HT", "2H", "ET", "P", "BT"]);
export const API_FOOTBALL_BASE = "https://v3.football.api-sports.io";
/// Every outbound call has a bound (bug hunt 2026-11-03, E-C3). Deno's fetch
/// has none, and a tick that hangs past the next minute acts on stale state.
/// The feed answers in well under a second; a routine fire is accepted in a
/// few. A routine fire that times out is logged as thrown and retried with
/// backoff; gd-matchday's post script upserts, so a late-accepted duplicate
/// writes nothing twice.
export const FEED_TIMEOUT_MS = 10_000;
export const ROUTINE_TIMEOUT_MS = 15_000;

/// A match that will not be played on: its Live Activity must end too.
export const ENDED_STATUSES = new Set([...FINISHED_STATUSES, "ABD", "CANC", "PST", "AWD", "WO"]);
export const LIVE_STATUSES_LA = new Set(["1H", "HT", "2H", "ET", "BT", "P", "INT", "SUSP", "LIVE"]);
/// Stopped, not over: the activity is updated to say so and kept.
export const PAUSED_LA = new Set(["INT", "SUSP"]);
/// Every Live Activity push goes stale 20 minutes on (LOCK-03-15): a match the
/// feed has frozen reads as "no update since", not as a live score. During
/// play an update lands every minute; the break gets 30 minutes.
export const LA_STALE_SECONDS = 1200;
/// briefs_fired marker for the one push-to-start per fixture.
export const LA_START_MARKER = "LA_START";

/// Broadcast-channel Live Activities (iOS 18+), off unless the LA_CHANNELS
/// secret says otherwise (_shared/la-channels.ts, docs/LIVE_ACTIVITY_PLAN.md).
/// A fixture that already holds a channel is broadcast to whatever the flag
/// says now, so turning the flag off mid-match does not freeze those cards.
export const LA_CHANNEL_MODE = laChannelMode(Deno.env.get("LA_CHANNELS"));
export const LA_CHANNEL_PREFIXES = laChannelPrefixes(Deno.env.get("LA_CHANNEL_TOKENS"));
export const LA_ENVS: APNsEnvironment[] = ["production", "development"];
