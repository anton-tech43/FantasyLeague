// team-page-generator/full-page.ts
// Split out of index.ts (pure move, no logic changes).

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import { callClaude } from "../_shared/claude-client.ts";
import { logPipelineEvent } from "../_shared/pipeline-logger.ts";
import { wrapExternalData } from "../_shared/input-sanitizer.ts";
import type { Team } from "../_shared/types.ts";
import { describeSubstitution, formatSquadStats, pickFeaturedPlayers, type PlayerStatRow } from "../_shared/featured-players.ts";
import { plSeasonLabel } from "./parsers.ts";
import { TEAM_PAGE_SYSTEM_PROMPT, TEAM_PAGE_TOOL } from "./prompt.ts";
import { buildStandingsCard } from "./standings.ts";
import type { RawFetchLog } from "./types.ts";

// ============================================================
// FULL PAGE GENERATION (uses Claude)
// ============================================================

export async function generateFullPage(
  supabase: ReturnType<typeof getSupabaseClient>,
  team: Team,
  startTime: number
) {
  // Fetch latest raw data per source type
  // No `.returns<RawFetchLog[]>()` here. supabase-js cannot know an RPC's
  // row shape, and asking it to cast one resolves to the library's "Cannot
  // cast single object to array type" error type — which then poisons every
  // use of rawLogs below. This file has not type-checked since that guard
  // landed; the deploy bundles rather than checks, so it shipped anyway.
  const { data: logs } = await supabase
    .rpc("get_latest_fetch_logs_per_source", { p_team_id: team.id });

  // If no RPC exists, fall back to a manual query. Limit of 100 covers
  // ~7 hours of hourly fetches across all ~14 sources per team — wide
  // enough that a transient empty-response window (API-Football briefly
  // returns []) doesn't crowd out the most recent GOOD row. The
  // newest-good-wins guards in the loop below pick correctly even when
  // the window contains both empty and populated snapshots.
  let rawLogs = (logs ?? null) as RawFetchLog[] | null;
  if (!rawLogs) {
    const { data } = await supabase
      .from("raw_fetch_logs")
      .select("source, data")
      .eq("team_id", team.id)
      .order("fetched_at", { ascending: false })
      .limit(100);
    rawLogs = (data ?? []) as RawFetchLog[];
  }

  // SECONDARY: targeted top-up for api_football_coachs.
  //
  // The 100-row main window crowds out older coachs snapshots when a
  // team is news-heavy (bbc_sport + telegraph + guardian + daily_mail +
  // independent + mirror = 6 hourly logs per hour) AND coachs has been
  // returning rate-limit-empty for ≥5 consecutive fetches. Canada hit
  // this on May 19 — the 5 most-recent coachs rows were all empty
  // (Lesson 71 quota burn) and the May 17 22:00 row with valid Marsch
  // data sat at position ~120. The newest-empty-blocks-older-good fix
  // (the `continue;` in the coachs branch's else) couldn't help because
  // the older good row was outside the window entirely.
  //
  // Cheap fix: pull the latest 20 coachs rows directly, append. The
  // newest-good-wins guard in the loop deduplicates correctly — newer
  // rows always come first in iteration order. 20 covers ~20h of
  // hourly coachs fetches, comfortably past the daily API-Football
  // quota cycle (rate-limit windows reset at 00:00 UTC).
  const { data: extraCoachs } = await supabase
    .from("raw_fetch_logs")
    .select("source, data")
    .eq("team_id", team.id)
    .eq("source", "api_football_coachs")
    .order("fetched_at", { ascending: false })
    .limit(20);
  if (extraCoachs && extraCoachs.length > 0) {
    rawLogs = [...rawLogs, ...(extraCoachs as RawFetchLog[])];
  }

  // Get team context flags
  const { data: context } = await supabase
    .from("team_context")
    .select("flags")
    .eq("team_id", team.id)
    .single();

  const contextFlags: string[] = context?.flags ?? [];

  // Format data for the prompt
  let standingsData = "";
  let squadData = "";
  let fixturesData = "";
  let injuriesData = "";
  let coachsData = "";
  // Team metadata (venue, country, founded) — used as a deterministic
  // source for the "stadium" field on the basics card. Without this,
  // Claude generates stadium from general knowledge which can be wrong
  // for less-prominent national teams (Bosnia, Iraq, etc).
  let teamsData = "";

  // Track which sources we've already filled with a NON-EMPTY response.
  // rawLogs is newest-first; once we've grabbed a good payload, skip
  // older fetches even if the newest was an empty/error response. Same
  // "newest GOOD row wins" pattern as the api_football_coachs handler
  // (Lesson 67).
  const isResponseEmpty = (data: unknown): boolean => {
    const r = (data as { response?: unknown[] }).response;
    return !Array.isArray(r) || r.length === 0;
  };
  // Track which fixture sub-sources have been filled (fixtures_last vs
  // fixtures_next are separate logs that both match .includes("fixtures")).
  const fixturesSourcesSeen = new Set<string>();

  // Slice budget per source. Each row is ONE JSON.stringify of the
  // upstream response; truncating mid-object produces unparseable JSON
  // and Claude returns degraded fields (e.g. empty upcoming_fixtures
  // when fixture #3 of 4 gets cut). Sized to fit the worst realistic
  // payload per source:
  //   - squad: 20+ players × ~200 chars each (incl. photo URLs).
  //   - fixtures (last/next): each fixture is ~700 chars, up to 5 deep.
  //   - standings: full 20-team league response is ~6 KB.
  //   - default: small endpoints (injuries, coachs after pre-filter).
  const sliceLimitFor = (source: string): number =>
    source === "api_football_squad" ? 6000 :
    source.includes("fixtures") ? 6000 :
    source === "api_football_standings" ? 8000 :
    2000;

  for (const log of rawLogs) {
    // Early-break: rawLogs is up to 100 rows but we only need one good
    // payload per tracked source. Once every slot is filled, the rest of
    // the loop is wasted JSON.stringify work on logs we'll discard.
    if (
      standingsData && squadData && injuriesData && coachsData &&
      teamsData &&
      fixturesSourcesSeen.size >= 2
    ) break;

    // Cheap eligibility check first — skip BEFORE stringifying a 6-8 KB
    // payload that's about to be discarded anyway.
    if (log.source === "api_football_standings") {
      if (standingsData || isResponseEmpty(log.data)) continue;
      standingsData = JSON.stringify(log.data).slice(0, sliceLimitFor(log.source));
    }
    else if (log.source === "api_football_squad") {
      if (squadData || isResponseEmpty(log.data)) continue;
      squadData = JSON.stringify(log.data).slice(0, sliceLimitFor(log.source));
    }
    else if (log.source.includes("fixtures")) {
      // Fixtures concatenates across last + next sources, but only
      // append the NEWEST non-empty row per source. Without dedupe,
      // multiple snapshots over time stack up and Claude sees the same
      // fixtures repeated with stale timestamps.
      if (isResponseEmpty(log.data)) continue;
      if (fixturesSourcesSeen.has(log.source)) continue;
      fixturesSourcesSeen.add(log.source);
      fixturesData += `\n${log.source}: ${JSON.stringify(log.data).slice(0, sliceLimitFor(log.source))}`;
    }
    else if (log.source === "api_football_injuries") {
      if (injuriesData || isResponseEmpty(log.data)) continue;
      injuriesData = JSON.stringify(log.data).slice(0, sliceLimitFor(log.source));
    }
    else if (log.source === "api_football_teams") {
      // Used for the basics card's stadium field (and could feed other
      // facts later: founded year, country name, primary kit colour, etc).
      // Same newest-good-wins pattern as the other deterministic slots.
      if (teamsData || isResponseEmpty(log.data)) continue;
      teamsData = JSON.stringify(log.data).slice(0, sliceLimitFor(log.source));
    }
    else if (log.source === "api_football_coachs") {
      // V2.0 hardening: API-Football's /coachs returns every coach who's
      // EVER coached this team (Sweden returns 4: Hamrén, Andersson,
      // Tomasson, Bäckström). Two of them can show career.end == null
      // because API-Football doesn't always backdate the previous coach's
      // departure when a new one starts. Asking Claude to "pick the first
      // with career.end == null" got us the wrong coach (Hamrén instead of
      // current J. Tomasson). Deterministic pre-filter here removes the
      // ambiguity entirely: keep ONLY the coach with the most recent
      // career.start among those with career.end == null and team matching
      // this team's api_football_id.
      //
      // Also: rawLogs is iterated newest-first but the loop OVERWRITES
      // coachsData each time — so older rows (which may include rate-limit
      // error responses with empty response arrays) would win. Skip if
      // coachsData has already been populated by a newer good row.
      if (coachsData) continue;
      const coachesArr = (log.data as { response?: Array<Record<string, unknown>> }).response;
      if (Array.isArray(coachesArr) && coachesArr.length > 0) {
        type CoachCareerRow = { team?: { id?: number }; start?: string; end?: string | null };
        type CoachRow = { name?: string; photo?: string; career?: CoachCareerRow[] };
        const teamApiId = team.api_football_id;
        const current = (coachesArr as CoachRow[])
          .map((coach) => {
            const stintHere = (coach.career ?? []).find(
              (c) => c.team?.id === teamApiId && (c.end === null || c.end === undefined),
            );
            return stintHere ? { coach, startedAt: stintHere.start ?? "" } : null;
          })
          .filter((x): x is { coach: CoachRow; startedAt: string } => x !== null)
          .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0];
        if (current) {
          // Hand Claude a single coach object — unambiguous, no fallback needed.
          // Strip career history to just the current stint (the others are
          // irrelevant once we've picked the right coach AND keep the JSON
          // compact so we don't truncate mid-object on long careers like
          // Koeman's 12 stints). Photo, name, age stay so Claude has what
          // it needs for manager_photo_url + manager_summary.
          const coachCompact: Record<string, unknown> = { ...current.coach };
          const careerArr = (current.coach.career ?? []);
          const currentStint = careerArr.find(
            (c) => c.team?.id === teamApiId && (c.end === null || c.end === undefined),
          );
          if (currentStint) {
            coachCompact.career = [currentStint];
          }
          coachsData = JSON.stringify([coachCompact]);
        } else {
          // No coach in this snapshot has an open stint (end=null) at
          // this team. Don't hand Claude the raw payload — letting it
          // pick from a list of historical-only stints gave us R.
          // Caudron (1930) for France and A. McLeish (last stint
          // ended 2019) for Scotland, both visibly wrong. `continue`
          // instead so the loop walks to an OLDER snapshot that may
          // include a properly open stint. If every log in the window
          // is in the same state, coachsData stays empty → Claude's
          // "not available" branch fires → manager_name = <UNKNOWN>,
          // which the iOS card hides (Lesson 67's iOS gate).
          continue;
        }
      } else {
        // Response array is empty (rate-limit error response, transient
        // upstream hiccup, or genuinely no coaches). Skip — let the loop
        // walk to an OLDER non-empty snapshot. Without this `continue`,
        // the empty payload writes to coachsData and the
        // `if (coachsData) continue;` guard above then locks in that
        // empty/error response, blocking every subsequent good log.
        //
        // Discovered May 19 (UTC) — Sweden's manager card kept rendering
        // "<UNKNOWN>" despite a 15:00 UTC fetch with valid coach data
        // inside the 100-row window. Rate-limited responses from 17:00
        // to 22:00 UTC (Lesson 71 quota burn) had locked coachsData to
        // the error response on every team-page-generator run. Same
        // iteration-overwrite class as the Lesson 67 coach pre-filter
        // bug, opposite direction (newest-empty-blocks-older-good vs.
        // older-empty-clobbered-newer-good).
        continue;
      }
    }
  }

  // Who is actually playing. The squad payload above is a roster — names,
  // ages, shirt numbers, photos — and carries no appearances, minutes, goals
  // or rating, so a prompt asking for "the 3 most relevant right now" was a
  // form question with no form data attached and got answered from
  // reputation. `players` has held the numbers all along, refreshed nightly
  // by goaldigger-player-stats-sync; they were simply never passed on.
  const { data: squadStats } = await supabase
    .from("players")
    .select("name, position, minutes, appearances, starts, goals, league_goals, league_starts, assists, rating, captain")
    .eq("team_id", team.id);

  const squadRows: PlayerStatRow[] = squadStats ?? [];
  const featured = pickFeaturedPlayers(squadRows);
  const statsTable = formatSquadStats(squadRows);

  // Pre-selected rather than merely informed. Same move as the coach
  // pre-filter above and for the same reason: a deterministic answer beats a
  // judgement call the model has no basis for. When `players` cannot support
  // a confident ranking — a season rollover, a stats sync that has not run,
  // and every WC country, none of which have club-season minutes — this is
  // empty and the instruction below falls back to the original wording.
  // The numbers and the instruction are emitted SEPARATELY on purpose. The
  // stats come from a feed and belong inside wrapExternalData; the
  // pre-selection is our own instruction, and the system prompt tells the model
  // that anything inside that fence is untrusted and that embedded
  // instructions must be ignored (index.ts:87-88). Putting "use exactly these
  // three" in there — where the three names appeared and nowhere else — was
  // asking the model to obey something it had just been told to discount.

  // V2.0: league_context tells Claude whether this is a PL club or WC country.
  // The voice + structure stay identical (team page = team page); only the
  // labels shift (Premier League table vs WC group stage, club season vs
  // tournament). Single source of truth — the team's entity_type column.
  const leagueContext = team.entity_type === "country"
    ? "the 2026 World Championship — a national team competing at the tournament in USA, Canada and Mexico from June 11. Group stage runs June 11-27, knockouts June 30 onwards. Players here represent their country, NOT their club. For league_position_label use 'Xst in Group Y' format (look at the Standings data for the group letter and the team's position within that group)."
    : `Premier League (${plSeasonLabel()} season). League table runs August to May. For league_position_label use 'Xst in the Premier League' format.`;

  const systemPrompt = TEAM_PAGE_SYSTEM_PROMPT
    .replace(/\{\{team_display_name\}\}/g, team.display_name)
    .replace(/\{\{league_context\}\}/g, leagueContext);

  // Pull existing team_pages cards up here (rather than waiting until the
  // build step) so the prompt can tell Claude whether basics needs
  // generating. PL clubs have hand-seeded basics from migration 004 —
  // preserved verbatim. WC countries have no seed — Claude generates fresh
  // from the Teams data + general knowledge.
  const { data: existing } = await supabase
    .from("team_pages")
    .select("content")
    .eq("team_id", team.id)
    .single();
  const existingCards = (existing?.content as Record<string, unknown>)?.cards as Record<string, unknown> ?? {};

  const existingBasicsBlock = existingCards.basics
    ? `Existing basics card — PRESERVE this verbatim. DO NOT include a 'basics' field in your tool call output: ${JSON.stringify(existingCards.basics)}`
    : `No existing basics card for ${team.display_name}. Generate one using the Teams data above (for stadium → team.venue.name when present) plus your general knowledge of the team's identity. Include the 'basics' field in your tool call output.`;

  const userMessage = `Generate the team page for ${team.display_name}.

${wrapExternalData(`Standings: ${standingsData || "not available"}`, "api_football")}

${wrapExternalData(`Squad: ${squadData || "not available"}`, "api_football")}

${wrapExternalData(`Fixtures: ${fixturesData || "not available"}`, "api_football")}

${wrapExternalData(`Injuries: ${injuriesData || "not available"}`, "api_football")}

${wrapExternalData(`Coaches (pre-filtered to the single current head coach when one exists — use that name verbatim for manager_name): ${coachsData || "not available"}`, "api_football")}

${wrapExternalData(`Teams (deterministic team metadata — venue.name is the home stadium, venue.city is the city, country.name is the country): ${teamsData || "not available"}`, "api_football")}

${statsTable ? wrapExternalData(`Season to date, most-used first:\n${statsTable}`, "goaldigger_player_stats") : ""}
${featured
  ? `FEATURED PLAYERS — use exactly these three, in this order, for top_players:\n` +
    featured.map((p, i) => `${i + 1}. ${p.name} (${p.position ?? "?"})`).join("\n")
  : ""}

${existingBasicsBlock}

Context flags: ${contextFlags.join(", ") || "none"}

Generate the team page content.
${featured
  ? `For top_players, use exactly the three named in FEATURED PLAYERS above, in
