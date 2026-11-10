// team-page-generator/dynamic-club.ts
// Split out of index.ts (pure move, no logic changes).

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import type { Team } from "../_shared/types.ts";
import { competitionName, competitionProse, COVERED_CUP_LEAGUES, roundLabel } from "../_shared/league-helpers.ts";
import { type ClubPreMatchContext, renderClubPreMatch, renderClubThisWeek } from "../_shared/stakes-templates.ts";
import { buildUpcomingFixtures, collectFinishedFixtureIds } from "../_shared/fixture-rollover.ts";
import { knockoutOutcome } from "../_shared/goal-push.ts";
import { clubPreMatchVerdict, verdictSide } from "../_shared/matchup-verdict.ts";
import { injuryList } from "../_shared/featured-players.ts";
import { loadOpponentCardInfo, loadMatchupCard } from "./cards.ts";
import { preMatchSay } from "./pre-say.ts";
import { updateWcDynamicFields } from "./dynamic-wc.ts";
import {
  resultRow,
  parseRecentResults,
  extractLeaguePosition,
  extractRecentForm,
  extractNextFixture,
  getOrdinal,
} from "./parsers.ts";
import { buildStandingsCard, TOURNAMENT_SLUG, detectEuropeanCompetition, recentEuropeanCompetition } from "./standings.ts";
import type { RawFetchLog } from "./types.ts";

// ============================================================
// DYNAMIC-ONLY UPDATE (no Claude, just structured data)
// ============================================================

/// Current head coach from api_football_coachs snapshots (newest first): the
/// coach with an OPEN stint (career.end == null) at this club; when the feed
/// lists several (Chelsea in Sept 2026 had three), the latest start wins.
/// Walks to older snapshots when the newest is a rate-limit empty response.
function pickCurrentCoach(
  snapshots: unknown[],
  teamApiId: number,
): { name: string; photo: string | null } | null {
  for (const snap of snapshots) {
    const response = (snap as { response?: Array<Record<string, unknown>> })?.response;
    if (!Array.isArray(response) || response.length === 0) continue;
    let best: { name: string; photo: string | null; start: string } | null = null;
    for (const coach of response) {
      const career = (coach.career as Array<Record<string, unknown>> | undefined) ?? [];
      for (const c of career) {
        const t = c.team as Record<string, unknown> | undefined;
        if ((t?.id as number) !== teamApiId || c.end != null) continue;
        const start = (c.start as string | null) ?? "";
        if (!best || start > best.start) {
          best = { name: coach.name as string, photo: (coach.photo as string | null) ?? null, start };
        }
      }
    }
    if (best) return { name: best.name, photo: best.photo };
  }
  return null;
}

