// match-watcher/tick.ts — one watcher tick: poll, decide, upsert state, then send.
// ponytail: ~1,240 lines, held there by scripts/file-size-baseline.txt. Next
// phase out: the Live Activity drive (~290 lines, laStarted/laSig/laEnded/
// laNote/laNoteSig and pendingLaStarts become FixtureCtx fields), then the
// live-brief fire; both follow alerts.ts and matchday-fire.ts.

import {
  deactivateTokens,
  fetchAllRows,
  getSupabaseClient,
  isTokenBad,
  isTokenDead,
  markBadTokens,
} from "../_shared/supabase-client.ts";
import { mapWithConcurrency, PUSH_CONCURRENCY } from "../_shared/concurrency.ts";
import {
  seasonForLeague,
  FALLBACK_ACTIVE_LEAGUES,
  COVERED_CUP_LEAGUES,
  competitionName,
  isSingleLegTie,
  straightToPenalties,
} from "../_shared/league-helpers.ts";
import { WC_LEAGUE_ID } from "../_shared/detect-consequences.ts";
import { buildPollPairs } from "../_shared/poll-plan.ts";
import { shootoutNote, type StoredGoalEvent } from "../_shared/goal-push.ts";
import { decideMatchdayRetry, MATCHDAY_STALENESS_MS } from "../_shared/matchday-retry.ts";
import { callFunction, mergeRefreshTargets, pageRefreshMarker, planPageRefresh } from "../_shared/page-refresh.ts";
import {
  type APNsEnvironment,
  type APNsSendResult,
  createChannel,
  deleteChannel,
  sendBroadcast,
  sendLiveActivityPush,
} from "../_shared/apns-client.ts";
import { channelList, type LaChannels, parseLaChannels, wantsChannel } from "../_shared/la-channels.ts";
import {
  audienceFor,
  carryNotes,
  LA_AUDIENCES,
  type LaAudience,
  noteSig,
  parseTakeNotes,
  planUpdate,
  type TakeNotes,
} from "../_shared/la-notes.ts";
import { WC_COUNTRY_META, wcStatusLabel } from "../_shared/wc-countries.ts";
import { takeMomentFor } from "../_shared/match-take.ts";
import {
  FINISHED_STATUSES,
  LIVE_STATUSES,
  API_FOOTBALL_BASE,
  FEED_TIMEOUT_MS,
  ROUTINE_TIMEOUT_MS,
  PAUSED_LA,
  LA_STALE_SECONDS,
  LA_START_MARKER,
  LA_CHANNEL_MODE,
  LA_CHANNEL_PREFIXES,
  LA_ENVS,
} from "./constants.ts";
import { type ApiFixture, resolveHt } from "./feed.ts";
import { sweepLiveActivities } from "./live-activity.ts";
import { LIVE_TAKES_MODE, liveTake } from "./live-take.ts";
import { logFire, logLaChannelOp, logLaSend, logWatchRow } from "./observability.ts";
import { sendPlayingTeamPush } from "./push.ts";
import { type FixtureCtx, type TickCtx } from "./context.ts";
import { queueAlerts } from "./alerts.ts";
import { fireMatchday } from "./matchday-fire.ts";

