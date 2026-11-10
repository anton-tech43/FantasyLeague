// match-watcher/full-time.ts — the full-time push, and the club cards written on the same transition.

import {
  COVERED_CUP_LEAGUES,
  competitionProse,
  isSingleLegTie,
  playedExtraTime,
  roundLabel,
} from "../_shared/league-helpers.ts";
import { WC_LEAGUE_ID } from "../_shared/detect-consequences.ts";
import { knockoutOutcome, renderFullTimePush, seededRng, type StoredGoalEvent } from "../_shared/goal-push.ts";
import { minTierForLiveEvent, resultStillNews } from "../_shared/push-tiers.ts";
import { CLUB_POST_MATCH_TTL_HOURS, renderClubPostMatch, type PostMatchState } from "../_shared/stakes-templates.ts";
import { fullTimeOutcome, type Outcome } from "../_shared/match-calls.ts";
import { classifyFinish, sideGoals } from "../_shared/last-match.ts";
import { FINISHED_STATUSES } from "./constants.ts";
import { resolveHt } from "./feed.ts";
import { writeTeamPostMatch, type LastMatchSide, writeLastMatch } from "./post-match.ts";
import { cupResult, deepTableLines } from "./push.ts";
import type { FixtureCtx, TickCtx } from "./context.ts";

