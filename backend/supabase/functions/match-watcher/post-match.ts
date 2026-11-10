// match-watcher/post-match.ts — the full-time team_pages cards: post_match and the Matchday "After" card.

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import { type StoredGoalEvent } from "../_shared/goal-push.ts";
import { logPipelineEvent } from "../_shared/pipeline-logger.ts";
import {
  classifyFinish,
  type LastMatchState,
  pickThreeNumbers,
  renderGoals,
  renderVerdict,
  type ScorerInfo,
  type SideStats,
  sideGoals,
  trustedGoals,
} from "../_shared/last-match.ts";
import { formBefore, preKickoffTable, redKnownBy, renderSayLine, type SayContext } from "../_shared/say-lines.ts";
import { callOutcomes } from "../_shared/call-outcomes.ts";
import { type ScorerRole } from "../_shared/match-calls.ts";
import { fetchFixtureStats, toScorerRole } from "./feed.ts";

/// Merge a deterministic post_match card into a team's team_pages.content.
/// Best-effort: a missing page or write error never blocks the FT tick.
///
/// Entity-agnostic — it only ever touches one team_pages row by slug — which
/// is why it needed nothing but a rename to serve PL clubs as well as WC
/// countries. It was called writeWcPostMatch until 2026-09-23 purely because
/// the only call site was inside `if (fixtureLeagueId === WC_LEAGUE_ID)`.
///
/// A team with no team_pages row (an auto-registered cup opponent nobody
/// follows) is a silent no-op, which is the correct behaviour rather than an
/// error to handle at the call site.
export async function writeTeamPostMatch(
  supabase: ReturnType<typeof getSupabaseClient>,
  teamSlug: string,
  pm: { state: "win" | "loss" | "draw"; text: string; talking_point: string },
  ttlHours: number,
  fixtureId: number,
): Promise<void> {
  try {
    const { data: existing } = await supabase
      .from("team_pages")
      .select("content")
      .eq("team_id", teamSlug)
      .maybeSingle();
    if (!existing?.content) return;
    const content = existing.content as Record<string, unknown>;
    const cards = (content.cards ?? {}) as Record<string, unknown>;
    cards.post_match = {
      state: pm.state,
      text: pm.text,
      talking_point: pm.talking_point,
      expires_at: new Date(Date.now() + ttlHours * 60 * 60_000).toISOString(),
    };
    // One card, merged into the row as it is now (mig 141): a whole-document
    // write raced the two-hourly refresh.
    const { error } = await supabase.rpc("set_team_page_cards", {
      p_team_id: teamSlug, p_cards: { post_match: cards.post_match }, p_drop: [], p_touch: false,
    });
    // This used to log nothing at all, which is why there was no way to tell a
    // card that never wrote from a card that wrote and was later overwritten.
    await logPipelineEvent(supabase, {
      team_id: teamSlug,
      stage: "page_refresh",
      status: error ? "failure" : "success",
      target: `post_match:${teamSlug}:${fixtureId}`,
      message: error ? error.message : pm.text.slice(0, 160),
    });
  } catch (e) {
    console.error(`writeTeamPostMatch failed for ${teamSlug} (non-fatal):`, e);
  }
}

const LAST_MATCH_TTL_DAYS = 7;