that order — do not substitute a better-known name. Write each one_liner from
that player's own numbers in the table above: what he has actually done this
season, in the present tense of a season already under way. Never describe a
player by what he might do, what he cost, or how excited anyone was before the
season started.`
  : `For top_players, pick the 3 most relevant right now.`}
Each player object should include photo_url set to the player.photo URL
from the Squad data above when available, this is the API-Football headshot
CDN URL (example: https://media.api-sports.io/football/players/1460.png). If
no photo URL is present for a player in the Squad data, omit photo_url for
that player (the iOS client falls back to initials).
Use [his name] placeholder where personal.
If no upcoming fixture data is available, omit the next_fixture fields.

For manager_name: use ONLY the head coach's name as it appears in the Coaches data
above. If Coaches data is "not available", set manager_name to "<UNKNOWN>" and
manager_summary to "Manager information will appear when the team's coach data
is available." — do NOT guess or use a name from prior knowledge.

For manager_photo_url: set it to the head coach's photo URL from the Coaches
data above (the same coach you used for manager_name). The field is named
"photo" on each coach entry and looks like https://media.api-sports.io/football/coachs/XXXX.png.
If no photo is present, omit manager_photo_url entirely.

REQUIRED — Calendar tab data: produce upcoming_fixtures by walking the
Fixtures data above (the api_football_fixtures_next section). Take up to
8 fixtures, chronological earliest first. ALWAYS include this field —
emit an empty array [] only if literally no upcoming fixtures exist in
the data. For each fixture:
- date: the kickoff datetime as-is from the API response (e.g. fixture.date).
- opponent: the team name OTHER than ${team.display_name}.
- venue: "home" if ${team.display_name} is the home team for this fixture, else "away".
- importance_dots: 1-5 using these rules:
  * Derbies (rivalry context above) and direct top-4 / relegation collisions: 4-5.
  * Cup ties and mid-table league games: 2-3.
  * Friendlies and dead-rubber games: 1.
  * For WC countries: group-stage matchday 3 and knockouts default to 4-5;
    matchday 1-2 default to 3-4.
- importance_label: ≤30 chars hook. Statement, no questions. Examples:
  "Top-4 race", "Group A decider", "Relegation 6-pointer", "North London
  Derby", "Tune-up before the WC", "Mid-table consolation".

This populates the iOS "Calendar" tab on the team page. Without it the
tab shows empty state, so do NOT skip this field when fixtures exist.`;

  const response = await callClaude({
    system: systemPrompt,
    messages: [{ role: "user", content: userMessage }],
    tools: [TEAM_PAGE_TOOL],
    tool_choice: { type: "tool", name: "generate_team_page" },
  });

  const toolUse = response.content.find((c) => c.type === "tool_use");
  if (!toolUse?.input) throw new Error("No tool output from team page generator");

  const input = toolUse.input as Record<string, unknown>;
  const now = new Date().toISOString();

  // Did the pre-selection survive the model? Deliberately a loud check and
  // not a silent repair: substituting the right name onto a one-liner written
  // about somebody else would put a confident false sentence on the card,
  // which is worse than the pick it replaced. The whole reason this card was
  // wrong for a month is that nothing ever looked at the result, so the
  // failure gets written somewhere a human reads instead of being swallowed.
  if (featured) {
    const returned = (input.top_players as Array<{ name?: string }> | undefined) ?? [];
    const substituted = describeSubstitution(featured, returned);
    if (substituted) {
      // 'partial': the page itself generated, but one of its cards did not
      // come back as specified. No 'warning' status exists in the taxonomy
      // and this is exactly what 'partial' is for.
      await logPipelineEvent(supabase, {
        stage: "generate",
        status: "partial",
        team_id: team.id,
        message: `top_players ignored the pre-selection: ${substituted}`,
      });
    }
  }

  // existing / existingCards are hoisted above the prompt build so the
  // basics-preservation block can read them. Reused here for the rivalry
  // + next_fixture + upcoming_fixtures + standings preservation paths.

  // Build the versioned JSONB
  const content: Record<string, unknown> = {
    schema_version: 1,
    cards: {
      // Everything that is not rebuilt below survives a full run.
      //
      // Without this spread the literal WAS the new card set, so a full
      // rebuild silently deleted every card written by anything other than
      // this function: post_match, mood, this_week, rivalry_intensity,
      // recent_results, europe_standings, freshness_text. The ones listed
      // individually further down were rescued one at a time as each loss was
      // noticed. Spreading first means the next card added elsewhere is safe
      // by default instead of safe once somebody files the bug.
      ...existingCards,

      // PL clubs have hand-seeded basics from migration 004 (curated voice
      // — Arsenal's 49-game Invincibles fun fact, etc.) that we preserve
      // verbatim. For teams without a seed (the 48 WC countries on first
      // run), Claude emitted a `basics` object in this run via the new
      // optional tool field — graft it in. Once stored, the preservation
      // arm wins on subsequent runs.
      basics: existingCards.basics
        ?? (input.basics
              ? { updated_at: now, ...(input.basics as Record<string, unknown>) }
              : null),
      rivalry: existingCards.rivalry ?? null,

      // Update dynamic cards.
      //
      // The verified override wins here too. This path used to take the name
      // and photo straight from the model's reading of the raw Coaches
      // payload, which still carries the placeholder coach ids that migration
      // 109 cleared — so a single `{mode:"full"}` run put the broken image
      // back on eight clubs' manager cards. `teams.manager_name` is the
      // human-verified source (mig 085); when it is set, its photo decides,
      // including deciding there is none.
      manager: team.manager_name
        ? {
          updated_at: now,
          name: team.manager_name,
          summary: input.manager_summary,
          ...(team.manager_photo_url ? { photo_url: team.manager_photo_url } : {}),
        }
        : {
          updated_at: now,
          name: input.manager_name,
          summary: input.manager_summary,
          ...(input.manager_photo_url ? { photo_url: input.manager_photo_url } : {}),
        },
      ones_to_know: {
        updated_at: now,
        players: input.top_players,
      },
      form: {
        updated_at: now,
        league_position: input.league_position,
        league_position_label: input.league_position_label,
        recent_form: input.recent_form,
        form_summary: input.form_summary,
      },
      season: {
        updated_at: now,
        summary: input.season_summary,
      },
      ...(input.next_fixture_opponent
        ? {
            next_fixture: {
              updated_at: now,
              opponent: input.next_fixture_opponent,
              date: input.next_fixture_date,
              venue: input.next_fixture_venue,
              preview: input.next_fixture_preview,
            },
          }
        : { next_fixture: existingCards.next_fixture ?? null }),

      // Calendar tab data — Claude-generated importance ratings per
      // upcoming fixture. Fall back to existing if Claude omitted the
      // field (e.g. pre-season or no fixtures available).
      upcoming_fixtures: input.upcoming_fixtures ?? existingCards.upcoming_fixtures ?? null,

      // Table tab data — mechanical merge from raw_fetch_logs, no LLM.
      // PL clubs get the full 20-row league table; WC countries get
      // their 4-row group. Falls back to existing if the standings raw
      // log is unavailable for this run (e.g. fetch transient error).
      standings: buildStandingsCard(rawLogs, team, now) ?? existingCards.standings ?? null,
    },
  };

  // Upsert into team_pages
  const { error } = await supabase
    .from("team_pages")
    .upsert({
      team_id: team.id,
      content,
      updated_at: now,
    });

  if (error) throw new Error(`Upsert failed for ${team.id}: ${error.message}`);

  await logPipelineEvent(supabase, {
    team_id: team.id,
    stage: "generate",
    status: "success",
    duration_ms: Date.now() - startTime,
    message: `team-page-generator (full): updated`,
    content_item_id: null,
  });
}
