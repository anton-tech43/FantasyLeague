// team-page-generator/dynamic-wc.ts
// Split out of index.ts (pure move, no logic changes).

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import type { Team } from "../_shared/types.ts";
import { annotateFixtures, type ExactInfo, type GroupStanding } from "../_shared/stakes-engine.ts";
import { renderNextFixturePreview, renderOpponentDetail, renderThisWeek } from "../_shared/stakes-templates.ts";
import { collectFinishedFixtureIds, dropFinished } from "../_shared/fixture-rollover.ts";
import { preMatchVerdict, WC_FAVORITE_GAP } from "../_shared/matchup-verdict.ts";
import { loadOpponentCardInfo } from "./cards.ts";
import { COACH_OVERRIDES } from "./coach-overrides.ts";
import {
  parseUpcomingFixtures,
  resultRow,
  parseRecentResults,
  extractWcRecentForm,
  WC_LEAGUE_ID,
  getOrdinal,
  type ParsedFixture,
} from "./parsers.ts";
import { buildStandingsCard } from "./standings.ts";
import { computeWcExactInfo } from "./wc-exact.ts";

export async function updateWcDynamicFields(
  supabase: ReturnType<typeof getSupabaseClient>,
  team: Team,
) {
  const now = new Date();
  const nowIso = now.toISOString();

  // Recent standings + fixtures logs, newest-first (buildStandingsCard walks
  // them to find the first populated standings payload).
  const { data: logs } = await supabase
    .from("raw_fetch_logs")
    .select("source, data, fetched_at")
    .eq("team_id", team.id)
    .in("source", [
      "api_football_standings",
      "api_football_fixtures_next",
      "api_football_fixtures_last",
    ])
    .order("fetched_at", { ascending: false })
    .limit(30);
  const rawLogs = (logs ?? []) as Array<{ source: string; data: unknown }>;

  const { data: existing } = await supabase
    .from("team_pages")
    .select("content")
    .eq("team_id", team.id)
    .single();
  if (!existing) {
    console.log(`No team page for ${team.id}, skipping WC dynamic_only`);
    return;
  }
  const content = existing.content as Record<string, unknown>;
  const cards = (content.cards ?? {}) as Record<string, unknown>;

  // 1. Standings (group) table — deterministic, group-aware. Keep existing on null.
  const standingsCard = buildStandingsCard(rawLogs, team, nowIso);
  if (standingsCard) cards.standings = standingsCard;
  const standings = (cards.standings ?? null) as Record<string, unknown> | null;

  const entries =
    (standings?.entries as Array<Record<string, unknown>> | undefined) ?? [];
  const groupLabel = (standings?.competition_label as string) ?? "the group";

  // 2. Stakes-annotated upcoming fixtures + next_fixture + this_week.
  const group: GroupStanding[] = entries.map((e) => ({
    teamApiId: e.team_id_api_football as number,
    teamName: e.team_name as string,
    points: (e.points as number) ?? 0,
    played: (e.played as number) ?? 0,
  }));
  // Authoritative "already played" set from fixtures_last (fixture id +
  // FT/AET/PEN status), unioned across recent logs — once played, always
  // played. This is what makes the next-fixture rollover correct rather
  // than date-guessed.
  const finishedIds = collectFinishedFixtureIds(
    rawLogs.filter((l) => l.source === "api_football_fixtures_last").map((l) => l.data),
  );

  // Newest-good-wins (mirrors buildStandingsCard): a transient empty fetch
  // shouldn't blank the whole next_fixture/upcoming refresh. Walk the
  // fixtures_next logs newest-first, drop the date-past (parser) AND the
  // authoritatively-finished (dropFinished) games, and take the first log
  // that still yields a genuinely upcoming fixture. So a stale snapshot that
  // still lists a played game can't surface it as "next".
  const fxLogs = rawLogs.filter((l) => l.source === "api_football_fixtures_next");
  let upcoming: ParsedFixture[] = [];
  for (const fx of fxLogs) {
    const parsed = dropFinished(
      // WC league only: drop the post-tournament Nations League / qualifier
      // ties API-Football returns alongside the group games, so they can't
      // surface as "upcoming" (and can't be mislabeled "Group stage game"
      // when an opponent name happens to match a group rival).
      parseUpcomingFixtures(fx.data, team.api_football_id, now, WC_LEAGUE_ID),
      finishedIds,
    );
    if (parsed.length > 0) {
      upcoming = parsed;
      break;
    }
  }

  // LIVE / PLAYED awareness from match_status_state — the authoritative live
  // source. standings.played lags the result by minutes-to-hours, and
  // API-Football's fixtures_next drops a match the instant it kicks off, so a
  // naive build rolls forward to the next not-started game and mislabels it the
  // group opener. Two uses:
  //   1. Lead with a kicked-off game that fixtures_next has dropped (live, or a
  //      just-posted result not yet in fixtures_last) so the cards stay on it.
  //   2. openerPlayed: once ANY WC game has finished, the next not-started game
  //      is NOT the opener — even while standings still read played 0. Without
  //      this the "First game, everything still to play for" copy reappears in
  //      the gap between full-time and the standings refresh.
  // Best-effort; never breaks the refresh.
  let openerPlayed = false;
  try {
    const LIVE_STATUSES = new Set(["1H", "HT", "2H", "ET", "BT", "P", "SUSP", "INT", "LIVE"]);
    const FINISHED = new Set(["FT", "AET", "PEN"]);
    const { data: msRows } = await supabase
      .from("match_status_state")
      .select("fixture_id, home_team_id, away_team_id, status, kickoff_time")
      .eq("league_id", WC_LEAGUE_ID)
      .or(`home_team_id.eq.${team.id},away_team_id.eq.${team.id}`)
      .order("kickoff_time", { ascending: false });
    const rows = msRows ?? [];
    openerPlayed = rows.some((r) => FINISHED.has(String(r.status ?? "")));
    const liveRow = rows[0]; // latest by kickoff
    if (liveRow) {
      const status = String(liveRow.status ?? "");
      const fid = liveRow.fixture_id as number | undefined;
      const isLive = LIVE_STATUSES.has(status);
      const isUnrecordedFinished = FINISHED.has(status) && (fid == null || !finishedIds.has(fid));
      const alreadyListed = fid != null && upcoming.some((u) => u.fixtureId === fid);
      if ((isLive || isUnrecordedFinished) && !alreadyListed) {
        const isHome = liveRow.home_team_id === team.id;
        const oppSlug = (isHome ? liveRow.away_team_id : liveRow.home_team_id) as string;
        const { data: oppRow } = await supabase
          .from("teams")
          .select("display_name, short_name, api_football_id")
          .eq("id", oppSlug)
          .maybeSingle();
        upcoming = [
          {
            fixtureId: fid,
            date: (liveRow.kickoff_time as string) ?? now.toISOString(),
            opponentApiId: (oppRow?.api_football_id as number | undefined) ?? -1,
            opponentName: (oppRow?.display_name as string | undefined) ??
              (oppRow?.short_name as string | undefined) ?? oppSlug,
            venue: isHome ? "home" : "away",
            phase: isLive ? "live" : "just_finished",
          },
          ...upcoming,
        ];
      }
    }
  } catch (_e) {
    // best-effort: the live/played override must never break the page refresh.
  }

  // E1: recent finished results (with scores) for the in-app "last games"
  // collapsible. Same newest-good-wins walk over fixtures_last; WC league only.
  const lastLogs = rawLogs.filter((l) => l.source === "api_football_fixtures_last");
  for (const lg of lastLogs) {
    const results = parseRecentResults(lg.data, team.api_football_id, WC_LEAGUE_ID);
    if (results.length > 0) {
      cards.recent_results = results.slice(0, 3).map(resultRow);
      break;
    }
  }

  // Exact-math labels: sound points-only within-group state ("Won the group" /
  // "At worst 2nd") + a cross-group best-third verdict ("Through as a best
  // third" / in-app "Out of the tournament"). Never over-claims; GD bubbles
  // stay soft. Uses the full standings (all 12 groups) already in rawLogs.
  const groupApiIds = new Set(group.map((t) => t.teamApiId));
  const focalRemainingOpp = [...new Set(
    upcoming.filter((f) => groupApiIds.has(f.opponentApiId)).map((f) => f.opponentApiId),
  )];
  const exactInfo: ExactInfo | undefined = group.length > 0
    ? computeWcExactInfo(
      group,
      team.api_football_id,
      rawLogs.find((l) => l.source === "api_football_standings")?.data,
      focalRemainingOpp,
    )
    : undefined;

  if (group.length > 0 && upcoming.length > 0) {
    const annotated = annotateFixtures(group, team.api_football_id, upcoming, undefined, exactInfo, openerPlayed).slice(0, 8);

    const apiIdByDate = new Map(upcoming.map((f) => [f.date, f.opponentApiId]));
    cards.upcoming_fixtures = annotated.map((s) => ({
      date: s.date,
      opponent: s.opponent,
      opponent_api_id: (apiIdByDate.get(s.date) ?? -1) > 0 ? apiIdByDate.get(s.date) : undefined,
      venue: s.venue,
      importance_dots: s.importance_dots,
      importance_label: s.importance_label,
    }));

    const first = annotated[0];

    // Opponent context for the "Coming up" card + the ones_to_know card.
    // Reuses the OPPONENT's own curated card (manager + key players, with
    // photos), so it costs zero Claude and stays accurate. Keyed on the
    // opponent's API id (robust to name spelling), null for a non-WC
    // friendly opponent.
    const firstUpcoming = upcoming.find((f) => f.date === first.date) ?? upcoming[0];
    const opponentInfo = firstUpcoming?.opponentApiId
      ? await loadOpponentCardInfo(supabase, firstUpcoming.opponentApiId)
      : null;

    const stakesPreview = renderNextFixturePreview({
      teamName: team.display_name,
      opponentName: first.opponent,
      groupLabel,
      stakes: first,
    });
    // Full opponent ones-to-know (manager + each player's position + the
    // opponent's own description) so the expanded "Coming up" card carries
    // the same depth as the team's own ones-to-know, minus photos (those
    // are the 2.0.1 in-card block). Text only → no build.
    const opponentDetail = renderOpponentDetail(
      first.opponent,
      opponentInfo
        ? {
          manager: opponentInfo.manager,
          players: opponentInfo.players.map((p) => ({
            name: p.name,
            position: p.position,
            oneLiner: p.one_liner,
          })),
        }
        : null,
    );
    // B2: deterministic pre-game favorite tag from FIFA ranks (this team vs the
    // upcoming opponent). Forward-compatible field — current iOS clients ignore
    // unknown keys; the 2.0.x build renders the tag. Null (omitted) when either
    // rank is unknown.
    const vOrParts = [`id.eq.${team.id}`];
    if (firstUpcoming?.opponentApiId) vOrParts.push(`api_football_id.eq.${firstUpcoming.opponentApiId}`);
    const { data: vRows } = await supabase
      .from("teams")
      .select("id, api_football_id, strength_rank")
      .neq("entity_type", "tournament") // a country's id can be a league's (2, 3)
      .or(vOrParts.join(","));
    const myRank = (vRows?.find((r) => r.id === team.id)?.strength_rank as number | null) ?? null;
    const oppRank = firstUpcoming?.opponentApiId
      ? ((vRows?.find((r) => r.api_football_id === firstUpcoming.opponentApiId)?.strength_rank as number | null) ?? null)
      : null;
    const favorite = preMatchVerdict(myRank, oppRank, WC_FAVORITE_GAP);

    cards.next_fixture = {
      updated_at: nowIso,
      opponent: first.opponent,
      date: first.date,
      venue: first.venue,
      preview: opponentDetail ? `${stakesPreview}\n\n${opponentDetail}` : stakesPreview,
      ...(favorite ? { favorite } : {}),
    };

    // Opponent danger men in the SAME ones_to_know card, clearly the away
    // side. Forward-compatible: current clients ignore the `opponent` key
    // (Codable drops unknown fields); the 2.0.1 build renders it labeled.
    // Rebuilt every refresh, so it follows the schedule; cleared when the
    // next opponent has no page (avoids a stale block lingering).
    if (cards.ones_to_know) {
      const otk = cards.ones_to_know as Record<string, unknown>;
      if (opponentInfo && opponentInfo.players.length > 0) {
        otk.opponent = {
          team_name: opponentInfo.teamName,
          venue: first.venue,
          players: opponentInfo.players,
        };
      } else {
        delete otk.opponent;
      }
    }

    cards.this_week = renderThisWeek({
      teamName: team.display_name,
      opponentName: first.opponent,
      groupLabel,
      stakes: first,
    });
  }

  // 3. form: group position label + recent form (keep the Claude form_summary).
  const myRow = entries.find(
    (e) => (e.team_id_api_football as number) === team.api_football_id,
  );
  if (myRow) {
    const rank = myRow.rank as number;
    const standingsRaw = rawLogs.find((l) => l.source === "api_football_standings")?.data;
    const recentForm = standingsRaw
      ? extractWcRecentForm(standingsRaw, team.api_football_id)
      : null;
    cards.form = {
      ...((cards.form as Record<string, unknown>) ?? {}),
      updated_at: nowIso,
      league_position: rank,
      league_position_label: `${getOrdinal(rank)} in ${groupLabel}`,
      recent_form: recentForm ?? (cards.form as Record<string, unknown>)?.recent_form,
      form_summary: (cards.form as Record<string, unknown>)?.form_summary,
    };
  }

  // Verified coach override (API-Football coach data is stale/unusable for
  // these). Replaces name + photo + summary outright, because the existing
  // card is either the wrong coach (Sweden → Tomasson) or the <UNKNOWN>
  // placeholder. Applied every refresh so it outlives the weekly full regen.
  const coachOverride = COACH_OVERRIDES[team.id];
  if (coachOverride) {
    const prev = { ...((cards.manager as Record<string, unknown>) ?? {}) };
    // No photo in the override means the card gets none — otherwise a
    // placeholder cleared by migration 109 survives in `prev` for ever.
    if (!coachOverride.photoUrl) delete prev.photo_url;
    cards.manager = {
      ...prev,
      name: coachOverride.name,
      ...(coachOverride.photoUrl ? { photo_url: coachOverride.photoUrl } : {}),
      summary: coachOverride.summary,
      updated_at: nowIso,
    };
  }

  content.cards = cards;
  const { error } = await supabase
    .from("team_pages")
    .update({ content, updated_at: nowIso })
    .eq("team_id", team.id);
  if (error) throw new Error(`WC dynamic update failed for ${team.id}: ${error.message}`);
}
