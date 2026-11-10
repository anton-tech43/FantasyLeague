// match-watcher/wc-result.ts — the World Championship result articles and tournament-feed row at full time.

import { playedExtraTime } from "../_shared/league-helpers.ts";
import { loadPostResultWcContext, WC_LEAGUE_ID } from "../_shared/detect-consequences.ts";
import { formatScorers, type StoredGoalEvent } from "../_shared/goal-push.ts";
import { groupSituation } from "../_shared/stakes-engine.ts";
import { renderPostMatch, type PostMatchState } from "../_shared/stakes-templates.ts";
import { resultFraming, WC_FAVORITE_GAP } from "../_shared/matchup-verdict.ts";
import { resolveScorers } from "./feed.ts";
import { writeTeamPostMatch } from "./post-match.ts";
import type { FixtureCtx, TickCtx } from "./context.ts";

/// Run by fireMatchday once both perspectives' fires are OK, inside its try.
export async function writeWcResult(ctx: TickCtx, fc: FixtureCtx): Promise<void> {
  const { supabase, apiFootballKey, activeTeamIds } = ctx;
  const {
    fx, fixtureId, status, homeApiId, awayApiId, homeTeamId, awayTeamId, homeGoals, awayGoals,
    fixtureLeagueId, prior, wcResultItemIds, pendingTournamentItems,
  } = fc;
  if (fixtureLeagueId === WC_LEAGUE_ID) {
    const wcCtx = await loadPostResultWcContext(supabase, {
      leagueId: fixtureLeagueId,
      homeTeamId,
      homeApiId: fx.teams.home.id,
      awayApiId: fx.teams.away.id,
      homeGoals: homeGoals ?? 0,
      awayGoals: awayGoals ?? 0,
      round: fx.league?.round,
    });
    // wcCtx is null for knockout rounds (group math doesn't apply) —
    // but knockouts still need result items, with stakes copy instead
    // of group-situation prose. Round convention as detect-consequences
    // (empty/missing round conservatively counts as group stage, and
    // with wcCtx also null nothing fires — no phantom knockout copy).
    const roundLc = (fx.league?.round ?? "").toLowerCase();
    const isKnockoutRound = roundLc.length > 0 && !roundLc.includes("group");
    if (wcCtx || isKnockoutRound) {
      const hg = homeGoals ?? 0;
      const ag = awayGoals ?? 0;
      // Shootout / extra-time awareness: knockouts finish AET or PEN,
      // and level goals after a shootout are a WIN, not a draw.
      const pen = fx.score?.penalty;
      const pens = status === "PEN" &&
          typeof pen?.home === "number" && typeof pen?.away === "number" &&
          pen.home !== pen.away
        ? { home: pen.home, away: pen.away }
        : null;
      const aet = status === "AET" &&
        playedExtraTime(fx.league?.id, fx.league?.round, fx.score?.extratime);
      // true = home won, false = away won, null = draw (group stage,
      // or a PEN row whose shootout scores the API hasn't filled yet).
      const homeWon: boolean | null = pens
        ? pens.home > pens.away
        : hg > ag
          ? true
          : hg < ag
            ? false
            : null;
      const pw = pens ? Math.max(pens.home, pens.away) : 0;
      const pl = pens ? Math.min(pens.home, pens.away) : 0;
      // Neutral, winner-first result for the shared "Football" feed
      // (the single item everyone sees), carried by the home row below.
      const winName = homeWon ? fx.teams.home.name : fx.teams.away.name;
      const loseName = homeWon ? fx.teams.away.name : fx.teams.home.name;
      const neutralResult = homeWon === null
        ? `${fx.teams.home.name} and ${fx.teams.away.name} drew ${hg}-${ag}`
        : pens && hg === ag
          ? `${winName} beat ${loseName} ${pw}-${pl} on penalties after a ${hg}-${ag} draw`
          : `${winName} beat ${loseName} ${homeWon ? hg : ag}-${homeWon ? ag : hg}${aet ? " after extra time" : ""}`;

      const playing = [
        { slug: homeTeamId, apiId: fx.teams.home.id, name: fx.teams.home.name, oppName: fx.teams.away.name, gf: hg, ga: ag, won: homeWon },
        { slug: awayTeamId, apiId: fx.teams.away.id, name: fx.teams.away.name, oppName: fx.teams.home.name, gf: ag, ga: hg, won: homeWon === null ? null : !homeWon },
      ];
      // B3: one lookup for both teams' strength_rank (FIFA for WC
      // countries) → deterministic "as expected / upset / surprise"
      // framing appended to each perspective's body. C1 may later
      // enrich this same row.
      const { data: rankRows } = await supabase
        .from("teams")
        .select("id, strength_rank")
        .in("id", [homeTeamId, awayTeamId]);
      const rankBySlug = new Map<string, number | null>();
      for (const r of rankRows ?? []) {
        rankBySlug.set(r.id as string, (r.strength_rank as number | null) ?? null);
      }
      // Goal scorers + minutes for the post-game article (075). Read the
      // list persisted during the match, but re-fetch events first if a
      // late goal's scorer never resolved (a stoppage-time goal whose
      // player the API published after the last live tick — otherwise
      // the FT summary shows "Goal" with no face forever). No unresolved
      // scorer → no fetch. Persist the corrected list so the live/FT
      // surfaces agree.
      const resolvedFtEvents = await resolveScorers(
        supabase,
        fixtureId,
        apiFootballKey,
        prior?.goal_events as StoredGoalEvent[] | null | undefined,
        homeApiId,
        awayApiId,
        homeGoals ?? 0,
        awayGoals ?? 0,
      );
      if (resolvedFtEvents !== (prior?.goal_events ?? null)) {
        fc.goalEventsStored = resolvedFtEvents;
      }
      const ftScorers = formatScorers(
        resolvedFtEvents,
        fx.teams.home.name,
        fx.teams.away.name,
      );
      for (const p of playing) {
        // A cup opponent is in `teams` purely so the fixture resolves.
        // Writing Napoli an article, or a card on a team page nobody can
        // open, would be noise in the shared feed and a lie in the data.
        if (!activeTeamIds.has(p.slug)) continue;
        const state: PostMatchState = p.won === null ? "draw" : p.won ? "win" : "loss";
        const isHome = p.slug === homeTeamId;
        const perspectiveHeadline = pens && state !== "draw" && p.gf === p.ga
          ? (state === "win"
            ? `${p.name} beat ${p.oppName} ${pw}-${pl} on penalties`
            : `${p.name} lost ${pl}-${pw} on penalties to ${p.oppName}`)
          : state === "win"
            ? `${p.name} beat ${p.oppName} ${p.gf}-${p.ga}${aet ? " after extra time" : ""}`
            : state === "loss"
              ? `${p.name} lost ${p.gf}-${p.ga} to ${p.oppName}${aet ? " after extra time" : ""}`
              : `${p.name} drew ${p.gf}-${p.ga} with ${p.oppName}`;

        // The feed article: group stage keeps renderPostMatch's
        // situation-aware prose + team_pages card; knockouts (no group
        // math) get result + a deterministic stakes line. "Final" must
        // be the literal round name — semis and the 3rd place match
        // also contain the word.
        let baseBody: string;
        let talkingPoint: string;
        if (wcCtx) {
          const pm = renderPostMatch({
            teamName: p.name,
            opponentName: p.oppName,
            teamScore: p.gf,
            oppScore: p.ga,
            state,
            situation: groupSituation(wcCtx.group, p.apiId),
            bestThird: wcCtx.bestThirdByApiId.get(p.apiId),
          });
          await writeTeamPostMatch(supabase, p.slug, pm, 48, fixtureId);
          baseBody = pm.text;
          talkingPoint = pm.talking_point;
        } else {
          // Round-aware stakes: a semi loser still has the 3rd place
          // match, and the bronze match has no "next round" — generic
          // through/over copy is factually wrong for both.
          const isFinal = roundLc.trim() === "final";
          const isSemi = roundLc.includes("semi");
          const isBronze = roundLc.includes("3rd") || roundLc.includes("third");
          const stakes = state === "draw"
            ? null // PEN row missing shootout data — claim nothing wrong
            : state === "win"
              ? (isFinal
                ? "They are champions of the world."
                : isBronze
                  ? "They finish third in the world."
                  : "They are through to the next round.")
              : (isFinal
                ? "Beaten in the final."
                : isSemi
                  ? "They will play for third place."
                  : isBronze
                    ? "They finish fourth."
                    : "Their World Championship is over.");
          baseBody = stakes ? `${perspectiveHeadline}. ${stakes}` : `${perspectiveHeadline}.`;
          talkingPoint = state === "draw"
            ? "It went the full distance. Nerves of steel needed for that one."
            : state === "win"
              ? (isFinal
                ? "World champions. This is as big as it gets."
                : isBronze
                  ? "Third place at a World Championship. That's a medal, at least."
                  : "Through to the next round. Anything can happen from here.")
              : (isFinal
                ? "So close. Losing a final is the cruellest way to go out."
                : isSemi
                  ? "The final slipped away, but there's still a medal to play for."
                  : isBronze
                    ? "Fourth in the world. So close to a medal."
                    : "Their run is over. That one's going to hurt.");
        }

        // B3: append the ranking framing to this team's result body.
        const oppSlug = p.slug === homeTeamId ? awayTeamId : homeTeamId;
        const framing = resultFraming(
          rankBySlug.get(p.slug) ?? null,
          rankBySlug.get(oppSlug) ?? null,
          p.gf,
          p.ga,
          WC_FAVORITE_GAP,
        );
        const resultBody = framing ? `${baseBody} ${framing.note}` : baseBody;
        const { data: inserted, error: itemErr } = await supabase
          .from("content_items")
          .insert({
            team_id: p.slug,
            type: "matchday",
            match_id: String(fixtureId),
            league_id: fixtureLeagueId,
            match_result: perspectiveHeadline,
            headline: perspectiveHeadline,
            body: resultBody,
            talking_points: [talkingPoint],
            // The lock-screen alert is sent directly by the FT push
            // below; this feed article must NOT be re-pushed by
            // notification-sender's sweep (double-ping). Feed-only.
            push_eligible: false,
            goal_events: ftScorers.length > 0 ? ftScorers : null,
            everyone_talking: isHome,
            everyone_talking_headline: isHome ? neutralResult : null,
            everyone_talking_body: isHome
              ? `${neutralResult}. ${wcCtx ? "Full-time in their World Championship group." : "Full-time at the World Championship."}`
              : null,
            status: "published",
            published_at: new Date().toISOString(),
          })
          .select("id")
          .maybeSingle();
        if (!itemErr && inserted?.id) {
          wcResultItemIds[p.slug] = inserted.id as string;
        } else if (itemErr && itemErr.code !== "23505") {
          // 23505 = already written this match (idempotent no-op).
          console.error(`wc result item insert failed for ${p.slug}/${fixtureId} (non-fatal):`, itemErr.message);
        }
      }

      // Tournament-feed neutral result (076): same neutral copy +
      // photo-bearing scorers, one row on the shared feed. Inserted
      // post-upsert like the alert pushes (at-most-once).
      pendingTournamentItems.push({
        team_id: "world_championship",
        type: "matchday",
        match_id: String(fixtureId),
        match_result: neutralResult,
        headline: neutralResult,
        body: `${neutralResult}. Full-time at the World Championship.`,
        goal_events: ftScorers.length > 0 ? ftScorers : null,
        affected_team_ids: [homeTeamId, awayTeamId],
        push_eligible: false,
        everyone_talking: false,
        status: "published",
        published_at: new Date().toISOString(),
      });
    }
  }
}