/// What the "Say this now" line knows beyond the match, from rows already in
/// the database: no API call. Per side, the results before kickoff (the
/// fetcher's last /fixtures?last=10 for that club), and for both sides the
/// league positions before kickoff. Anything uncertain is left out, which only
/// switches off the situations that need it.
async function sayContexts(
  supabase: ReturnType<typeof getSupabaseClient>,
  sides: LastMatchSide[],
  fx: { fixtureId: number; kickoff: string },
  apiIdBySlug: Map<string, number>,
): Promise<Map<string, SayContext>> {
  const out = new Map<string, SayContext>(sides.map((s) => [s.slug, {}]));
  if (sides.length === 0) return out;
  const k = Date.parse(fx.kickoff);
  const iso = (ms: number) => new Date(ms).toISOString();

  // Form: the newest fetch in the 36 hours before kickoff, and only when
  // none of the club's games was in play or still to finish between that
  // fetch and this kickoff (match_status_state), so the list has no gap.
  for (const side of sides) {
    const { data: log } = await supabase.from("raw_fetch_logs").select("data, fetched_at")
      .eq("source", "api_football_fixtures_last").eq("team_id", side.slug)
      .gte("fetched_at", iso(k - 36 * 3600_000)).lt("fetched_at", fx.kickoff)
      .order("fetched_at", { ascending: false }).limit(1).maybeSingle();
    if (!log) continue;
    const { data: between } = await supabase.from("match_status_state").select("fixture_id")
      .or(`home_team_id.eq.${side.slug},away_team_id.eq.${side.slug}`)
      .gte("kickoff_time", iso(Date.parse(log.fetched_at as string) - 3 * 3600_000)).lt("kickoff_time", fx.kickoff)
      .neq("fixture_id", fx.fixtureId);
    if ((between ?? []).length > 0) continue;
    // deno-lint-ignore no-explicit-any
    out.get(side.slug)!.form = formBefore((log.data as any)?.response, side.apiId, fx.kickoff) || null;
  }

  // Table: the league positions before kickoff (preKickoffTable), from the
  // standings the fetcher logged in the 48 hours before and the league
  // results since.
  const { data: logs } = await supabase.from("raw_fetch_logs").select("data, fetched_at")
    .eq("source", "api_football_standings").eq("team_id", sides[0].slug)
    .gte("fetched_at", iso(k - 48 * 3600_000)).lt("fetched_at", fx.kickoff)
    .order("fetched_at", { ascending: false }).limit(30);
  const { data: games } = await supabase.from("match_status_state")
    .select("fixture_id, status, kickoff_time, home_team_id, away_team_id, home_goals, away_goals")
    .eq("league_id", 39).gte("kickoff_time", iso(k - 51 * 3600_000)).lt("kickoff_time", fx.kickoff)
    .neq("fixture_id", fx.fixtureId);
  const tables = preKickoffTable(
    (logs ?? []) as Array<{ fetched_at: string; data: unknown }>,
    (games ?? []).map((g) => ({
      kickoff: g.kickoff_time as string, status: g.status as string,
      home: apiIdBySlug.get(g.home_team_id as string) ?? -1, away: apiIdBySlug.get(g.away_team_id as string) ?? -1,
      hg: g.home_goals as number | null, ag: g.away_goals as number | null,
    })),
    fx.kickoff,
    sides,
  );
  for (const side of sides) {
    const t = tables?.get(side.apiId);
    if (t) out.get(side.slug)!.table = t;
  }
  return out;
}

export interface LastMatchSide {
  slug: string;
  mySide: "home" | "away";
  apiId: number;
  oppApiId: number;
  name: string;
  oppName: string;
  venue: "home" | "away";
  gf: number;
  ga: number;
  state: LastMatchState;
  fallback: string;
  talkingPoint: string;
  /// The night settled a cup tie, so the talking point (through, out, won it)
  /// outranks anything the goals could say.
  knockout: boolean;
  /// The shootout score (this side first) when one settled it, as the full-time push reads it.
  pens: { mine: number; theirs: number } | null;
}