/// FULL-TIME own-result — the gap that left tonight silent. Fire once
/// when we OBSERVE the live→finished transition. `!FINISHED_STATUSES
/// .has(prior.status)` is the first-observation guard (mirrors
/// `justFinished`): a deploy or re-observation of an already-finished
/// game can't fire a late FT push. Independent of the gd-matchday cap /
/// fired_finished_at logic (that routine path no-ops for WC).
/// Called from queueAlerts; `local` is what that function had already computed.
export async function queueFullTimePush(
  ctx: TickCtx,
  fc: FixtureCtx,
  local: {
    homeTeam: { id: string; name: string; flag: string };
    awayTeam: { id: string; name: string; flag: string };
    fixtureRound: string | undefined;
  },
): Promise<void> {
  const { homeTeam, awayTeam, fixtureRound } = local;
  const { supabase, apiFootballKey, apiIdBySlug } = ctx;
  const {
    fx, fixtureId, status, homeApiId, awayApiId, homeTeamId, awayTeamId, homeGoals, awayGoals, kickoffTime,
    fixtureLeagueId, prior, briefsFired, wcResultItemIds, pendingAlertPushes,
  } = fc;
  if (
    FINISHED_STATUSES.has(status) && prior !== null &&
    !FINISHED_STATUSES.has(prior.status as string) &&
    !briefsFired.includes("FT_PUSH")
  ) {
    // Shootout awareness: after PEN the goals are level but the match
    // has a winner — pass the shootout score so the winner's followers
    // never get "drew 1-1" copy.
    const ftPen = fx.score?.penalty;
    // Who goes through. Only stated when THIS match settles the tie: a
    // single-leg cup game with a winner (including after extra time or
    // penalties). A first leg, or a league-phase night, says nothing —
    // "Out of the League Cup" would be a lie in both cases.
    const penWinnerHome = typeof ftPen?.home === "number" && typeof ftPen?.away === "number" &&
      ftPen.home !== ftPen.away
      ? ftPen.home > ftPen.away
      : null;
    // Positive evidence only: API-Football's round strings never say
    // "leg" ("Play-offs", "Semi-finals"), so the absence of the word
    // proved nothing and a first-leg defeat read "Out of the Champions
    // League".
    const settles = isSingleLegTie(fixtureLeagueId, fixtureRound) &&
      (penWinnerHome !== null || (homeGoals ?? 0) !== (awayGoals ?? 0));
    const homeThrough = !settles
      ? null
      : penWinnerHome !== null
      ? penWinnerHome
      : (homeGoals ?? 0) > (awayGoals ?? 0);
    const competitionBySide = {
      [homeTeamId]: knockoutOutcome(fixtureLeagueId, fixtureRound, homeThrough),
      [awayTeamId]: knockoutOutcome(fixtureLeagueId, fixtureRound, homeThrough === null ? null : !homeThrough),
    };
    // The club post_match card. Deliberately here and not in the
    // WC_LEAGUE_ID block above, for two reasons:
    //
    //   1. Everything it needs is already computed for the push —
    //      settles, homeThrough, competitionBySide — so it costs no new
    //      API call and no Claude.
    //   2. The WC block sits inside `if (homeFireOk && awayFireOk)`. A
    //      free deterministic card has no business disappearing because
    //      a PAID routine returned a 500.
    //
    // At-most-once comes from the enclosing guard: this branch only runs
    // on the OBSERVED live→finished transition, and once the row's status
    // is FT the next tick's prior.status is FT too.
    if (fixtureLeagueId !== WC_LEAGUE_ID) {
      // A league game has no round worth naming ("Regular Season - 6"
      // parses to an empty label anyway); a cup tie does.
      const isCupTie = COVERED_CUP_LEAGUES.includes(fixtureLeagueId);
      const lastMatchSides: LastMatchSide[] = [];
      const sides = [
        { slug: homeTeamId, name: homeTeam.name, oppName: awayTeam.name,
          venue: "home" as const, gf: homeGoals ?? 0, ga: awayGoals ?? 0,
          pen: ftPen?.home, oppPen: ftPen?.away, through: homeThrough },
        { slug: awayTeamId, name: awayTeam.name, oppName: homeTeam.name,
          venue: "away" as const, gf: awayGoals ?? 0, ga: homeGoals ?? 0,
          pen: ftPen?.away, oppPen: ftPen?.home,
          through: homeThrough === null ? null : !homeThrough },
      ];
      for (const side of sides) {
        // A shootout leaves the goals level and the tie decided, so the
        // winner is `through`, not the scoreline.
        const shootout = status === "PEN" &&
            typeof side.pen === "number" && typeof side.oppPen === "number" &&
            side.pen !== side.oppPen
          ? { mine: side.pen, theirs: side.oppPen }
          : null;
        const pmState: PostMatchState = shootout
          ? (shootout.mine > shootout.theirs ? "win" : "loss")
          : side.gf > side.ga
          ? "win"
          : side.gf < side.ga
          ? "loss"
          : "draw";
        const card = renderClubPostMatch({
          teamName: side.name,
          opponentName: side.oppName,
          venue: side.venue,
          teamScore: side.gf,
          oppScore: side.ga,
          state: pmState,
          competition: competitionProse(fixtureLeagueId),
          round: isCupTie ? roundLabel(fixtureRound, fixtureLeagueId) : undefined,
          afterExtraTime: playedExtraTime(fixtureLeagueId, fixtureRound, fx.score?.extratime),
          shootout,
          // competitionBySide already holds knockoutOutcome for this
          // side, but it falls back to naming the competition when the
          // tie is unsettled ("League Cup, the fourth round.") and the
          // card must claim nothing in that case. Only a real verdict.
          knockoutLine: side.through === null
            ? null
            : knockoutOutcome(fixtureLeagueId, fixtureRound, side.through),
        });
        await writeTeamPostMatch(
          supabase, side.slug, card, CLUB_POST_MATCH_TTL_HOURS, fixtureId,
        );
        lastMatchSides.push({
          slug: side.slug,
          mySide: side.venue,
          apiId: side.venue === "home" ? homeApiId : awayApiId,
          oppApiId: side.venue === "home" ? awayApiId : homeApiId,
          name: side.name,
          oppName: side.oppName,
          venue: side.venue,
          gf: side.gf,
          ga: side.ga,
          state: pmState,
          fallback: card.text,
          talkingPoint: card.talking_point,
          knockout: side.through !== null,
          pens: shootout,
        });
      }
      // The Matchday tab's "After" card, after post_match so it reads
      // the page that write left behind.
      const htLm = resolveHt(fx.score?.halftime, prior);
      fc.ftStats = await writeLastMatch(
        supabase,
        lastMatchSides,
        {
          fixtureId,
          kickoff: kickoffTime,
          competition: isCupTie ? competitionProse(fixtureLeagueId) : null,
          unusualFinish: status === "AET" || status === "PEN",
        },
        htLm,
        (fc.goalEventsStored ?? prior?.goal_events) as StoredGoalEvent[] | null | undefined,
        apiFootballKey,
        (prior?.stat_snapshots as Record<string, unknown> | null | undefined) ?? null,
        apiIdBySlug,
      );
    }

    // "Called it" at the whistle, per side (fullTimeOutcome).
    const ht = resolveHt(fx.score?.halftime, prior);
    const ftEvents = (fc.goalEventsStored ?? prior?.goal_events) as StoredGoalEvent[] | null | undefined;
    const ftPens = status === "PEN" &&
        typeof ftPen?.home === "number" && typeof ftPen?.away === "number" &&
        ftPen.home !== ftPen.away
      ? { home: ftPen.home, away: ftPen.away }
      : null;
    const ftOutcomes: Record<string, Outcome> = Object.fromEntries((["home", "away"] as const).map((s) => {
      const home = s === "home";
      return [home ? homeTeamId : awayTeamId, fullTimeOutcome(classifyFinish({
        teamScore: (home ? homeGoals : awayGoals) ?? 0,
        oppScore: (home ? awayGoals : homeGoals) ?? 0,
        goals: sideGoals(ftEvents, s),
        ht: ht && (home ? { mine: ht.home, theirs: ht.away } : { mine: ht.away, theirs: ht.home }),
        unusualFinish: status === "AET" || status === "PEN",
        pens: ftPens && (home ? { mine: ftPens.home, theirs: ftPens.away } : { mine: ftPens.away, theirs: ftPens.home }),
      }))];
    }));

    const copy = renderFullTimePush({
      home: homeTeam,
      away: awayTeam,
      homeGoals: homeGoals ?? 0,
      awayGoals: awayGoals ?? 0,
      competitionBySide,
      // What kind of game it was: comeback, late goal, cup exit. The
      // copy only claims a late goal when goal_events accounts for
      // every goal (ftSituation), so a list missing a scorer falls
      // back to the plain result.
      ht,
      goals: ftEvents,
      cupBySide: {
        [homeTeamId]: cupResult(homeThrough, fixtureLeagueId, fixtureRound),
        [awayTeamId]: cupResult(homeThrough === null ? null : !homeThrough, fixtureLeagueId, fixtureRound),
      },
      extraTime: status === "AET" || status === "PEN",
      afterExtraTime: playedExtraTime(fixtureLeagueId, fixtureRound, fx.score?.extratime),
      rng: seededRng(fixtureId * 7 + 3),
      pens: ftPens,
    });
    // A held tie the feed settled late (after 23:30 London, or five
    // hours on) gets its cards above but no push: a result at 01:00
    // would wake her for something that can wait until morning.
    // Deep: where the result leaves both sides in the league table.
    const deepLineByTeam = fixtureLeagueId === 39 && status === "FT" && resultStillNews(kickoffTime)
      ? await deepTableLines(supabase, {
        fixtureId, leagueId: fixtureLeagueId, kickoff: kickoffTime, homeTeamId, awayTeamId,
        homeApiId, awayApiId, homeGoals: homeGoals ?? 0, awayGoals: awayGoals ?? 0,
      }, apiIdBySlug).catch((e) => {
        console.warn(`deep table line fixture=${fixtureId} failed (non-fatal):`, e instanceof Error ? e.message : String(e));
        return undefined;
      })
      : undefined;
    if (!resultStillNews(kickoffTime)) {
      console.log(`FT push fixture=${fixtureId}: result settled too late to push, cards only`);
    } else pendingAlertPushes.push({
      args: {
        homeTeamId,
        awayTeamId,
        copy,
        category: "WC_RESULT",
        fixtureId,
        label: "ft",
        minTier: minTierForLiveEvent("ft", fixtureLeagueId, fixtureRound),
        // Deep-link each follower to their team's just-written result
        // article (populated in the post_match block above, same tick).
        contentIdByCountry: wcResultItemIds,
        marker: "FT_PUSH",
        outcomeByTeam: ftOutcomes,
        deepLineByTeam,
      },
      isGoal: false,
    });
  }
}
