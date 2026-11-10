// match-watcher/matchday-fire.ts — the full-time gd-matchday fire and the consequence cards.

import { competitionName } from "../_shared/league-helpers.ts";
import { detectConsequences, WC_LEAGUE_ID } from "../_shared/detect-consequences.ts";
import { renderConsequence } from "../_shared/consequence-templates.ts";
import { buildContentItem } from "../_shared/build-content-item.ts";
import { type Team } from "../_shared/types.ts";
import { ROUTINE_TIMEOUT_MS } from "./constants.ts";
import { logFire } from "./observability.ts";
import type { FixtureCtx, TickCtx } from "./context.ts";
import { writeWcResult } from "./wc-result.ts";

/// Sets fc.homeFireOk / fc.awayFireOk; tick.ts sets fired_finished_at only when both are true.
export async function fireMatchday(ctx: TickCtx, fc: FixtureCtx): Promise<void> {
  const { supabase, routineUrl, routineToken, matchdayConfigured, activeTeamIds } = ctx;
  const {
    fx, fixtureId, homeTeamId, awayTeamId, homeGoals, awayGoals, kickoffTime, fixtureLeagueId,
    shouldFireMatchday,
  } = fc;
  if (shouldFireMatchday) {
    // Fire the routine for both teams. Each fan sees the match through their lens.
    for (const [teamId, opponent, isHome] of [
      [homeTeamId, awayTeamId, true],
      [awayTeamId, homeTeamId, false],
    ] as const) {
      // WC matchday content is now deterministic (the post_match block below
      // writes the result article + talking points). gd-matchday produces
      // nothing for country entities, so firing it for WC is pure wasted
      // routine quota (which busy WC days need for gd-live-brief). Skip the
      // fire and just mark this perspective OK so the deterministic
      // consequence + post_match block still runs and fired_finished_at sets.
      // Same for a cup opponent we only registered so the tie resolves
      // (Napoli in Napoli v Arsenal, is_active=false): nobody follows it, so
      // a billed gd-matchday run for it writes for no one (QA-12).
      if (fixtureLeagueId === WC_LEAGUE_ID || !activeTeamIds.has(teamId)) {
        if (isHome) fc.homeFireOk = true;
        else fc.awayFireOk = true;
        continue;
      }
      // No routine secrets: skip this side's article, keep everything
      // else (consequences, fired_finished_at) moving. One visible row per
      // side so the gap shows in pipeline_health instead of in silence.
      if (!matchdayConfigured) {
        if (isHome) fc.homeFireOk = true;
        else fc.awayFireOk = true;
        await logFire(supabase, {
          stage: "matchday_fire", teamId, fixtureId, httpStatus: null, success: false, threw: false,
          bodyExcerpt: null, status: "skipped", errorClass: "not_configured",
          message: "MATCHDAY_ROUTINE_URL/TOKEN unset: gd-matchday not fired",
        });
        continue;
      }
      const score = isHome
        ? `${homeGoals}-${awayGoals}`
        : `${awayGoals}-${homeGoals}`;
      // The competition travels with the trigger. Without it gd-matchday
      // curled the Premier League table for a League Cup tie and had no way
      // to name the round it had just been won or lost.
      const roundRaw = fx.league?.round ?? "";
      const text = [
        `team_id=${teamId}`,
        `fixture_id=${fixtureId}`,
        `status=finished`,
        `opponent=${opponent}`,
        `score=${score}`,
        `kickoff_time=${kickoffTime}`,
        `league_id=${fixtureLeagueId}`,
        `competition=${competitionName(fixtureLeagueId)}`,
        roundRaw ? `round=${roundRaw}` : null,
      ].filter(Boolean).join("; ");

      let matchdayHttpStatus: number | null = null;
      let matchdayBodyExcerpt: string | null = null;
      let matchdaySuccess = false;
      let matchdayThrew = false;
      try {
        const fireResp = await fetch(routineUrl!, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${routineToken}`,
            "anthropic-beta": "experimental-cc-routine-2026-04-01",
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ text }),
          signal: AbortSignal.timeout(ROUTINE_TIMEOUT_MS),
        });
        matchdayHttpStatus = fireResp.status;
        if (fireResp.ok) {
          ctx.firesDispatched++;
          matchdaySuccess = true;
          if (isHome) fc.homeFireOk = true;
          else fc.awayFireOk = true;
          console.log(`fired routine for ${teamId}/${fixtureId}`);
        } else {
          const body = await fireResp.text().catch(() => "");
          matchdayBodyExcerpt = body.slice(0, 200);
          console.error(
            `fire failed for ${teamId}/${fixtureId}: ${fireResp.status} ${matchdayBodyExcerpt}`,
          );
        }
      } catch (e) {
        matchdayThrew = true;
        matchdayBodyExcerpt = e instanceof Error ? e.message.slice(0, 200) : null;
        console.error(`fire threw for ${teamId}/${fixtureId}:`, e);
      }
      await logFire(supabase, {
        stage: "matchday_fire",
        teamId,
        fixtureId,
        httpStatus: matchdayHttpStatus,
        success: matchdaySuccess,
        threw: matchdayThrew,
        bodyExcerpt: matchdayBodyExcerpt,
      });
    }

    // Cross-team consequence layer (Lesson 74). Pure math, zero
    // routine quota, idempotent via the (team_id, consequence_type)
    // unique index. Gated on bothFiresOk so a failed matchday_fire
    // retries the whole sequence on the next tick.
    if (fc.homeFireOk && fc.awayFireOk) {
      try {
        const consequences = await detectConsequences(supabase, {
          fixtureId,
          leagueId: fixtureLeagueId,
          homeTeamId,
          awayTeamId,
          homeApiId: fx.teams.home.id,
          awayApiId: fx.teams.away.id,
          homeGoals: homeGoals ?? 0,
          awayGoals: awayGoals ?? 0,
          homeDisplayName: fx.teams.home.name,
          awayDisplayName: fx.teams.away.name,
          round: fx.league?.round,   // B2: knockout-stage gate in detectConsequences
        });

        // Batch-resolve affected teams in ONE query rather than per-
        // consequence (the alternative was 1-6 sequential roundtrips
        // per FT).
        const teamRowsById = new Map<string, Team>();
        if (consequences.length > 0) {
          const { data: teamRows } = await supabase
            .from("teams")
            .select("id, display_name, short_name, api_football_id, entity_type, league_id")
            .in("id", consequences.map((c) => c.team_id));
          // DB columns are wider than the Team type (short_name nullable,
          // entity_type a free string); renderConsequence only reads
          // display_name, so coerce to satisfy Team without behaviour change.
          for (const t of teamRows ?? []) {
            teamRowsById.set(t.id, {
              ...t,
              short_name: t.short_name ?? "",
              entity_type: t.entity_type as "club" | "country" | undefined,
            });
          }
        }

        for (const c of consequences) {
          const team = teamRowsById.get(c.team_id);
          if (!team) {
            console.warn(`consequence for unknown team_id=${c.team_id}, skipping`);
            continue;
          }

          const rendered = renderConsequence(c, team);

          // Every Edge insert goes through buildContentItem: it repairs what
          // it can (length, case, headline rows) and throws on what it
          // cannot. Before this, 412 of 412 edge-written World Cup cards
          // shipped with no immersive_headline and no immersive_context and
          // rendered as half a card — nothing on this side validated anything.
          //
          // A throw here must never take down the tick. This loop also fires
          // the goal/FT pushes for every other followed team, and losing
          // those to a copy problem on one consequence card would be a much
          // worse trade than losing the card.
          let item: Record<string, unknown>;
          try {
            item = buildContentItem({
            team_id: c.team_id,
            type: "news",
            consequence_type: c.consequence_type,
            // Rival-result rows are idempotent per (team_id, match_id) via
            // the existing unique_matchday_content constraint — one per
            // affected team per triggering fixture. The once-per-type index
            // excludes WC_RIVAL_RESULT (migration 060) so each matchday's
            // rival result lands. Math consequences keep match_id null.
            match_id: c.consequence_type === "WC_RIVAL_RESULT" ? String(fixtureId) : null,
            // Which competition the card is about, so the feed can badge it
            // instead of leaving the reader to infer it from the club names.
            league_id: fixtureLeagueId,
            headline: rendered.headline,
            body: rendered.body,
            push_text: rendered.push_text,
            push_title: rendered.push_title,
            // WC_RIVAL_RESULT is scoped to the rival's OWN feed only: a Czech
            // fan sees "a result in your group" on the Czech feed, but it must
            // NOT enter the shared "Football" (everyone_talking) feed — there
            // it read as a confusing near-duplicate ("...in Czech's group" /
            // "...in Korea's group") with no group context. The single neutral
            // result for the Football feed comes from the playing-team article
            // below. Math consequences (TITLE_WON etc.) stay everyone-worthy.
            everyone_talking: c.consequence_type !== "WC_RIVAL_RESULT",
            everyone_talking_headline: rendered.everyone_talking_headline,
            // "Your move" prompts. WC_RIVAL_RESULT now ships a safe open
            // talking point so the section is never empty (was []); other
            // consequence types still render none.
            // The card's own headline + girl ref. Without these two the
            // immersive feed falls back to `headline.lowercased()` with a
            // blank line under it.
            immersive_headline: rendered.immersive_headline,
            immersive_context: rendered.immersive_context,
            // A consequence type with no prompts of its own still needs zone
            // 2 to say something — seven World Cup cards rendered it empty,
            // and they were both semi-finals, the third-place match and the
            // final.
            talking_points: rendered.talking_points.length > 0
              ? rendered.talking_points
              : [`That changes the picture for ${team.short_name || team.display_name}.`],
            status: "published",
            published_at: new Date().toISOString(),
            });
          } catch (e) {
            console.error(
              `consequence card for ${c.team_id}/${c.consequence_type} failed validation, skipping it:`,
              (e as Error).message,
            );
            await logFire(supabase, {
              stage: "consequence_fire",
              teamId: c.team_id,
              fixtureId,
              trigger: c.consequence_type,
              httpStatus: 500,
              success: false,
              threw: true,
              bodyExcerpt: (e as Error).message.slice(0, 200),
              status: "failure",
            });
            continue;
          }

          const { error } = await supabase.from("content_items").insert(item);

          // Postgres unique-violation code 23505 = idempotent no-op
          // (consequence already fired on an earlier match).
          const isDedup = error?.code === "23505";
          const consequenceStatus: "success" | "failure" | "skipped" = isDedup
            ? "skipped"
            : error
              ? "failure"
              : "success";

          await logFire(supabase, {
            stage: "consequence_fire",
            teamId: c.team_id,
            fixtureId,
            trigger: c.consequence_type,
            httpStatus: error ? (isDedup ? 200 : 500) : 200,
            success: !error,
            threw: false,
            bodyExcerpt: error?.message?.slice(0, 200) ?? null,
            status: consequenceStatus,
          });

          if (!error) {
            console.log(
              `consequence_fire success: ${c.team_id} ${c.consequence_type} (triggered by fixture ${fixtureId})`,
            );
          }
        }

        // Deterministic post_match card for the two PLAYING WC teams.
        // Uses the live FT score (accurate immediately, unlike the
        // standings table which lags the data-fetch). Tone follows the
        // post-result group situation: through/won reads upbeat; top-two
        // gone reads muted and respectful, never "enjoy it". Zero Claude.
        await writeWcResult(ctx, fc);
      } catch (e) {
        // Detector itself threw — never block the rest of the tick.
        // Phase J observability captures this as a system-level error.
        console.error(`consequence detection threw for fixture ${fixtureId}:`, e);
        await logFire(supabase, {
          stage: "consequence_fire",
          teamId: homeTeamId, // best-effort tag
          fixtureId,
          httpStatus: 500,
          success: false,
          threw: true,
          bodyExcerpt: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
        });
      }
    }
  }
}