/// The Matchday tab's "After" card, merged into team_pages.content.cards like
/// post_match. Non-fatal throughout: a failure here costs the card, never the
/// pushes around it. A team with no team_pages row is a silent no-op.
export async function writeLastMatch(
  supabase: ReturnType<typeof getSupabaseClient>,
  sides: LastMatchSide[],
  fx: { fixtureId: number; kickoff: string; competition: string | null; unusualFinish: boolean },
  ht: { home: number; away: number } | null,
  events: StoredGoalEvent[] | null | undefined,
  apiKey: string,
  snapshots: Record<string, unknown> | null | undefined,
  apiIdBySlug: Map<string, number>,
): Promise<Map<number, SideStats> | undefined> {
  let stats: Map<number, SideStats> | undefined;
  try {
    const { data: pages } = await supabase
      .from("team_pages").select("team_id, content").in("team_id", sides.map((s) => s.slug));
    if (!pages || pages.length === 0) return;
    stats = await fetchFixtureStats(fx.fixtureId, apiKey);
    const ids = [...new Set((events ?? []).map((e) => e.playerApiId).filter((id): id is number => typeof id === "number"))];
    const info = new Map<number, ScorerInfo>();
    const roles = new Map<number, ScorerRole | null>();
    if (ids.length > 0) {
      const { data } = await supabase
        .from("players").select("api_player_id, name, number, goals, stats_updated_at, known_as, position").in("api_player_id", ids);
      for (const r of data ?? []) {
        roles.set(r.api_player_id as number, toScorerRole(r.position));
        info.set(r.api_player_id as number, {
          name: r.name as string | null, number: r.number as number | null,
          goals: r.goals as number | null, statsUpdatedAt: r.stats_updated_at as string | null,
          knownAs: r.known_as as string | null,
        });
      }
    }
    const sayCtx = await sayContexts(supabase, sides, fx, apiIdBySlug)
      .catch((e) => {
        console.warn(`say line context fixture=${fx.fixtureId} failed (non-fatal):`, e instanceof Error ? e.message : String(e));
        return new Map<string, SayContext>();
      });
    for (const side of sides) {
      const page = pages.find((p) => p.team_id === side.slug);
      if (!page?.content) continue;
      const goals = sideGoals(events, side.mySide);
      const theirSide = side.mySide === "home" ? "away" : "home";
      const ctx: SayContext = {
        ...sayCtx.get(side.slug),
        seed: `${fx.fixtureId}:${side.slug}`,
        venue: side.venue,
        kickoff: fx.kickoff,
        redBy: { mine: redKnownBy(snapshots, side.mySide), theirs: redKnownBy(snapshots, theirSide) },
      };
      const v = {
        teamName: side.name, opponentName: side.oppName, state: side.state,
        teamScore: side.gf, oppScore: side.ga,
        ht: !ht ? null : side.mySide === "home" ? { mine: ht.home, theirs: ht.away } : { mine: ht.away, theirs: ht.home },
        goals, mine: stats.get(side.apiId) ?? {}, theirs: stats.get(side.oppApiId) ?? {},
        unusualFinish: fx.unusualFinish, fallback: side.fallback,
      };
      const content = page.content as Record<string, unknown>;
      const cards = (content.cards ?? {}) as Record<string, unknown>;
      cards.last_match = {
        fixture_id: fx.fixtureId,
        kickoff: fx.kickoff,
        finished_at: new Date().toISOString(),
        competition: fx.competition,
        opponent: side.oppName,
        venue: side.venue,
        team_score: side.gf,
        opp_score: side.ga,
        state: side.state,
        verdict: renderVerdict(v),
        talking_point: renderSayLine(v, side.talkingPoint, info, side.knockout, ctx),
        // A list short of the score keeps its scorers but no running score.
        goals: renderGoals(goals, side.name, side.oppName, fx.kickoff, info, trustedGoals(v).length === goals.length),
        numbers: pickThreeNumbers(v),
        // The same outcomes the live pushes resolve her picks against, so the app can mark any pick that came up.
        call_outcomes: callOutcomes({
          goals, roles, ht: v.ht, finish: classifyFinish({ ...v, pens: side.pens }),
        }),
        expires_at: new Date(Date.now() + LAST_MATCH_TTL_DAYS * 86_400_000).toISOString(),
      };
      // Written once, at full time: merged so a concurrent refresh cannot
      // erase it (mig 141).
      const { error } = await supabase.rpc("set_team_page_cards", {
        p_team_id: side.slug, p_cards: { last_match: cards.last_match }, p_drop: [], p_touch: false,
      });
      await logPipelineEvent(supabase, {
        team_id: side.slug,
        stage: "page_refresh",
        status: error ? "failure" : "success",
        target: `last_match:${side.slug}:${fx.fixtureId}`,
        message: error ? error.message : (cards.last_match as { verdict: string }).verdict.slice(0, 160),
      });
    }
  } catch (e) {
    console.error(`writeLastMatch failed for fixture ${fx.fixtureId} (non-fatal):`, e);
  }
  return stats;
}
