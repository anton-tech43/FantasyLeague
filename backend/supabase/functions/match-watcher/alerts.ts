// match-watcher/alerts.ts — the kickoff, goal, half-time, extra-time and full-time alert pushes, queued.

import { withLineupNotes } from "../_shared/lineup-notable.ts";
import { isSingleLegTie, pushSubtitle } from "../_shared/league-helpers.ts";
import {
  detectGoal,
  formatScorerLine,
  type GoalEvent,
  renderGoalPush,
  seededRng,
  renderExtraTimePush,
  renderHalfTimePush,
  renderKickoffSoonPush,
  type StoredGoalEvent,
  toStoredGoalEvents,
  hasUnresolvedScorer,
  reconcileGoalEvents,
} from "../_shared/goal-push.ts";
import { minTierForLiveEvent } from "../_shared/push-tiers.ts";
import { type Outcome, type ScorerRole } from "../_shared/match-calls.ts";
import { FINISHED_STATUSES } from "./constants.ts";
import { fetchGoalEvents, enrichPhotos, newestGoal, resolveScorers } from "./feed.ts";
import { LINEUP_WINDOW_MIN, LINEUP_PUSH_ENABLED, lineupDryRun } from "./lineup.ts";
import { sideState } from "./push.ts";
import type { FixtureCtx, TickCtx } from "./context.ts";
import { queueFullTimePush } from "./full-time.ts";
import { queueVarPush } from "./var-correction.ts";