export async function updateDynamicFields(
  supabase: ReturnType<typeof getSupabaseClient>,
  team: Team
) {
  // WC countries get a fully DETERMINISTIC dynamic refresh (group table,
  // stakes-annotated fixtures, next-fixture, this-week, group position) —
  // zero Claude calls. This is the cheap path data-fetcher triggers every
  // 2h, so WC pages stay fresh during the tournament. The expensive Claude
  // "full" path (manager/players/season summaries) stays on the weekly
  // team-page-refresh cron only. (Previously countries bailed out of this
  // path and rode the paid weekly regen, which left fixtures/standings up
  // to ~8 days stale — see docs/archive/WC_GROUP_STAGE_DESIGN.md.)
  if (team.entity_type === "country") {
    await updateWcDynamicFields(supabase, team);
    return;
  }

  // Fetch latest standings (a few rows: buildStandingsCard walks past the
  // occasional empty payload during API-Football's nightly cache refresh).
  const { data: standingsLogs } = await supabase
    .from("raw_fetch_logs")
    .select("source, data")
    .eq("team_id", team.id)
    .eq("source", "api_football_standings")
    .order("fetched_at", { ascending: false })
    .limit(5);
  const standingsLog = (standingsLogs ?? []).find((l) => {
    const r = (l.data as { response?: unknown[] })?.response;
    return Array.isArray(r) && r.length > 0;
  }) ?? null;

  // Latest coachs snapshot → current head coach (open stint at this club,
  // latest start wins). Audit 2026-09: manager cards still named last
  // season's coaches (Iraola at Bournemouth, Marco Silva at Fulham) four
  // months after the change, because only the paid "full" path ever
  // rewrote them. Name + photo are data; the prose is the routine's job.
  const { data: coachLogs } = await supabase
    .from("raw_fetch_logs")
    .select("data")
    .eq("team_id", team.id)
    .eq("source", "api_football_coachs")
    .order("fetched_at", { ascending: false })
    .limit(5);
  const currentCoach = pickCurrentCoach(
    (coachLogs ?? []).map((l) => l.data),
    team.api_football_id,
  );

  // Fetch latest fixtures_next. Newest-GOOD-wins, like the standings above:
  // one empty payload from API-Football's nightly cache refresh used to blank
  // the next fixture, the calendar and (via detectEuropeanCompetition) the
  // whole europe_standings card for two hours. `.limit(1).single()` had no way
  // to walk past it.
  const { data: fixturesLogs } = await supabase
    .from("raw_fetch_logs")
    .select("data")
    .eq("team_id", team.id)
    .eq("source", "api_football_fixtures_next")
    .order("fetched_at", { ascending: false })
    .limit(5);
  const fixturesLog = (fixturesLogs ?? []).find((l) => {
    const r = (l.data as { response?: unknown[] })?.response;
    return Array.isArray(r) && r.length > 0;
  }) ?? null;

  // Recent results, for three things: the authoritative played-fixture set the
  // calendar filters against, the recent_results card ("Show last games", which
  // was WC-only), and whether the club has played in Europe lately.
  const { data: lastLogs } = await supabase
    .from("raw_fetch_logs")
    .select("data")
    .eq("team_id", team.id)
    .eq("source", "api_football_fixtures_last")
    .order("fetched_at", { ascending: false })
    .limit(5);
  const lastPayloads = (lastLogs ?? []).map((l) => l.data);
  const finishedIds = collectFinishedFixtureIds(lastPayloads);

  const now = new Date().toISOString();

  // Get existing page
  const { data: existing } = await supabase
    .from("team_pages")
    .select("content")
    .eq("team_id", team.id)
    .single();

  if (!existing) {
    // No team page yet — dynamic_only can't create from scratch
    console.log(`No team page for ${team.id}, skipping dynamic_only`);
    return;
  }

  const content = existing.content as Record<string, unknown>;
  const cards = (content.cards ?? {}) as Record<string, unknown>;
  const originalCardKeys = Object.keys(cards);

  // Parse standings data
  if (standingsLog?.data) {
    const standings = standingsLog.data as Record<string, unknown>;
    // Filter the league-wide standings response by this team's API-Football
    // id. The helpers used to take standingsArr[0] which was always the
    // league leader — see findTeamStandingsEntry.
    const rank = extractLeaguePosition(standings, team.api_football_id);
    const form = extractRecentForm(standings, team.api_football_id);

    if (rank) {
      const ordinal = getOrdinal(rank);
      cards.form = {
        ...(cards.form as Record<string, unknown> ?? {}),
        updated_at: now,
        league_position: rank,
        league_position_label: `${ordinal} in the Premier League`,
        recent_form: form ?? (cards.form as Record<string, unknown>)?.recent_form,
        // Keep existing form_summary (requires Claude to regenerate)
        form_summary: (cards.form as Record<string, unknown>)?.form_summary,
      };
    }
    // Full 20-row table for the iOS Table tab. Until Sept 2026 only the WC
    // path refreshed this card; PL pages showed May's table all summer.
    const standingsCard = buildStandingsCard(
      (standingsLogs ?? []) as RawFetchLog[],
      team,
      now,
    );
    if (standingsCard) cards.standings = standingsCard;

    // The European league-phase table, for a club that is in one. Which
    // competition is derived from the club's own fixture feed, so it appears
    // in September and disappears the moment they are knocked out — the same
    // rule as the polling (migration 094): never stored, always derived.
    //
    // A fixture in the feed is not the only proof they are still in it. The
    // feed reaches about five weeks; the gap between the league phase and the
    // knockouts is longer, so a club sat in the round-of-16 draw lost its table
    // mid-competition. Having PLAYED in the competition in the last 60 days
    // says the same thing and covers the gap.
    const europeLeagueId = detectEuropeanCompetition(fixturesLog?.data) ??
      recentEuropeanCompetition(lastPayloads, new Date(now));
    if (europeLeagueId) {
      const { data: euroLogs } = await supabase
        .from("raw_fetch_logs")
        .select("source, data")
        .eq("team_id", TOURNAMENT_SLUG[europeLeagueId])
        .eq("source", "api_football_standings")
        .order("fetched_at", { ascending: false })
        .limit(5);
      const euroCard = buildStandingsCard(
        (euroLogs ?? []) as RawFetchLog[],
        team,
        now,
        competitionName(europeLeagueId),
      );
      // A league phase before its first round is 36 clubs on zero points in
      // alphabetical order. That is not a table, it is a list that looks like
      // a bug, so hold it back until somebody has played.
      const euroPlayed = ((euroCard?.entries as Array<Record<string, unknown>> | undefined) ?? [])
        .some((e) => ((e.played as number) ?? 0) > 0);
      if (euroCard && euroPlayed) cards.europe_standings = euroCard;
      else delete cards.europe_standings;
    } else {
      // Out of Europe, or never in it. Leaving last season's table on the page
      // is the exact failure the Champions League work was cleaning up.
      delete cards.europe_standings;
    }
  }

  // teams.manager_name (mig 085) is a human-verified override and always wins:
  // API-Football's /coachs feed omits several current managers entirely and
  // lists assistants with open stints, so the pick below is only a fallback.
  // Keep it in step with the `stale-data-audit` skill after every window.
  const coach = team.manager_name
    ? { name: team.manager_name, photo: team.manager_photo_url ?? null }
    : currentCoach;

  if (coach) {
    const prev = { ...((cards.manager ?? {}) as Record<string, unknown>) };
    const changed = prev.name !== coach.name;
    // The verified override owns the photo as well as the name. Without this
    // delete the spread below carries the previous photo_url forward for ever,
    // so a headshot we deliberately removed (mig 109: the CDN answers 200 with
    // a placeholder image, never a 404) reappears on the next refresh.
    if (team.manager_name && !coach.photo) delete prev.photo_url;
    cards.manager = {
      ...prev,
      updated_at: now,
      name: coach.name,
      ...(coach.photo ? { photo_url: coach.photo } : {}),
      // A new manager makes the old prose wrong (it described the last one).
      // Blank it rather than show it; the gd-team-page routine writes fresh
      // prose and clears summary_stale. iOS keeps showing the card (name only).
      ...(changed ? { summary: "", question: null, summary_stale: true } : {}),
    };
  }

  // ── Pre game talk ────────────────────────────────────────────────────────
  // Everything a club's Coming-up card can know without an LLM: competition
  // and round, home or away, both league positions and the points between
  // them, each side's recent form, who is favoured, and for a cup tie what a
  // win wins. Written on every 2-hourly refresh, so it cannot name the wrong
  // opponent. Before this, a club's only pre-match sentence was the Monday
  // routine's, carried forward verbatim: on 2026-09-08 Sunderland's card said
  // "Arsenal" above a sentence about a League Cup tie with Hull City.
  if (fixturesLog?.data) {
    const nextFixture = extractNextFixture(
      fixturesLog.data,
      team.api_football_id,
      new Date(now),
      finishedIds,
    );
    if (nextFixture) {
      const prev = (cards.next_fixture ?? {}) as Record<string, unknown>;
      type Row = Record<string, unknown>;
      const leagueTable =
        ((cards.standings as Record<string, unknown> | undefined)?.entries ?? []) as Row[];
      // A European night is judged on the competition's own table, not the
      // domestic one: Arsenal at Napoli is "9th against 14th in the league
      // phase", and Napoli is in no Premier League table at all. Only once
      // both have actually played in it — before round one the table is 36
      // clubs on zero points in alphabetical order, and a favourite drawn from
      // that would be a favourite drawn from the alphabet.
      const isEuropean = nextFixture.league_id !== undefined &&
        [2, 3, 848].includes(nextFixture.league_id);
      const euroTable =
        ((cards.europe_standings as Record<string, unknown> | undefined)?.entries ?? []) as Row[];
      const findIn = (rows: Row[], apiId: number | undefined) =>
        apiId == null ? undefined : rows.find((e) => e.team_id_api_football === apiId);
      const euroMine = isEuropean ? findIn(euroTable, team.api_football_id) : undefined;
      const euroOpp = isEuropean ? findIn(euroTable, nextFixture.opponent_api_id) : undefined;
      const useEuro = euroMine !== undefined && euroOpp !== undefined &&
        ((euroMine.played as number) ?? 0) > 0 && ((euroOpp.played as number) ?? 0) > 0;
      const table = useEuro ? euroTable : leagueTable;
      const rowFor = (apiId: number | undefined) => findIn(table, apiId);
      const myRow = rowFor(team.api_football_id);
      const oppRow = rowFor(nextFixture.opponent_api_id);
      // Never compare a league position with a cup opponent's: the domestic
      // table only counts for a domestic fixture, the European one for Europe.
      // And only once both have played in it: an opening-day table is clubs on
      // zero points in alphabetical order (bug hunt 2026-10-27).
      // Nor a finished season's: from June until the new table exists,
      // cards.standings is still May's, and "1st against 3rd" would be about
      // last season. A league table is complete when everyone has played
      // everyone twice.
      const seasonOver = !useEuro && leagueTable.length > 1 &&
        leagueTable.every((e) => ((e.played as number) ?? 0) >= (leagueTable.length - 1) * 2);
      const bothInTable = myRow !== undefined && oppRow !== undefined &&
        ((myRow.played as number) ?? 0) > 0 && ((oppRow.played as number) ?? 0) > 0 &&
        !seasonOver && (useEuro || !isEuropean);

      // Rank: the league position when BOTH clubs are in the same table, which
      // is a number she can go and check on the Table tab. A cup opponent from
      // outside the division has no comparable one, so fall back to
      // teams.strength_rank only when both sides have it, and otherwise show no
      // chip at all. Guessing a favourite is worse than not naming one.
      let myRank = bothInTable ? (myRow!.rank as number) : null;
      let oppRank = bothInTable ? (oppRow!.rank as number) : null;
      if (!bothInTable && nextFixture.opponent_api_id) {
        const { data: rankRows } = await supabase
          .from("teams")
          .select("id, api_football_id, strength_rank")
          .neq("entity_type", "tournament") // 45 is Everton AND the FA Cup row
          .or(`id.eq.${team.id},api_football_id.eq.${nextFixture.opponent_api_id}`);
        const mine = rankRows?.find((r) => r.id === team.id)?.strength_rank as number | null;
        const theirs = rankRows?.find((r) =>
          r.api_football_id === nextFixture.opponent_api_id
        )?.strength_rank as number | null;
        myRank = mine ?? null;
        oppRank = theirs ?? null;
      }
      // Position AND points: five places in September can be one goal of
      // goal difference, and the card must not call a favourite a sentence
      // after saying "a point between them".
      const favorite = clubPreMatchVerdict(
        myRank,
        oppRank,
        bothInTable ? (myRow!.points as number) : null,
        bothInTable ? (oppRow!.points as number) : null,
      );

      // The opponent as the app names them elsewhere, when they are one of
      // ours: "Brentford are away at Bournemouth" on one page and "AFC
      // Bournemouth are at home to Brentford" on the other is two names for
      // one club. Also the source of "their ones to watch" below.
      const opponentInfo = nextFixture.opponent_api_id
        ? await loadOpponentCardInfo(supabase, nextFixture.opponent_api_id)
        : null;

      // The matchup card, from the same fixture the ones_to_know opponent came
      // from, so the whole card describes one game and cannot disagree with
      // itself. Nothing is rebuilt from a different opponent's data.
      if (nextFixture.fixture_id != null) {
        const matchup = await loadMatchupCard(
          supabase,
          team,
          nextFixture.fixture_id,
          opponentInfo?.teamName ?? nextFixture.opponent,
          opponentInfo?.teamId ?? null,
          now,
        );
        if (matchup) cards.matchup = favorite ? { ...matchup, favourite: verdictSide(favorite) } : matchup;
      }
      const standingsData = standingsLog?.data as Record<string, unknown> | undefined;
      const preMatchCtx: ClubPreMatchContext = {
        teamName: team.display_name,
        opponentName: opponentInfo?.teamName ?? nextFixture.opponent,
        venue: nextFixture.venue === "away" ? "away" : "home",
        competition: nextFixture.league_id !== undefined
          ? competitionProse(nextFixture.league_id)
          : undefined,
        round: roundLabel(nextFixture.round, nextFixture.league_id),
        tableLabel: useEuro
          ? "in the league phase"
          : nextFixture.league_id !== undefined && nextFixture.league_id !== 39
          ? "in the league"
          : undefined,
        myPosition: bothInTable ? (myRow!.rank as number) : null,
        oppPosition: bothInTable ? (oppRow!.rank as number) : null,
        myPoints: bothInTable ? (myRow!.points as number) : null,
        oppPoints: bothInTable ? (oppRow!.points as number) : null,
        myForm: standingsData ? extractRecentForm(standingsData, team.api_football_id) : null,
        oppForm: standingsData && nextFixture.opponent_api_id
          ? extractRecentForm(standingsData, nextFixture.opponent_api_id)
          : null,
        favorite,
        // What a win wins, for a covered cup tie. Empty for the league and for
        // a European league phase, where nothing is settled on the night.
        knockoutLine: nextFixture.league_id !== undefined &&
            COVERED_CUP_LEAGUES.includes(nextFixture.league_id)
          ? knockoutOutcome(nextFixture.league_id, nextFixture.round, true)
          : null,
      };
      const talk = renderClubPreMatch(preMatchCtx);

      // The Monday routine's colour sentence rides along ONLY while it is
      // about this fixture. It used to be `preview` itself, so it survived the
      // game it described by up to six days.
      const colour = ((prev.preview_colour as string | undefined) ?? "").trim();
      const colourFixtureId = prev.preview_fixture_id as number | undefined;
      const keepColour = colour.length > 0 && colourFixtureId != null &&
        nextFixture.fixture_id != null && colourFixtureId === nextFixture.fixture_id;

      cards.next_fixture = {
        updated_at: now,
        ...nextFixture,
        preview: keepColour ? `${talk.preview}\n\n${colour}` : talk.preview,
        talking_point: await preMatchSay(supabase, { team, fixture: nextFixture, cards, preMatch: preMatchCtx, useEuro, lastPayloads, opponentTeamId: opponentInfo?.teamId, opponentShort: opponentInfo?.shortName, fallback: talk.talking_point }),
        ...(favorite ? { favorite } : {}),
        ...(keepColour ? { preview_colour: colour, preview_fixture_id: colourFixtureId } : {}),
      };

      cards.this_week = renderClubThisWeek(preMatchCtx);

      // "Their ones to watch" from the OPPONENT's own curated page (loaded
      // above). Zero Claude, always in step with the schedule, and omitted for
      // a cup opponent we have no page for.
      if (cards.ones_to_know) {
        const otk = cards.ones_to_know as Record<string, unknown>;
        if (opponentInfo && opponentInfo.players.length > 0) {
          otk.opponent = {
            team_name: opponentInfo.teamName,
            venue: nextFixture.venue,
            players: opponentInfo.players,
          };
        } else {
          delete otk.opponent;
        }
      }
    }

    // Expire the matchup exactly as the Monday colour sentence is expired
    // above: the moment it is about a fixture that is no longer the next one.
    // A card naming last week's opponent is the failure this must not have,
    // and unlike the colour it is a whole card, so it goes rather than being
    // held back. Only inside this block — an empty fixtures payload (which
    // API-Football serves for a few minutes during its nightly cache refresh)
    // reaches neither this nor the rebuild above.
    const staleMatchup = (cards.matchup as Record<string, unknown> | undefined)?.fixture_id;
    if (staleMatchup != null && staleMatchup !== nextFixture?.fixture_id) {
      delete cards.matchup;
    }

    // The league table on the page is the list of top-flight clubs, so an FA
    // Cup third-round tie against one of them gets its third dot.
    const topFlightApiIds = new Set(
      (((cards.standings as Record<string, unknown> | undefined)?.entries ?? []) as Array<Record<string, unknown>>)
        .map((e) => e.team_id_api_football as number | undefined)
        .filter((id): id is number => typeof id === "number"),
    );
    const upcoming = buildUpcomingFixtures(
      fixturesLog.data,
      team.api_football_id,
      new Date(now),
      cards.upcoming_fixtures as Array<Record<string, unknown>> | undefined,
      finishedIds,
      topFlightApiIds,
    );
    if (upcoming) cards.upcoming_fixtures = upcoming;
  }

  // recent_results: the Calendar tab's "Show last games" row was WC-only, so a
  // PL user tapped it and got nothing. Newest-good-wins over the same logs.
  for (const payload of lastPayloads) {
    const results = parseRecentResults(payload, team.api_football_id);
    if (results.length > 0) {
      cards.recent_results = results.slice(0, 3).map(resultRow);
      // The last three per competition, for "How they've been" before a
      // game in that competition: Premier League form before a league game,
      // Champions League results before a Champions League night (Anton,
      // 2026-10-28). Keyed by league id; fixtures_last is last=10 for this.
      const byComp: Record<string, unknown[]> = {};
      for (const r of results) {
        if (r.leagueId == null) continue;
        const k = String(r.leagueId);
        if ((byComp[k] ??= []).length < 3) {
          byComp[k].push(resultRow(r));
        }
      }
      cards.recent_by_competition = byComp;
      break;
    }
  }

  // cards.injuries: who is out of the latest fixture, [{name, reason}]
  // (injuryList; the app's "Out" label and My Turn read it). The newest
  // non-empty snapshot; none readable leaves the card as it was. Ones to know
  // no longer benches anyone (2026-11-01): a man parked in `out` by the old
  // benchInjured goes back into `players`.
  const { data: injLogs } = await supabase
    .from("raw_fetch_logs")
    .select("data")
    .eq("team_id", team.id)
    .eq("source", "api_football_injuries")
    .order("fetched_at", { ascending: false })
    .limit(5);
  const injRows = (injLogs ?? []).map((l) => (l.data as { response?: unknown[] })?.response)
    .find((r) => Array.isArray(r) && r.length > 0) as Array<Record<string, any>> | undefined;
  // A clean empty answer (no errors) means nobody is out; a rate-limited or
  // failed fetch is stored with errors and changes nothing.
  const cleanEmpty = (injLogs ?? []).some((l) => {
    const d = l.data as { response?: unknown; errors?: unknown } | null;
    const errs = d?.errors;
    return Array.isArray(d?.response) && (errs == null || (Array.isArray(errs) ? errs.length === 0 : Object.keys(errs as object).length === 0));
  });
  if (injRows) {
    const { data: squad } = await supabase.from("players").select("api_player_id, name").eq("team_id", team.id);
    cards.injuries = injuryList(injRows, (squad ?? []) as Array<{ api_player_id: number | null; name: string }>);
  } else if (cleanEmpty) {
    cards.injuries = [];
  }
  const otk = cards.ones_to_know as Record<string, unknown> | undefined;
  if (otk && Array.isArray(otk.out)) {
    const { out, ...rest } = otk;
    cards.ones_to_know = { ...rest, players: [...((otk.players as unknown[]) ?? []), ...(out as unknown[])] };
  }

  // Cards, not the document (mig 141). match-watcher writes post_match and
  // last_match at full time; this refresh read the row before that and
  // would have saved its stale copy over them. So those two are never
  // written here, and a card this run removed is dropped explicitly.
  const MATCH_OWNED = ["post_match", "last_match"];
  const mine = Object.fromEntries(Object.entries(cards).filter(([k]) => !MATCH_OWNED.includes(k)));
  const dropped = originalCardKeys.filter((k) => !(k in cards) && !MATCH_OWNED.includes(k));
  const { error } = await supabase.rpc("set_team_page_cards", {
    p_team_id: team.id, p_cards: mine, p_drop: dropped, p_touch: true,
  });

  if (error) throw new Error(`Dynamic update failed for ${team.id}: ${error.message}`);
}