export async function handleRequest(req: Request): Promise<Response> {
  const tickStartedMs = Date.now();
  const supabase = getSupabaseClient();
  if (new URL(req.url).searchParams.get("sweep") === "la") return await sweepLiveActivities(supabase);

  // Optional ?date=YYYY-MM-DD override for replay diagnostics. When set,
  // the watcher queries the API for that specific date instead of "today
  // in Europe/London". Used to replay a past matchday and see whether the
  // upsert path actually works. NOT meant for normal cron operation — the
  // cron sends no params so today's London date is computed below.
  const url = new URL(req.url);
  const dateOverride = url.searchParams.get("date");

  // One tick per UTC minute (migration 103). pg_cron stalled for seven minutes
  // on 2026-09-09 and then ran eight queued ticks inside three seconds; every
  // one read the state before any had written a marker, and one phone got
  // eight kickoff pushes. The first caller of a minute inserts the minute and
  // runs, the rest return here. A replay (?date=) is exempt.
  if (!dateOverride) {
    const { data: won, error: leaseErr } = await supabase.rpc("claim_match_watcher_tick");
    if (leaseErr) {
      console.warn("claim_match_watcher_tick failed, running unlocked:", leaseErr.message);
    } else if (won === false) {
      return new Response(
        JSON.stringify({ skipped: "another tick already ran this minute" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
  }

  const apiFootballKey = Deno.env.get("API_FOOTBALL_KEY");
  const routineUrl = Deno.env.get("MATCHDAY_ROUTINE_URL");
  const routineToken = Deno.env.get("MATCHDAY_ROUTINE_TOKEN");
  // V1.1 C5: live-brief routine for HT / 75' triggers. Optional — if either
  // env var is missing we still run the FT-transition flow but skip live
  // brief firing. This keeps the watcher resilient during phased rollout.
  const liveBriefUrl = Deno.env.get("LIVE_BRIEF_ROUTINE_URL");
  const liveBriefToken = Deno.env.get("LIVE_BRIEF_ROUTINE_TOKEN");
  const liveBriefConfigured = !!liveBriefUrl && !!liveBriefToken;
  // Note: a starting-XI pre-kickoff trigger lived here briefly on May 18
  // night. The user opted for a simpler design (morning push references
  // lineups as a teaser, no fetch). Trigger removed; routine disabled
  // via RemoteTrigger. Migrations 046/047 left in place — unused enums
  // but harmless. If we revisit, the pattern was: env-driven URL/token,
  // trigger label STARTING_XI, fire window kickoff−65min, branch the
  // fire loop on `trigger === "STARTING_XI"` to pick the right URL.

  // Only the feed key is required. The matchday routine pair is optional like
  // the live-brief pair: it serves exactly one thing, the full-time gd-matchday
  // fire, and unsetting it used to 500 the whole tick, which silently stopped
  // every live push and Live Activity (bug hunt 2026-11-03, E-C1). Without it
  // the fire is skipped and logged per side (matchday_fire, not_configured).
  const matchdayConfigured = !!routineUrl && !!routineToken;
  if (!apiFootballKey) {
    return new Response(
      JSON.stringify({ error: "Missing API_FOOTBALL_KEY" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  // `today` is the UTC date — API-Football's `fixtures?date=` filters by UTC.
  // This used to be computed in Europe/London, which broke the WC's US-night
  // games: London is UTC+1 in June, so from 23:00 UTC the watcher asked for
  // TOMORROW's fixtures while 22:00-23:30 UTC kickoffs were still running —
  // their 2H/FT became invisible mid-match (30 WC fixtures affected). UTC
  // matches the API's indexing; the hangover poll below covers games that
  // legitimately straddle UTC midnight.
  const today = dateOverride ?? new Date().toISOString().slice(0, 10);

  // V2.0: single combined query for both league iteration AND the
  // api_football_id → team_id map. Previously this was two separate
  // SELECTs; combining them is cheaper (one round-trip per tick instead
  // of two) and atomic (no risk of a team being inserted between queries).
  // Audit 2026-09 (A3/A17): only active entities drive league polling. With the 48
  // WC countries flipped to is_active=false (mig 079) this stops the every-minute
  // league-1 poll; relegated PL clubs never appear in league-39 fixtures anyway.
  // Map EVERY known club, active or not. A Champions League tie is
  // "Napoli v Arsenal": the opponent is not one of our 20, but the fixture is
  // still Arsenal's night and the followed side needs its kickoff, goal, HT and
  // FT pushes. Cup opponents live in `teams` with is_active=false, so they
  // resolve here without entering the follow list, driving league polling, or
  // receiving content of their own (see activeTeamIds below).
  const { data: teams, error: teamsErr } = await supabase
    .from("teams")
    .select("id, api_football_id, league_id, short_name, is_active, entity_type")
    .not("league_id", "is", null);
  if (teamsErr) {
    // A17: this early exit used to be invisible (no pipeline_health row, and the
    // pg_cron "succeeded" only means the HTTP call was queued). Leave a trace.
    await logWatchRow(supabase, "failure", {
      date: today,
      error: `teams query failed: ${teamsErr.message}`,
    }, "teams_query_failed");
    return new Response(
      JSON.stringify({ error: `teams query failed: ${teamsErr.message}` }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
  // What to poll, and on which date. `poll_leagues()` (migration 094) answers
  // "what is kicking off or still being played", not "which competitions is
  // somebody in" — every polled league costs 1 440 API calls a day (one a
  // minute) against a 7 500 cap, and with five cups covered the old answer no
  // longer fits. It also decides the DATE, which subsumes the hangover query
  // that used to live below: a 23:00 kickoff still in play after UTC midnight
  // comes back under yesterday's date.
  const { data: comps, error: compsErr } = await supabase.rpc("poll_leagues");
  // Clubs and countries only: the champions_league tournament row carries
  // league_id 2, and a fallback that polled it would spend 1 440 calls a day on
  // every European club's fixtures.
  const homeLeagues = teams && teams.length > 0
    ? [...new Set(
      teams.filter((t) => t.is_active && t.entity_type !== "tournament" && t.league_id != null)
        .map((t) => t.league_id as number),
    )]
    : FALLBACK_ACTIVE_LEAGUES;
  if (compsErr) {
    console.error("poll_leagues() failed, falling back to always-on home leagues:", compsErr.message);
    await supabase.from("pipeline_health").insert({
      team_id: null,
      // "watch", not "match_watcher": pipeline_health_stage_check has no
      // match_watcher, so this failure row was itself rejected and never landed.
      stage: "watch",
      status: "failure",
      target: "poll_leagues",
      error_class: "rpc_failed",
      message: `poll_leagues() failed, polling home leagues all day: ${compsErr.message}`.slice(0, 400),
    }).then(({ error }) => error && console.warn("pipeline_health insert failed:", error.message));
  }

  // Clubs we actually write for. A cup opponent is in `teams` only so the
  // fixture resolves; it must never get an article, a team-page card or a push.
  const activeTeamIds = new Set(
    (teams ?? []).filter((t) => t.is_active).map((t) => t.id as string),
  );
  // Tournaments excluded: they keep their LEAGUE id in `api_football_id`, so
  // champions_league (2) collides with France (2) and europa_league (3) with
  // Croatia (3). A fixture's team id is never a competition id, and the last
  // writer wins in a Map (audit 2026-09-23).
  const apiIdBySlug = new Map<string, number>(
    (teams ?? []).filter((t) => t.entity_type !== "tournament").map((t) => [t.id as string, t.api_football_id as number]),
  );
  const teamIdMap = new Map<number, string>(
    (teams ?? []).filter((t) => t.entity_type !== "tournament")
      .map((t) => [t.api_football_id as number, t.id as string]),
  );
  // Display meta for the live pushes + Live Activity (name + flag). Countries
  // come from WC_COUNTRY_META (emoji flag); clubs from teams.short_name with no
  // flag (the widget can't load crests, and interpolate() drops an empty
  // {flag}). Until Sept 2026 these surfaces were WC-only — a PL follower got no
  // kickoff / goal / HT / FT push and no Live Activity (audit 2026-09, P0).
  // Our clubs, for the lineup dry run: the ones someone can follow.
  const ourClubApiIds = new Set<number>(
    (teams ?? []).filter((t) => t.is_active && t.entity_type === "club")
      .map((t) => t.api_football_id as number),
  );
  const shortNameById = new Map<string, string>(
    (teams ?? []).map((t) => [t.id as string, (t.short_name as string | null) ?? (t.id as string)]),
  );
  // "LEAGUE CUP" / "CHAMPIONS LEAGUE SEMI-FINAL" for the Live Activity strap.
  // A World Championship group is still labelled by detect-consequences' own
  // group logic, so leave league 1 alone.
  // Competition only, no round: live-match-current builds the same strap from
  // match_status_state, which has no round column, and the two must agree or
  // a push-to-start activity and the app's own fallback for one match read
  // differently. The round is on the Coming-up card.
  const competitionLabelForActivity = (leagueId: number | undefined): string => {
    if (leagueId === WC_LEAGUE_ID) return "";
    return competitionName(leagueId);
  };

  const liveMeta = (teamId: string): { name: string; flag: string } | null => {
    const wc = WC_COUNTRY_META[teamId];
    if (wc) return wc;
    const name = shortNameById.get(teamId);
    return name ? { name, flag: "" } : null;
  };

  // Poll plan. Under ?date= the operator wants that date looked at whatever the
  // schedule says, so fan out across every league we cover. Otherwise take the
  // (league, date) pairs poll_leagues() returned; an RPC failure degrades to
  // the old always-on behaviour for home leagues rather than going quiet.
  const pollPairs: Array<{ leagueId: number; date: string }> = buildPollPairs({
    rpcRows: comps as Array<{ league_id: number; poll_date: string }> | null,
    rpcFailed: Boolean(compsErr),
    dateOverride,
    today,
    homeLeagues,
  });
  if (compsErr) {
    console.warn("poll_leagues() failed, falling back to home leagues:", compsErr.message);
  }
  const activeLeagues = [...new Set(pollPairs.map((p) => p.leagueId))];

  // Fetch fixtures for each (league, date) pair, combine into one array. Per-
  // pair errors are logged but don't abort the whole run — a WC API
  // hiccup shouldn't stop PL match-watcher work.
  const fixtures: ApiFixture[] = [];
  const leagueErrors: Array<{ league_id: number; message: string }> = [];
  for (const { leagueId, date: pollDate } of pollPairs) {
    // The season of the DATE being polled, not of today: a ?date= replay of a
    // January fixture in the following August is the previous season.
    const season = seasonForLeague(leagueId, new Date(`${pollDate}T12:00:00Z`));
    try {
      const resp = await fetch(
        `${API_FOOTBALL_BASE}/fixtures?league=${leagueId}&season=${season}&date=${pollDate}`,
        { headers: { "x-apisports-key": apiFootballKey }, signal: AbortSignal.timeout(FEED_TIMEOUT_MS) },
      );
      const json = await resp.json();
      if (
        !Array.isArray(json.response) ||
        (json.errors && Object.keys(json.errors).length > 0)
      ) {
        const errMsg = `API-Football league=${leagueId} season=${season}: errors=${JSON.stringify(json.errors ?? {})}, response_type=${typeof json.response}`;
        console.warn("match-watcher:", errMsg);
        leagueErrors.push({ league_id: leagueId, message: errMsg });
        continue;
      }
      fixtures.push(...(json.response as ApiFixture[]));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`match-watcher league=${leagueId} fetch failed:`, msg);
      leagueErrors.push({ league_id: leagueId, message: msg });
    }
  }

  const ctx: TickCtx = {
    supabase, apiFootballKey, routineUrl, routineToken, matchdayConfigured,
    activeTeamIds, teamIdMap, apiIdBySlug, ourClubApiIds, liveMeta, firesDispatched: 0,
  };
  let firstSeen = 0;
  let stateUpdates = 0;
  let liveBriefFires = 0;
  let goalPushSends = 0;
  const upsertErrors: Array<{ fixture_id: number; message: string }> = [];
  const priorErrors: Array<{ fixture_id: number; message: string }> = [];
  const fixtureErrors: Array<{ fixture_id: number | null; message: string }> = [];
  let skippedFixtures = 0; // unknown team / no league id — expected, not an anomaly
  // Full-time page refreshes to run once this tick is done deciding. Collected
  // rather than fired inline: five of our clubs can whistle inside the same
  // minute, and an every-minute watcher must not sit through five sequential
  // data-fetcher calls. One call, one league table. See _shared/page-refresh.ts.
  const pageRefreshQueue: Array<{ fixtureId: number; teamIds: string[] }> = [];

  for (const fx of fixtures) {
    // One malformed fixture (a missing `fixture.status`, a null `teams`) used
    // to throw out of this loop and abort the tick for every other match,
    // live pushes included (QA-11). Isolate it, record it, carry on.
    try {
      const fixtureId = fx.fixture.id;
      // A single-leg cup tie cannot end level. API-Football has reported
      // "Match Finished" at 1-1 after 90 minutes with the shootout missing
      // (Fleetwood v Arsenal, League Cup, 2026-10-27): the FT push, the club
      // card and the After card all said "drew 1-1" for a tie Arsenal lost
      // on penalties, and polling stopped at that FT. So a level FT in a
      // single-leg tie is held as a break: no full-time push or card, and the
      // fixture keeps being polled until the feed says PEN or AET. If it never
      // does, the poll window closes and nothing claims a result — silence
      // over a wrong one (DATA_SOURCES.md).
      const rawStatus = fx.fixture.status.short;
      const levelSingleLegFt = rawStatus === "FT" && fx.goals.home != null &&
        fx.goals.home === fx.goals.away && isSingleLegTie(fx.league?.id, fx.league?.round);
      const status = levelSingleLegFt ? "BT" : rawStatus;
      const homeApiId = fx.teams.home.id;
      const awayApiId = fx.teams.away.id;
      const homeTeamId = teamIdMap.get(homeApiId);
      const awayTeamId = teamIdMap.get(awayApiId);
      const homeGoals = fx.goals.home;
      const awayGoals = fx.goals.away;
      const kickoffTime = fx.fixture.date;
      const fixtureLeagueId = fx.league?.id;

      // A covered cup fixture where one side is ours and the other is a club we
      // have never seen: register the opponent as an inactive row so the tie
      // resolves from the next tick. Seeding a list by hand would be wrong within
      // a season — the Champions League draw changes every round. Sixty seconds
      // of delay on a match we poll for two hours is a fair price for a list that
      // maintains itself.
      if (
        fixtureLeagueId && COVERED_CUP_LEAGUES.includes(fixtureLeagueId) &&
        ((homeTeamId && !awayTeamId) || (!homeTeamId && awayTeamId))
      ) {
        const unknown = homeTeamId ? fx.teams.away : fx.teams.home;
        const slug = unknown.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/_+$/, "");
        const { error: regErr } = await supabase.from("teams").upsert({
          id: slug,
          display_name: unknown.name,
          // The Live Activity and the FT push show this. "Atletico Madri" was
          // the 14-char slice; the whole name fits the strap up to about 20.
          short_name: unknown.name.length <= 20 ? unknown.name : unknown.name.split(" ")[0],
          api_football_id: unknown.id,
          entity_type: "club",
          league_id: fixtureLeagueId,
          is_active: false,
        }, { onConflict: "id", ignoreDuplicates: true });
        if (regErr) {
          console.warn(`could not register cup opponent ${unknown.name}:`, regErr.message);
        } else {
          console.log(`registered cup opponent ${slug} (${unknown.name}) for league ${fixtureLeagueId}`);
        }
        skippedFixtures++;
        continue;
      }

      // Defensive: skip fixtures where either team isn't one of our 20.
      // Should never happen for league=39 but cheap to check.
      if (!homeTeamId || !awayTeamId) { skippedFixtures++; continue; }

      // A covered cup round is thirty-odd matches; only the ones our clubs are
      // playing belong on this path. Bayern v Real Madrid matters to the app, but
      // as tournament content written from the fixture feed — not as a live state
      // row and a push nobody subscribes to.
      if (!activeTeamIds.has(homeTeamId) && !activeTeamIds.has(awayTeamId)) {
        skippedFixtures++;
        continue;
      }
      // V2.0: skip fixtures with no league context — match_status_state.league_id
      // is NOT NULL with no FK, so writing `?? 0` would create ghost rows that
      // pollute diagnostics. A fixture with no league.id is unactionable anyway.
      if (!fixtureLeagueId) {
        console.warn(`match-watcher: skipping fixture ${fixtureId} — no league.id`);
        skippedFixtures++;
        continue;
      }

      const { data: prior, error: priorErr } = await supabase
        .from("match_status_state")
        .select("status, home_goals, away_goals, fired_finished_at, briefs_fired, matchday_fire_capped, la_started, la_sig, la_ended, la_note, la_takes, la_note_sig, la_channels, goal_events, ht_home, ht_away, stat_snapshots")
        .eq("fixture_id", fixtureId)
        .maybeSingle();
      if (priorErr) {
        // A17 (audit 2026-09): a failed lookup used to fall through as prior=null,
        // i.e. "first observation" — which by design NEVER fires (no FT push, no
        // gd-matchday) and would also overwrite briefs_fired with []. Under DB
        // latency that silently swallowed whole matches. Skip this fixture for
        // this tick instead; the next tick re-observes it with correct prior state.
        console.warn(`prior lookup failed for ${fixtureId}; skipping this tick:`, priorErr.message);
        priorErrors.push({ fixture_id: fixtureId, message: priorErr.message });
        continue;
      }

      // Only fire when we OBSERVE a transition firsthand.
      // First observation never fires (avoids mass-fire on initial deploy).
      // matchday_fire_capped (mig 042) now means "abandoned as stale" — set only
      // once the match is too old for a matchday push; see retry policy below.
      const justFinished =
        FINISHED_STATUSES.has(status) &&
        prior !== null &&
        !prior.fired_finished_at &&
        !prior.matchday_fire_capped;

      // Retry policy for matchday_fire. Migration 042's original cap gave up
      // PERMANENTLY after 5 failures / 2h and needed a manual re-fire — the wrong
      // trade-off for a team that won't touch RUNBOOK.md by hand. We now use
      // spaced backoff + a staleness deadline (see _shared/matchday-retry.ts):
      // the every-minute flood is still gone, but when the routine API recovers
      // (daily quota reset, outage clears) the next spaced attempt lands the
      // content on its own. matchday_fire_capped is now set ONLY when the match
      // is too old to matter, as a terminal marker for the SLA heartbeat.
      //
      // pipeline_health is the source of truth for attempt history. Query both
      // perspective targets (matchday_fire:<team>:<fixture>) over the staleness
      // window; backoff escalates off whichever perspective has failed most.
      let matchdayWentStale = false;
      let matchdayBackoffHold = false;
      if (justFinished) {
        const lookbackIso = new Date(Date.now() - MATCHDAY_STALENESS_MS).toISOString();
        const { data: priorFailures } = await supabase
          .from("pipeline_health")
          .select("target, created_at")
          .eq("stage", "matchday_fire")
          .eq("status", "failure")
          .like("target", `matchday_fire:%:${fixtureId}`)
          .gte("created_at", lookbackIso);
        const failuresByTarget = new Map<string, number[]>();
        for (const r of priorFailures ?? []) {
          const tsList = failuresByTarget.get(r.target) ?? [];
          tsList.push(new Date(r.created_at).getTime());
          failuresByTarget.set(r.target, tsList);
        }
        const decision = decideMatchdayRetry({
          nowMs: Date.now(),
          kickoffMs: new Date(kickoffTime).getTime(),
          failureTimesByTarget: [...failuresByTarget.values()],
        });
        matchdayWentStale = decision.action === "stale";
        matchdayBackoffHold = decision.action === "hold";
        if (matchdayWentStale) {
          console.log(
            `matchday_fire abandoned for fixture ${fixtureId}: match older than ` +
            `staleness deadline, a "just finished" push no longer makes sense`,
          );
          // Terminal marker + one visible pipeline_health row so a postmortem
          // shows WHY we stopped (vs a silent give-up). Best-effort.
          try {
            await supabase.from("pipeline_health").insert({
              stage: "matchday_fire",
              status: "failure",
              target: `matchday_fire:abandoned:${fixtureId}`,
              error_class: "abandoned_stale",
              message: "Backoff exhausted past staleness deadline; capped, no re-fire",
            });
          } catch (_e) { /* observability is best-effort */ }
        } else if (matchdayBackoffHold) {
          console.log(
            `matchday_fire holding for fixture ${fixtureId}: inside backoff ` +
            `window, will retry automatically`,
          );
        }
      }

      const shouldFireMatchday = justFinished && !matchdayWentStale && !matchdayBackoffHold;

      // ─── V1.1 C5: live-brief trigger detection ────────────────────────
      // For LIVE fixtures, decide which (if any) trigger label to fire
      // this minute. The briefs_fired JSONB array on match_status_state is
      // the idempotency guard — once a label is in the array, we won't
      // re-fire it. First observation also skips (we don't know how long
      // we've been past the trigger window).
      const elapsed = fx.fixture.status.elapsed;
      let briefsFired: string[] = Array.isArray(prior?.briefs_fired)
        ? prior!.briefs_fired as string[]
        : [];
      const priorMarkers = briefsFired;
      // A goal ruled out (VAR) takes the score back down. Its GOAL_PUSH marker
      // would then block the push for the next real goal at the same score,
      // so forget goal markers above the score as it now stands. The upsert
      // below writes the trimmed list (bug hunt 2026-10-27).
      if (prior !== null && homeGoals != null && awayGoals != null &&
          (homeGoals < (prior.home_goals ?? 0) || awayGoals < (prior.away_goals ?? 0))) {
        briefsFired = briefsFired.filter((m) => {
          const g = /^GOAL_(?:PUSH|WAIT):(\d+)-(\d+)/.exec(m);
          return !g || (Number(g[1]) <= homeGoals && Number(g[2]) <= awayGoals);
        });
      }
      const isLive = LIVE_STATUSES.has(status);

      // Extra time and shootout trace (2026-10-29). API-Football stamps no
      // wall-clock time on a shootout kick, so the only way to learn whether
      // `score.penalty` moves live during "P", or only once it is over, is to
      // write down what each poll saw. One row a minute while a tie is past
      // 90, read with:
      //   select created_at, message from pipeline_health
      //    where target = 'et_trace:<fixture>' order by created_at;
      // ponytail: delete once DATA_SOURCES.md has the answer for a few
      // shootouts.
      if (
        prior !== null &&
        (["ET", "BT", "P", "AET", "PEN"].includes(rawStatus) || levelSingleLegFt ||
          ["ET", "BT", "P"].includes(prior.status as string))
      ) {
        await supabase.from("pipeline_health").insert({
          stage: "watch",
          status: "success",
          target: `et_trace:${fixtureId}`,
          message: JSON.stringify({
            raw: rawStatus, elapsed, goals: fx.goals, penalty: fx.score?.penalty ?? null,
            extratime: fx.score?.extratime ?? null, held: levelSingleLegFt,
          }),
        }).then(({ error }) => error && console.warn("et_trace insert failed:", error.message));
      }
      const newTriggers: string[] = [];
      const pendingLaStarts: Array<() => Promise<unknown>> = [];
      // Markers for direct-push idempotency (HT_PUSH / FT_PUSH). Kept SEPARATE
      // from newTriggers: newTriggers drives the paid gd-live-brief routine fire
      // loop below, so polluting it would fire a spurious (billed) routine. These
      // markers only ever land in briefs_fired for the once-per-window guard.
      // Markers that describe STATE (a goal waiting for its scorer), written with
      // the upsert. Push markers are no longer written here: each push claims its
      // own in the database at send time (claim_fixture_marker, migration 103).
      const stateMarkers: string[] = [];
      // Full time is an event, not a schedule. The two clubs that just played get
      // their standings and fixtures re-fetched from the whistle instead of at the
      // next two-hourly cron slot — which on a Saturday teatime was an hour and
      // forty minutes of the app pushing a score over a table that disagreed with
      // it. PAGE_REFRESH lands in briefs_fired alongside the push markers so a
      // re-observed full time does not buy the table twice.
      const pageRefreshTargets = planPageRefresh({
        status,
        priorStatus: (prior?.status as string | undefined) ?? null,
        briefsFired,
        homeTeamId,
        awayTeamId,
        activeTeamIds,
        leagueId: fixtureLeagueId,
      });
      // The marker is written AFTER the refresh call at the end of the tick
      // (success is final, a failure counts an attempt), not here.
      // country_id → the just-written FT result article id, so the FT push can
      // deep-link straight to it (the post_match block below populates this a few
      // steps before the push fires, same tick).
      const wcResultItemIds: Record<string, string> = {};
      // PUSH-2: live alert pushes (goal/HT/FT/kickoff) are COLLECTED here and fired
      // only AFTER the end-of-tick state upsert succeeds — so a failed upsert can
      // never leave us having pushed without persisting the marker/score (which
      // would re-fire duplicate alerts next tick). At-most-once by construction:
      // a send failure after a good upsert is a missed push, never a duplicate.
      const pendingAlertPushes: Array<{
        args: Parameters<typeof sendPlayingTeamPush>[1];
        isGoal: boolean;
      }> = [];
      // Tournament-feed rows (team_id='world_championship', migration 076).
      // Collected like pendingAlertPushes and inserted only AFTER the state
      // upsert succeeds — same at-most-once discipline. Double-guarded: the
      // UNIQUE(team_id, match_id) constraint makes any re-detected insert a
      // 23505 no-op.
      const pendingTournamentItems: Array<Record<string, unknown>> = [];

      if (isLive && prior !== null && liveBriefConfigured) {
        // HT trigger: status == "HT" (the literal break) OR status == "2H"
        // AND we haven't fired HT yet (catches the case where we missed
        // the HT window because the cron didn't tick during the break).
        if (
          !briefsFired.includes("HT") &&
          (status === "HT" || status === "2H")
        ) {
          newTriggers.push("HT");
        }
        // 75' trigger DROPPED 2026-05-17 — fired 2 per match × 2 perspectives = 4
        // routine runs each, doubling live_brief budget for marginal UX value.
        // HT is the high-leverage in-match moment (gives her something to send
        // him at half-time). 75' was redundant for most users and ate quota
        // that match-day matchday_fire runs needed. Quota cap is 25/day; a busy
        // PL Saturday with 6 matches needs every run for matchday output.
        // See IMPLEMENTATION_PROGRESS Lesson 63 (routine quota economics).
      }

      // (STARTING_XI trigger removed — see env-vars comment above.)

      // Track per-perspective fire success. We only mark fired_finished_at
      // when BOTH home and away routine POSTs succeed — otherwise the failed
      // perspective never retries on the next tick, and half the audience for
      // this fixture silently gets no matchday content. The routine post-script
      // should idempotently upsert content_items on (team_id, match_id) so the
      // re-fire on the successful side is a no-op rather than a duplicate row.
      const fc: FixtureCtx = {
        fx, fixtureId, rawStatus, status, homeApiId, awayApiId, homeTeamId, awayTeamId, homeGoals, awayGoals,
        kickoffTime, fixtureLeagueId, prior, shouldFireMatchday, elapsed, isLive, briefsFired,
        homeFireOk: false, awayFireOk: false, goalEventsStored: null, ftStats: undefined,
        stateMarkers, wcResultItemIds, pendingAlertPushes, pendingTournamentItems,
      };
      await fireMatchday(ctx, fc);

      // V1.1 C5: fire gd-live-brief for any new in-match trigger windows.
      // One fire per (team, trigger) pair — both home and away teams get
      // briefs, each tailored to their own perspective. Only HT today
      // (75' was dropped 2026-05-17, see briefsFired comment above).
      for (const trigger of newTriggers) {
        if (!liveBriefUrl || !liveBriefToken) continue;
        for (const [teamId, _opponentTeamId, _isHome] of [
          [homeTeamId, awayTeamId, true],
          [awayTeamId, homeTeamId, false],
        ] as const) {
          // No billed live brief for an unfollowed cup opponent (QA-12).
          if (!activeTeamIds.has(teamId)) continue;
          const homeName = fx.teams.home.name;
          const awayName = fx.teams.away.name;
          const briefMinute = elapsed ?? (trigger === "HT" ? 46 : 75);
          // Compose the payload the routine expects. Semicolon-separated
          // key=value pairs match the existing gd-matchday convention.
          // home_goals and away_goals always refer to the literal home/away
          // teams (NOT user/opponent). The routine derives user-vs-opponent
          // by matching `user_team_id` against `home_team_id`/`away_team_id`.
          const text = [
            `home_team_id=${homeTeamId}`,
            `away_team_id=${awayTeamId}`,
            `home_team_name=${homeName}`,
            `away_team_name=${awayName}`,
            `user_team_id=${teamId}`,
            `home_goals=${homeGoals ?? 0}`,
            `away_goals=${awayGoals ?? 0}`,
            `minute=${briefMinute}`,
            `trigger=${trigger}`,
            `fixture_id=${fixtureId}`,
          ].join("; ");

          let liveHttpStatus: number | null = null;
          let liveBodyExcerpt: string | null = null;
          let liveSuccess = false;
          let liveThrew = false;
          try {
            const fireResp = await fetch(liveBriefUrl, {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${liveBriefToken}`,
                "anthropic-beta": "experimental-cc-routine-2026-04-01",
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ text }),
              signal: AbortSignal.timeout(ROUTINE_TIMEOUT_MS),
            });
            liveHttpStatus = fireResp.status;
            if (fireResp.ok) {
              liveBriefFires++;
              liveSuccess = true;
              console.log(`live-brief fired for ${teamId}/${fixtureId} [${trigger}]`);
            } else {
              const body = await fireResp.text().catch(() => "");
              liveBodyExcerpt = body.slice(0, 200);
              console.error(
                `live-brief fire failed for ${teamId}/${fixtureId} [${trigger}]: ${fireResp.status} ${liveBodyExcerpt}`,
              );
            }
          } catch (e) {
            liveThrew = true;
            liveBodyExcerpt = e instanceof Error ? e.message.slice(0, 200) : null;
            console.error(`live-brief fire threw for ${teamId}/${fixtureId} [${trigger}]:`, e);
          }
          await logFire(supabase, {
            stage: "live_brief_fire",
            teamId,
            fixtureId,
            trigger,
            httpStatus: liveHttpStatus,
            success: liveSuccess,
            threw: liveThrew,
            bodyExcerpt: liveBodyExcerpt,
          });
        }
      }

      // ─── Live Activity (Lock Screen / Dynamic Island) drive ──────────────
      // Every polled league (WC countries + PL clubs since Sept 2026; clubs show
      // short_name with no flag). Start once at kickoff (push-to-start), update
      // on score/period change, end at FT. Idempotency via la_started / la_sig /
      // la_ended on the row. Pushes carry the full attributes + content-state,
      // so the widget needs no network.
      let laStarted = (prior?.la_started as boolean | undefined) ?? false;
      let laSig = (prior?.la_sig as string | null | undefined) ?? null;
      let laEnded = (prior?.la_ended as boolean | undefined) ?? false;
      // The shootout line, kept so la-end-sweep can end with it too (LOCK-03-16).
      let laNote = (prior?.la_note as string | null | undefined) ?? null;
      // Live takes phase 1 (158, docs/LIVE_TAKES_PLAN.md): the note per side,
      // carried in every update until a score change, the change to HT or
      // the end clears it. Set by liveTake after the pushes, sent next tick.
      const laTakes: TakeNotes = carryNotes(
        prior?.la_takes,
        prior ? { status: prior.status as string, home: prior.home_goals as number | null, away: prior.away_goals as number | null } : null,
        { status, home: homeGoals, away: awayGoals, elapsed },
      );
      let laNoteSig = (prior?.la_note_sig as string | null | undefined) ?? null;

      if (!laEnded) {
        const homeMeta = liveMeta(homeTeamId);
        const awayMeta = liveMeta(awayTeamId);
        if (homeMeta && awayMeta) {
          // Live minute, only during an active half (1H/2H/ET) — null at
          // HT/BT/penalties/FT so the badge shows the period label instead.
          //
          // The widget runs the clock itself from clockStart (the moment the
          // clock read 0:00). Until 2026-10-26 the minute was folded into
          // `sig`, so every new minute sent one priority-10 Live Activity push
          // — about 90 a match, which is what gets an app throttled by iOS,
          // and a throttled activity freezes the minute AND delays the goal.
          // The target is a quarter-hour bucket in `sig`: a push on every score
          // or status change, plus one every 15 minutes to pull the clock back
          // into line (stoppage time, API lag). See the ponytail note below for
          // why it is still per-minute.
          const liveMinute = isLive && status !== "HT" && status !== "BT" && status !== "P"
            ? (elapsed ?? null)
            : null;
          // A held level FT is not a break the feed told us about, so it must
          // not claim "Extra time": the League Cup goes straight to penalties,
          // and for anything else we do not know yet.
          const statusLabel = levelSingleLegFt
            ? (straightToPenalties(fixtureLeagueId, fx.league?.round) ? "Penalties" : "After 90")
            : wcStatusLabel(status);
          // The shootout score, kick by kick if the feed has it, and the winner
          // at the end: a level score under "FT" was all the Lock Screen said.
          const note = shootoutNote(status, fx.score?.penalty, homeMeta.name, awayMeta.name);
          if (note) laNote = note;
          const contentState = {
            homeScore: homeGoals ?? 0,
            awayScore: awayGoals ?? 0,
            statusLabel,
            elapsed: liveMinute,
            clockStart: liveMinute != null ? Math.round(Date.now() / 1000 - liveMinute * 60) : null,
            ...(note ? { note } : {}),
          };
          // ponytail: still per-minute (minuteBucket = the minute) because the
          // App Store builds (2.2, 2.3) read `elapsed` and have no running
          // clock. A minute-only change goes at priority 5, which iOS does not
          // count against the update budget; only a goal or a status change
          // goes at 10 (well under 15 a match). Switch the bucket to
          // Math.floor(liveMinute / 15) once 2.4 has been out long enough that
          // old builds no longer matter.
          const minuteBucket = liveMinute ?? "";
          // The note is in the core, so each shootout kick is a full update.
          const sigCore = `${contentState.homeScore}-${contentState.awayScore}-${contentState.statusLabel}` +
            (note ? `-${note}` : "");
          const sig = `${sigCore}-${minuteBucket}`;
          const matchFinished = FINISHED_STATUSES.has(status);

          // Active Live Activity tokens matching `filter`, every page (QA-04).
          // A read error degrades to "nobody" as the unpaged read did, but now
          // says so in the log instead of returning null silently.
          const laTokens = async (
            // deno-lint-ignore no-explicit-any
            filter: (q: any) => any,
          ): Promise<Array<{ token: string; apns_environment: string; darwin_major: number | null; app_build: number | null; team_ids: string[] | null }>> => {
            try {
              return await fetchAllRows((from, to) =>
                filter(
                  supabase.from("live_activity_tokens").select("token, apns_environment, darwin_major, app_build, team_ids").eq("is_active", true),
                ).order("token").range(from, to)
              );
            } catch (e) {
              console.error(`live_activity_tokens read failed for fixture ${fixtureId}:`, e);
              return [];
            }
          };

          const sendAll = async (
            rows: Array<{ token: string; apns_environment: string }> | null,
            opts: Parameters<typeof sendLiveActivityPush>[1],
            source?: string,
          ) => {
            const list = rows ?? [];
            if (list.length === 0) return [];
            // Bounded-concurrency fan-out: a big live match can have thousands of
            // active Live Activities, and this fires every tick — it must stay
            // sub-minute (SCALING_50K.md §1).
            const sent = await mapWithConcurrency(list, PUSH_CONCURRENCY, (r) =>
              sendLiveActivityPush(r.token, {
                ...opts,
                environment: r.apns_environment === "production" ? "production" : "development",
              }).then((res) => ({ token: r.token, env: r.apns_environment, res })),
            );
            // Clean up tokens APNs reported dead (410/400) in one UPDATE so a
            // stale Live Activity token stops being pushed on every tick.
            await deactivateTokens(
              supabase,
              "live_activity_tokens",
              sent.filter((s) => isTokenDead(s.res)).map((s) => s.token),
            );
            await markBadTokens(supabase, "live_activity_tokens", sent.filter((s) => isTokenBad(s.res)));
            await logLaSend(supabase, fixtureId, opts.event, opts.priority ?? 10, sent.map((s) => s.res), source);
            return sent;
          };

          // The fixture's broadcast channels (158): per APNs environment, one
          // each for home followers, away followers and neutral (both or
          // neither), so a take note reaches only the side it is about. Every
          // update and end the token path sends goes to each as one
          // broadcast, with that audience's content-state, same priority;
          // logged as la:<fixture>:<event>:p<prio>:channel:<audience>.
          const laChannels: LaChannels = parseLaChannels(prior?.la_channels);
          const broadcastAll = async (
            optsFor: (audience: LaAudience) => Parameters<typeof sendLiveActivityPush>[1] | null,
          ) => {
            const out: Array<{ env: APNsEnvironment; audience: LaAudience; channelId: string; res: APNsSendResult }> = [];
            for (const { env, audience, channelId } of channelList(laChannels)) {
              const opts = optsFor(audience);
              if (!opts) continue;
              const res = await sendBroadcast(channelId, { ...opts, environment: env });
              await logLaSend(supabase, fixtureId, opts.event, opts.priority ?? 10, [res], `channel:${audience}`);
              out.push({ env, audience, channelId, res });
            }
            return out;
          };

          if (matchFinished && laStarted) {
            // END — the final score stays on the lock screen for 30 minutes,
            // then goes. It was 2 hours, which from her side reads as an
            // activity that never goes away (Anton, 2026-10-27).
            const updTokens = await laTokens((q) => q.eq("kind", "update").eq("fixture_id", fixtureId));
            const ended = await sendAll(updTokens, { event: "end", contentState, dismissalSeconds: 1800 });
            // Only the tokens the end reached are done (dead ones were already
            // deactivated). A failed end stays active so the la-end-sweep,
            // which reads is_active tokens, ends it later — deactivating it
            // here left the score on her lock screen (bug hunt 2026-10-27).
            await deactivateTokens(supabase, "live_activity_tokens", ended.filter((e) => e.res.success).map((e) => e.token));
            // The channels stay open after the end: they store nothing, so a
            // phone offline now would never get it. la-end-sweep sends the end
            // once more three hours past kickoff and then deletes them
            // (channelRetireDue, P-C7). A failed end waits for that too.
            // No take note on the end (only the shootout's), so every
            // audience gets the same one.
            await broadcastAll(() => ({ event: "end", contentState, dismissalSeconds: 1800 }));
            laEnded = true;
            laSig = sig;
          } else if (isLive && !laStarted && prior !== null) {
            // START — push-to-start the followers' activities (first observed
            // live tick; prior!==null mirrors the matchday first-observation guard).
            // WC knockout matches start EVERY device's activity, not just the two
            // countries' followers — from the round of 32 on, every game matters
            // to everyone. Round convention mirrors detect-consequences: an
            // empty/missing round stays follower-scoped (safe default). League
            // matches ("Regular Season - 3") are always follower-scoped.
            const round = (fx.league?.round ?? "").toLowerCase();
            const isKnockout = fixtureLeagueId === WC_LEAGUE_ID && round.length > 0 && !round.includes("group");
            const playing = `${homeTeamId},${awayTeamId}`;
            const ptsTokens = await laTokens((q) => {
              const pts = q.eq("kind", "push_to_start");
              return isKnockout
                ? pts
                : pts.or(`country_id.in.(${playing}),country_ids.ov.{${playing}},team_ids.ov.{${playing}}`);
            });
            // Sent after the state upsert (pendingLaStarts), like the alert
            // pushes: a failed save would otherwise start a second activity
            // on every phone next tick (bug hunt 2026-10-27).
            // LA_CHANNELS: the rows it selects start on the fixture's broadcast
            // channel (created here, one per environment) instead of producing
            // an update token. If the channel cannot be created they get
            // today's token start, so nobody loses the card.
            const channelRows = ptsTokens.filter((r) => wantsChannel(LA_CHANNEL_MODE, LA_CHANNEL_PREFIXES, r));
            const onChannel = new Set(channelRows);
            const tokenRows = channelRows.length ? ptsTokens.filter((r) => !onChannel.has(r)) : ptsTokens;
            const startOpts: Parameters<typeof sendLiveActivityPush>[1] = {
              event: "start",
              attributes: {
                fixtureId,
                homeName: homeMeta.name,
                awayName: awayMeta.name,
                homeFlag: homeMeta.flag,
                awayFlag: awayMeta.flag,
                // The widget renders this above the score. A Lock Screen saying
                // "LEAGUE CUP" answers the question a live score alone raises.
                groupLabel: competitionLabelForActivity(fixtureLeagueId),
              },
              contentState,
              alert: { title: `${homeMeta.name} v ${awayMeta.name}`, body: "It's kicked off." },
              staleSeconds: LA_STALE_SECONDS,
            };
            // Each channel phone joins its audience's channel (trap 1): the
            // side it follows, or neutral if it follows both or neither.
            // Channels are created only for an audience that has a phone.
            pendingLaStarts.push(async () => {
              // Claimed in the database, not read from `prior`: a tick that
              // stalled past the next one read la_started=false too, and both
              // would push-to-start a second card on every phone (bug hunt
              // 2026-11-03, E-C3). A failed claim sends, like the alert pushes.
              const { data: claimed, error: claimErr } = await supabase.rpc("claim_fixture_marker", {
                p_fixture_id: fixtureId, p_marker: LA_START_MARKER,
              });
              if (claimErr) {
                console.warn(`la start fixture=${fixtureId}: marker claim failed, starting anyway:`, claimErr.message);
              } else if (claimed === false) {
                console.log(`la start fixture=${fixtureId}: already started by another tick, skipping`);
                return;
              }
              const fallback: typeof ptsTokens = [];
              for (const env of LA_ENVS) {
                for (const audience of LA_AUDIENCES) {
                  const rows = channelRows.filter((r) =>
                    (r.apns_environment === "production" ? "production" : "development") === env &&
                    audienceFor(r.team_ids, homeTeamId, awayTeamId) === audience
                  );
                  if (rows.length === 0) continue;
                  let channelId = laChannels[env]?.[audience];
                  if (!channelId) {
                    const made = await createChannel(env);
                    await logLaChannelOp(supabase, fixtureId, "create", env, made, audience);
                    if (made.success && made.channelId) {
                      const { error } = await supabase.rpc("la_channel_put", {
                        p_fixture_id: fixtureId, p_env: env, p_audience: audience, p_channel_id: made.channelId,
                      });
                      if (error) {
                        // Unsaved, nothing would ever broadcast to it: start
                        // these phones on tokens instead and drop the channel.
                        console.error(`saving la_channels.${env}.${audience} for ${fixtureId} failed:`, error.message);
                        await logLaChannelOp(supabase, fixtureId, "delete", env, await deleteChannel(env, made.channelId), audience);
                      } else {
                        channelId = made.channelId;
                        (laChannels[env] ??= {})[audience] = channelId;
                      }
                    }
                  }
                  if (channelId) await sendAll(rows, { ...startOpts, inputPushChannel: channelId }, `channel:${audience}`);
                  else fallback.push(...rows);
                }
              }
              await sendAll([...tokenRows, ...fallback], startOpts);
            });
            laStarted = true;
            laSig = sig;
          } else if ((isLive || PAUSED_LA.has(status)) && laStarted) {
            // UPDATE — goal or period change (priority 10), or only the minute
            // moved (priority 5, for the builds without a running clock). A
            // stopped match (INT/SUSP) is a status change and says so
            // (LOCK-03-15). Each shootout kick goes at 5, which iOS does not
            // count against the budget; the result is the end push, at 10
            // (LOCK-03-16). A take note (_shared/la-notes.ts) rides along on
            // any of these, each side's to its own followers; a tick where
            // only a note changed goes at 5 to that side alone. No update
            // carries an alert.
            const plan = planUpdate({
              contentState,
              notes: laTakes,
              status,
              sig,
              sigCore,
              laSig,
              laNoteSig,
              // Half time is a planned 15–20 minutes without an update.
              staleSeconds: status === "HT" || status === "BT" ? 1800 : LA_STALE_SECONDS,
            });
            if (plan) {
              const updTokens = await laTokens((q) => q.eq("kind", "update").eq("fixture_id", fixtureId));
              const audienceOf = new Map(updTokens.map((r) => [r.token, audienceFor(r.team_ids, homeTeamId, awayTeamId)]));
              for (const send of plan.sends) {
                const rows = updTokens.filter((r) => send.audiences.includes(audienceOf.get(r.token)!));
                await sendAll(rows, send.opts, send.take ? `take:${send.audiences.join("+")}` : undefined);
              }
              await broadcastAll((aud) => plan.sends.find((x) => x.audiences.includes(aud))?.opts ?? null);
              laSig = sig;
              laNoteSig = noteSig(laTakes);
            }
          }
        }
      }

      // ─── Kickoff / goal / half-time / full-time pushes (playing teams) ────
      await queueAlerts(ctx, fc);

      // Compute the updated briefs_fired array (append newTriggers + push
      // markers, dedupe). We write this into the upsert below so a second tick
      // within the same trigger window won't re-fire — even if the prior row
      // never existed (first-observation skip case is handled by the
      // `prior !== null` guard on trigger detection above).
      const updatedBriefsFired = [
        ...new Set([...briefsFired, ...newTriggers, ...stateMarkers]),
      ];

      // Upsert state. fired_finished_at is set ONLY when justFinished AND both
      // home and away routine fires succeeded — if one failed, the next tick
      // will retry both perspectives. The routine post-script must upsert
      // content_items on (team_id, match_id) so the successful side's re-fire
      // is a no-op rather than a duplicate.
      const bothFiresOk = shouldFireMatchday && fc.homeFireOk && fc.awayFireOk;
      const { error: upsertErr } = await supabase
        .from("match_status_state")
        .upsert(
          {
            fixture_id: fixtureId,
            league_id: fixtureLeagueId,
            home_team_id: homeTeamId,
            away_team_id: awayTeamId,
            status,
            home_goals: homeGoals,
            away_goals: awayGoals,
            elapsed: elapsed ?? null,
            kickoff_time: kickoffTime,
            last_checked: new Date().toISOString(),
            // A new row starts with its markers. An existing row's are merged
            // after the upsert (merge_fixture_markers, mig 140), never
            // overwritten: an overlapping tick's claim would be wiped.
            ...(prior ? {} : { briefs_fired: updatedBriefsFired }),
            // Only write goal_events on a tick that fetched them (a detected
            // goal). The conditional spread below leaves the column untouched on
            // quiet ticks so a populated list is never clobbered with null.
            ...(fc.goalEventsStored ? { goal_events: fc.goalEventsStored } : {}),
            // The feed's own half-time score (118). Written only once both
            // numbers are present, so a pre-kickoff row keeps NULL rather than
            // being handed a 0-0 that reads like a real result at the break.
            ...(typeof fx.score?.halftime?.home === "number" && typeof fx.score?.halftime?.away === "number"
              ? { ht_home: fx.score.halftime.home, ht_away: fx.score.halftime.away }
              : {}),
            la_started: laStarted,
            la_sig: laSig,
            la_ended: laEnded,
            la_note: laNote,
            // Written only when a clear emptied them (carryNotes either keeps
            // the stored notes or clears them): liveTake sets them after this
            // upsert, and an overlapping tick that read the row before that
            // must not write the old (empty) notes back.
            ...(noteSig(laTakes) !== noteSig(parseTakeNotes(prior?.la_takes)) ? { la_takes: null } : {}),
            la_note_sig: laNoteSig,
            ...(matchdayWentStale
              ? { matchday_fire_capped: true }
              : {}),
            ...(bothFiresOk
              ? { fired_finished_at: new Date().toISOString() }
              : {}),
          },
          { onConflict: "fixture_id" },
        );
      let stateErr = upsertErr;
      if (!upsertErr && prior) {
        const retired = priorMarkers.filter((m) => !briefsFired.includes(m));
        const { error: mergeErr } = await supabase.rpc("merge_fixture_markers", {
          p_fixture_id: fixtureId, p_add: updatedBriefsFired, p_remove: retired,
        });
        stateErr = mergeErr;
      }
      if (stateErr) {
        // State did NOT advance. Skip every collected alert push — they will be
        // re-decided identically next tick once the row is observed again. This is
        // what makes the pushes at-most-once: we never send on a tick whose state
        // we couldn't persist (which would re-fire next tick = duplicate alerts).
        console.warn(
          `state upsert failed for ${fixtureId}; skipping ${pendingAlertPushes.length} alert push(es):`,
          stateErr.message,
        );
        upsertErrors.push({ fixture_id: fixtureId, message: stateErr.message });
      } else {
        stateUpdates++;
        if (!prior) firstSeen++;
        // State (markers + score) is durably persisted — now safe to fire.
        for (const start of pendingLaStarts) await start();
        for (const item of pendingTournamentItems) {
          const { error: tErr } = await supabase.from("content_items").insert(item);
          if (tErr && tErr.code !== "23505") {
            // 23505 = already on the tournament feed (idempotent no-op).
            console.error(`tournament item insert failed for ${fixtureId} (non-fatal):`, tErr.message);
          }
        }
        if (pageRefreshTargets.length > 0) {
          pageRefreshQueue.push({ fixtureId, teamIds: pageRefreshTargets });
        }
        for (const p of pendingAlertPushes) {
          const n = await sendPlayingTeamPush(supabase, p.args);
          if (p.isGoal) goalPushSends += n;
        }
        // Live takes, after the pushes so nothing waits on the stats call.
        const takeMoment = LIVE_TAKES_MODE === "off" || !apiFootballKey
          ? null
          : takeMomentFor(status, elapsed, (prior?.status as string | undefined) ?? null, briefsFired);
        const homeName = liveMeta(homeTeamId)?.name;
        const awayName = liveMeta(awayTeamId)?.name;
        if (takeMoment && homeName && awayName && homeGoals != null && awayGoals != null) {
          try {
            await liveTake(supabase, {
              fixtureId,
              moment: takeMoment,
              elapsed: elapsed ?? null,
              home: { slug: homeTeamId, apiId: homeApiId, name: homeName, goals: homeGoals, followed: activeTeamIds.has(homeTeamId) },
              away: { slug: awayTeamId, apiId: awayApiId, name: awayName, goals: awayGoals, followed: activeTeamIds.has(awayTeamId) },
              // Missing stays missing: no 0-0 fallback for the half-time score.
              ht: resolveHt(fx.score?.halftime, prior) ??
                (takeMoment === "ht" ? { home: homeGoals, away: awayGoals } : null),
              events: (fc.goalEventsStored ?? prior?.goal_events) as StoredGoalEvent[] | null | undefined,
              snapshots: (prior?.stat_snapshots as Record<string, unknown> | null | undefined) ?? null,
              ftStats: takeMoment === "ft" ? fc.ftStats : undefined,
            }, apiFootballKey!);
          } catch (e) {
            console.warn(`live take fixture=${fixtureId} failed (non-fatal):`, e instanceof Error ? e.message : String(e));
          }
        }
      }
    } catch (e) {
      const fixtureId = (fx as { fixture?: { id?: number } } | null)?.fixture?.id ?? null;
      const message = e instanceof Error ? e.message : String(e);
      console.error(`match-watcher: fixture ${fixtureId} threw, skipped this tick:`, e);
      fixtureErrors.push({ fixture_id: fixtureId, message });
    }
  }

  // ─── Full-time page refresh ──────────────────────────────────────────
  // Everything the whistle invalidated, in one data-fetcher call: the table,
  // the next fixture and the last three, for the clubs that just played and —
  // on a European night — the competition entity that holds `europe_standings`.
  // data-fetcher triggers `team-page-generator dynamic_only` for each id itself,
  // so the page follows without us knowing anything about how it is built.
  //
  // Budget: two fixtures endpoints per entity plus ONE shared league table, so a
  // Premier League tie is 5 calls and a Champions League tie 8.
  //
  // Two rules this must never break: it must not fail the tick (the watcher's
  // real job is pushes), and it must not fire twice for a fixture once it has
  // worked. The marker is written after the call: success is final, a failure
  // counts one attempt and the next tick tries again, three times at most
  // (page-refresh.ts). A 15-second timeout at 22:05 used to leave the table
  // wrong until the 06:00 cron.
  const refreshTargets = mergeRefreshTargets(pageRefreshQueue);
  let pageRefresh: Record<string, unknown> | null = null;
  if (refreshTargets.length > 0) {
    const startedAt = Date.now();
    let result = { ok: false, status: 0, body: "not attempted" };
    try {
      result = await callFunction("data-fetcher", {
        team_ids: refreshTargets,
        only: ["standings", "fixtures"],
      });
    } catch (e) {
      // callFunction swallows its own errors; this is the second layer, so an
      // unforeseen throw can never take the watcher down with it.
      result = { ok: false, status: 0, body: e instanceof Error ? e.message : String(e) };
    }
    const durationMs = Date.now() - startedAt;
    pageRefresh = {
      ok: result.ok,
      team_ids: refreshTargets,
      fixtures: pageRefreshQueue.map((r) => r.fixtureId),
      duration_ms: durationMs,
    };
    if (!result.ok) {
      console.warn(`page refresh failed (${result.status}): ${result.body}`);
    }
    // One pipeline_health row per fixture, so "did the table move when Arsenal
    // finished" is a query and not an archaeology exercise.
    for (const entry of pageRefreshQueue) {
      try {
        const { data: row } = await supabase
          .from("match_status_state")
          .select("briefs_fired")
          .eq("fixture_id", entry.fixtureId)
          .maybeSingle();
        const fired = ((row?.briefs_fired as string[] | null) ?? []);
        // Merged, not overwritten (mig 140): this runs after the fixture
        // loop, and a whole-array write could drop a marker claimed since.
        await supabase.rpc("merge_fixture_markers", {
          p_fixture_id: entry.fixtureId, p_add: [pageRefreshMarker(fired, result.ok)], p_remove: [],
        });
      } catch (e) {
        console.warn("page_refresh marker write failed (non-fatal):", e instanceof Error ? e.message : String(e));
      }
      try {
        await supabase.from("pipeline_health").insert({
          stage: "page_refresh",
          status: result.ok ? "success" : "failure",
          target: `page_refresh:${entry.fixtureId}`,
          http_status: result.status || null,
          duration_ms: durationMs,
          error_class: result.ok ? null : "data_fetcher_call_failed",
          message: `${entry.teamIds.join(", ")} (batch of ${refreshTargets.length})`,
          response_excerpt: result.body.slice(0, 500),
        });
      } catch (e) {
        console.warn(
          "page_refresh health row failed (non-fatal):",
          e instanceof Error ? e.message : String(e),
        );
      }
    }
  }

  const summary = {
    fixtures_seen: fixtures.length,
    first_seen: firstSeen,
    state_updates: stateUpdates,
    fires_dispatched: ctx.firesDispatched,
    live_brief_fires: liveBriefFires,
    live_brief_configured: liveBriefConfigured,
    goal_push_sends: goalPushSends,
    upsert_errors: upsertErrors,
    prior_errors: priorErrors,
    fixture_errors: fixtureErrors,
    skipped_fixtures: skippedFixtures,
    date: today,
    active_leagues: activeLeagues,
    league_errors: leagueErrors,
    page_refresh: pageRefresh,
    // A tick longer than its minute overlaps the next one (E-C3).
    duration_ms: Date.now() - tickStartedMs,
  };

  // A17 (audit 2026-09): leave a trace of the run itself. Not every tick — that
  // would be 1 440 rows/day on a nano DB (the very write pressure that caused
  // the outage). Rules: (1) any anomaly (API error, prior/upsert error, or a
  // fixture seen but not updated) → row; (2) otherwise one heartbeat row per
  // hour on a day with fixtures (minute == 0). Quiet days write nothing; the
  // pg_cron run log and CHECK 6 (mig 081) cover "is it running at all".
  const anomalous =
    leagueErrors.length > 0 || upsertErrors.length > 0 || priorErrors.length > 0 ||
    fixtureErrors.length > 0 || summary.duration_ms > 50_000 ||
    (fixtures.length > 0 && stateUpdates + skippedFixtures < fixtures.length);
  const hourlyBeat = fixtures.length > 0 && new Date().getUTCMinutes() === 0;
  if (anomalous || hourlyBeat) {
    await logWatchRow(supabase, anomalous ? "partial" : "success", summary,
      anomalous ? "anomaly" : "hourly");
  }

  return new Response(
    JSON.stringify(summary),
    { headers: { "Content-Type": "application/json" } },
  );
}