/// The alert banners the user asked for: followers of BOTH playing teams
/// (WC countries and, since Sept 2026, PL clubs) get a lock-screen push 30
/// min before kickoff, at every goal, at the break, and at full-time.
/// Distinct from the Live Activity above (that's the persistent lock-screen
/// score; these are the one-shot alerts) and from WC_RIVAL_RESULT (which
/// stays after-the-game-only for the OTHER teams in the group).
/// Deterministic, zero Claude. Keys off the live score, not group math.
/// For PL the FT push is the result alert; gd-matchday's article lands in
/// the feed a few minutes later as feed-only (post_news.sh), so nobody gets
/// two FT pushes ten minutes apart.
/// Queued only: tick.ts sends them after the state upsert succeeds.
export async function queueAlerts(ctx: TickCtx, fc: FixtureCtx): Promise<void> {
  const { supabase, apiFootballKey, teamIdMap, ourClubApiIds, liveMeta } = ctx;
  const {
    fx, fixtureId, rawStatus, status, homeApiId, awayApiId, homeTeamId, awayTeamId, homeGoals, awayGoals,
    kickoffTime, fixtureLeagueId, prior, elapsed, isLive, briefsFired, stateMarkers, pendingAlertPushes,
  } = fc;
  const homeMeta = liveMeta(homeTeamId);
  const awayMeta = liveMeta(awayTeamId);
  if (homeMeta && awayMeta) {
    const homeTeam = { id: homeTeamId, name: homeMeta.name, flag: homeMeta.flag };
    const awayTeam = { id: awayTeamId, name: awayMeta.name, flag: awayMeta.flag };
    const fixtureRound = fx.league?.round;

    // 25-MINUTES-TO-KICKOFF — the "it's about to start" nudge. Fire once
    // when the fixture is still NS and kickoff is within the next 25 min
    // (T−25, not T−30, so the lineup is in first: it landed at T−29 in
    // Newcastle–Everton, Man Utd–Roma and Barcelona–Villa).
    // Future-only (minsToKickoff > 0) so a delayed game already past its
    // listed time can't fire it; marker-gated so a deploy inside the window
    // fires at most once. The fixture is in match_status_state ~2h before
    // kickoff (date roll), so the 25-min mark is always observed.
    const minsToKickoff = (new Date(kickoffTime).getTime() - Date.now()) / 60000;
    if (
      apiFootballKey && status === "NS" &&
      minsToKickoff > LINEUP_WINDOW_MIN.from && minsToKickoff <= LINEUP_WINDOW_MIN.to &&
      // Every fifth minute, and every minute from T−35: a lone fixture's
      // league only wakes 35 minutes out (poll_leagues branch A).
      (new Date().getUTCMinutes() % 5 === 0 || minsToKickoff <= 35) &&
      (ourClubApiIds.has(homeApiId) || ourClubApiIds.has(awayApiId))
    ) {
      try {
        await lineupDryRun(supabase, fx, ourClubApiIds, teamIdMap, apiFootballKey, minsToKickoff);
      } catch (e) {
        console.warn(`lineups: fixture ${fixtureId} failed (non-fatal):`, e instanceof Error ? e.message : String(e));
      }
    }
    if (
      status === "NS" && minsToKickoff > 0 && minsToKickoff <= 25 &&
      !briefsFired.includes("PREKICK_PUSH")
    ) {
      const copy = renderKickoffSoonPush({
        home: homeTeam,
        away: awayTeam,
        rng: seededRng(fixtureId * 7 + 1),
      });
      // LOCK-02-14, behind LINEUP_PUSH_ENABLED: a side whose lineup is
      // worth a line (fixture_lineups.note) gets that line as its T−25
      // body instead. Never an extra push; the other side is untouched,
      // and a device following both sides gets the plain body.
      let derbyBodies: Record<string, string> | undefined;
      if (LINEUP_PUSH_ENABLED) {
        const { data: notes, error: notesErr } = await supabase.from("fixture_lineups")
          .select("team_api_id, note").eq("fixture_id", fixtureId).not("note", "is", null);
        if (notesErr) console.warn(`lineups: notes unreadable for ${fixtureId}, plain kickoff body:`, notesErr.message);
        const swapped = withLineupNotes(copy.bodies, (notes ?? []).map((n) => ({
          slug: teamIdMap.get(n.team_api_id as number),
          note: n.note as string | null,
        })));
        copy.bodies = swapped.bodies;
        derbyBodies = swapped.derby;
      }
      pendingAlertPushes.push({
        args: {
          homeTeamId,
          awayTeamId,
          copy,
          category: "WC_KICKOFF_SOON",
          fixtureId,
          label: "kickoff",
          minTier: minTierForLiveEvent("kickoff", fixtureLeagueId, fixtureRound),
          marker: "PREKICK_PUSH",
          derbyBodies,
        },
        isGoal: false,
      });
    }

    // GOAL — the score rose since the last observed tick. `prior !== null`
    // avoids a phantom goal when we first observe an in-progress game
    // (mirrors the matchday / Live Activity first-observation guard).
    // Idempotency needs no marker: the end-of-tick upsert advances
    // home_goals/away_goals, so next tick detectGoal sees no change.
    if (isLive && prior !== null) {
      const side = detectGoal(prior.home_goals, prior.away_goals, homeGoals, awayGoals);
      const score = `${homeGoals ?? 0}-${awayGoals ?? 0}`;
      const goalMarker = `GOAL_PUSH:${score}`;
      // A goal detected LAST tick whose scorer the events feed had not
      // published yet (GOAL_WAIT:<score>:<side>, written below).
      const waiting = briefsFired.find((m) => m.startsWith(`GOAL_WAIT:${score}:`));
      const waitingSide = waiting?.split(":")[2] as "home" | "away" | undefined;

      const eventFor = (events: GoalEvent[], goalSide: "home" | "away") =>
        goalSide === "home" ? newestGoal(events, homeApiId, homeGoals) : newestGoal(events, awayApiId, awayGoals);
      const scorerFor = (events: GoalEvent[], goalSide: "home" | "away" | "both") =>
        goalSide === "both" ? null : formatScorerLine(eventFor(events, goalSide));
      /// "Called it" outcome per playing side for the goal that just
      /// landed. "us" is the side the DEVICE follows, so the scoring side
      /// reads `us` under its own slug and `them` under the other's.
      ///
      /// An own goal stays credited to the BENEFITING side, because
      /// parseGoalEvents already credits it there and call_vectors.json's
      /// own-goal-credited-to-beneficiary says so; it carries no scorer
      /// role, because the player the feed names plays for the other team.
      ///
      /// No event (the feed has the score but not the goal yet) is the
      /// honest minimum: we know a goal happened and to which side, so a
      /// bare side trigger still lands and a penalty, own-goal or minute
      /// trigger does not.
      const goalOutcomes = (
        goalSide: "home" | "away",
        ev: GoalEvent | null,
        roles: Map<number, ScorerRole | null>,
      ): Record<string, Outcome> => {
        const shared = {
          kind: "goal" as const,
          scorerRole: ev && !ev.isOwnGoal && ev.playerApiId != null
            ? roles.get(ev.playerApiId) ?? null
            : null,
          penalty: ev?.isPenalty ?? false,
          ownGoal: ev?.isOwnGoal ?? false,
          minute: ev?.minute ?? null,
        };
        return {
          [homeTeamId]: { ...shared, side: goalSide === "home" ? "us" : "them" },
          [awayTeamId]: { ...shared, side: goalSide === "away" ? "us" : "them" },
        };
      };
      const queueGoalPush = (
        goalSide: "home" | "away" | "both",
        scorerLine: string | null,
        outcomeByTeam?: Record<string, Outcome>,
      ) => {
        const copy = renderGoalPush({
          home: homeTeam,
          away: awayTeam,
          homeGoals: homeGoals ?? 0,
          awayGoals: awayGoals ?? 0,
          side: goalSide,
          scorerLine,
          // Seeded on fixture and score: the second goal of the night draws
          // a different line from the first, and a replayed tick draws the same.
          rng: seededRng(fixtureId * 100 + (homeGoals ?? 0) * 10 + (awayGoals ?? 0)),
        });
        pendingAlertPushes.push({
          args: {
            homeTeamId,
            awayTeamId,
            copy,
            category: "WC_GOAL",
            fixtureId,
            label: "goal",
            minTier: minTierForLiveEvent("goal", fixtureLeagueId, fixtureRound),
            marker: goalMarker,
            outcomeByTeam,
            scorerLead: scorerLine,
          },
          isGoal: true,
        });
      };

      if (side) {
        // Scorer + minute enrichment (A2). Fetch the fixture's events ONLY
        // now, on a real goal — never every poll (quota). The full parsed
        // list is also stored on the row (068) so the in-app live box can
        // show who scored and when without re-hitting the API on its 60s
        // read poll. When BOTH sides scored in one tick (side === "both")
        // we can't honestly name a single scorer for the PUSH.
        //
        // The events feed lags the score by seconds to a couple of minutes,
        // and a goal push without the scorer is the one Anton screenshotted
        // ("Arsenal find a goal, 0-1!"). So: one retry after four seconds,
        // and if the name is still missing the push waits ONE tick
        // (GOAL_WAIT marker) and goes out next minute with the name if the
        // feed has it by then, without it if not. Never later than that.
        let events = await fetchGoalEvents(fixtureId, apiFootballKey);
        let scorerLine = scorerFor(events, side);
        if (side !== "both" && scorerLine === null) {
          await new Promise((r) => setTimeout(r, 4000));
          events = await fetchGoalEvents(fixtureId, apiFootballKey);
          scorerLine = scorerFor(events, side);
        }
        // Scorer photos (077): stamped by enrichPhotos (one players lookup
        // by provider id, CDN-URL fallback) so the live box and the FT
        // articles that copy this list render faces with no join.
        const enriched = await enrichPhotos(
          supabase,
          reconcileGoalEvents(toStoredGoalEvents(events, homeApiId, awayApiId), homeGoals ?? 0, awayGoals ?? 0),
        );
        // An unreadable feed never empties the stored list.
        if (enriched.events.length > 0) fc.goalEventsStored = enriched.events;
        // In stoppage time the next poll may read FT, and a waiting push is
        // only sent while live: go now, without the name.
        if (side !== "both" && scorerLine === null && !waiting && (elapsed ?? 0) < (status === "ET" ? 120 : 90)) {
          stateMarkers.push(`GOAL_WAIT:${score}:${side}`);
          console.log(`goal ${score} fixture=${fixtureId}: scorer not in events yet, push waits one tick`);
        } else {
          // Both sides scoring inside one tick has no single side, scorer
          // or minute, so no pick can honestly resolve against it.
          queueGoalPush(
            side,
            scorerFor(events.map(enriched.named), side),
            side === "both" ? undefined : goalOutcomes(side, eventFor(events, side), enriched.roleByApiId),
          );
        }

        // NOTE: goals deliberately do NOT create per-goal tournament feed
        // rows. The in-feed LiveMatchCard (live-brief-current, 60s poll)
        // already shows the running score + every scorer with their photo,
        // updating in place — one live item, not one row per goal. Separate
        // "GOAL! x-y" rows just duplicated it and cluttered the feed. The
        // goal PUSH above still fires; the FT result row (below) carries the
        // final scorers for the post-match feed.
      } else if (waiting && waitingSide && !briefsFired.includes(goalMarker)) {
        // The score has not moved since the goal was detected: send now,
        // with the scorer if the feed has caught up, without if not.
        const events = await fetchGoalEvents(fixtureId, apiFootballKey);
        let roles = new Map<number, ScorerRole | null>();
        let named = (e: GoalEvent) => e;
        if (events.length > 0) {
          const enriched = await enrichPhotos(
            supabase,
            reconcileGoalEvents(toStoredGoalEvents(events, homeApiId, awayApiId), homeGoals ?? 0, awayGoals ?? 0),
          );
          fc.goalEventsStored = enriched.events;
          ({ roleByApiId: roles, named } = enriched);
        }
        queueGoalPush(
          waitingSide,
          scorerFor(events.map(named), waitingSide),
          goalOutcomes(waitingSide, eventFor(events, waitingSide), roles),
        );
      } else if (hasUnresolvedScorer(prior.goal_events, (homeGoals ?? 0) + (awayGoals ?? 0))) {
        // No new goal this tick, but the stored list is short or anonymous
        // (API-Football hadn't published the scorer when it was detected, or
        // the list was empty). Re-fetch to back-fill so the live box resolves
        // "Goal" → the name within a minute, and the persisted list is
        // correct before FT.
        fc.goalEventsStored = await resolveScorers(
          supabase,
          fixtureId,
          apiFootballKey,
          prior.goal_events as StoredGoalEvent[] | null | undefined,
          homeApiId,
          awayApiId,
          homeGoals ?? 0,
          awayGoals ?? 0,
        );
      }
    }

    // FULL TIME with a list that does not match the score: a 90+4' winner
    // and the whistle inside one poll, or a goal ruled out after its
    // scorer was stored (P-C1, 2026-11-03). The goal block above only runs while live,
    // and polling stops after this tick, so back-fill now or the After
    // card and goal_events miss the winner for good (bug hunt 2026-10-27).
    if (
      FINISHED_STATUSES.has(status) && fc.goalEventsStored === null && prior !== null &&
      apiFootballKey &&
      hasUnresolvedScorer(prior.goal_events, (homeGoals ?? 0) + (awayGoals ?? 0))
    ) {
      fc.goalEventsStored = await resolveScorers(
        supabase,
        fixtureId,
        apiFootballKey,
        prior.goal_events as StoredGoalEvent[] | null | undefined,
        homeApiId,
        awayApiId,
        homeGoals ?? 0,
        awayGoals ?? 0,
      );
    }

    // HALF-TIME — fire once on the literal break. Gated on status === "HT"
    // only (NOT "2H"): a "half-time" alert delivered mid-second-half reads
    // wrong, and 1-min polling always catches the ~15-min break. Decoupled
    // from liveBriefConfigured (the feed brief is a separate surface).
    // `prior.status !== "HT"` requires we OBSERVE the transition into the
    // break, so a deploy mid-break can't fire a late HT push.
    if (
      status === "HT" && prior !== null && prior.status !== "HT" &&
      !briefsFired.includes("HT_PUSH")
    ) {
      const copy = renderHalfTimePush({
        home: homeTeam,
        away: awayTeam,
        homeGoals: homeGoals ?? 0,
        awayGoals: awayGoals ?? 0,
        rng: seededRng(fixtureId * 7 + 2),
      });
      pendingAlertPushes.push({
        args: {
          homeTeamId,
          awayTeamId,
          copy,
          category: "WC_HALFTIME",
          fixtureId,
          label: "ht",
          minTier: minTierForLiveEvent("ht", fixtureLeagueId, fixtureRound),
          marker: "HT_PUSH",
          // "Called it" at the break, per side. `conceded` is the OTHER
          // side's goals, which is why this cannot be one shared Outcome
          // flipped: ahead/behind mirrors, conceded does not.
          outcomeByTeam: {
            [homeTeamId]: {
              kind: "halftime",
              state: sideState(homeGoals ?? 0, awayGoals ?? 0, "ahead", "level", "behind"),
              conceded: awayGoals ?? 0,
            },
            [awayTeamId]: {
              kind: "halftime",
              state: sideState(awayGoals ?? 0, homeGoals ?? 0, "ahead", "level", "behind"),
              conceded: homeGoals ?? 0,
            },
          },
        },
        isGoal: false,
      });
    }

    // EXTRA TIME — level after 90 in a one-off tie, and the full-time
    // push she would expect now is half an hour away (Anton, 2026-10-29).
    // It must be true, so it waits for the feed's own "ET", never the
    // competition's rules or a held level FT (Fleetwood v Arsenal's feed
    // said "Match Finished" during a shootout). Seen on two ticks in a row
    // at the same level score, and inside the first ten minutes of extra
    // time so it is never late. A goal in extra time makes it moot: the
    // goal push says more.
    if (
      rawStatus === "ET" && prior !== null && prior.status === "ET" &&
      homeGoals != null && homeGoals === awayGoals &&
      prior.home_goals === homeGoals && prior.away_goals === awayGoals &&
      (elapsed == null || elapsed <= 100) &&
      isSingleLegTie(fixtureLeagueId, fixtureRound) &&
      !briefsFired.includes("ET_PUSH")
    ) {
      pendingAlertPushes.push({
        args: {
          homeTeamId,
          awayTeamId,
          copy: renderExtraTimePush({ home: homeTeam, away: awayTeam, goals: homeGoals }),
          category: "WC_HALFTIME",
          fixtureId,
          label: "et",
          minTier: minTierForLiveEvent("et", fixtureLeagueId, fixtureRound),
          marker: "ET_PUSH",
        },
        isGoal: false,
      });
    }

    queueVarPush(fc, homeTeam, awayTeam); // a goal ruled out: var-correction.ts
    // FULL-TIME own-result: full-time.ts.
    await queueFullTimePush(ctx, fc, { homeTeam, awayTeam, fixtureRound });
    // Every alert above names its competition once, in the APNs subtitle
    // ("League Cup, quarter-final"); the bodies no longer carry it.
    const subtitle = pushSubtitle(fixtureLeagueId, fixtureRound);
    for (const p of pendingAlertPushes) p.args.copy.subtitle ??= subtitle;
  }
}
