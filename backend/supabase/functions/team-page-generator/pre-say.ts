// team-page-generator/pre-say.ts
// The inputs to the "Say this before:" line (next_fixture.talking_point), read
// from what the dynamic_only refresh already holds. The line itself is
// _shared/pre-say-lines.ts. No model call: one small read of the opponent's
// players, and a failure there only drops the scorer situation.

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import type { Team } from "../_shared/types.ts";
import { sameName } from "../_shared/featured-players.ts";
import { spokenName } from "../_shared/last-match.ts";
import { type PreSayContext, type PreSayRow, renderPreSayLine } from "../_shared/pre-say-lines.ts";
import { type ClubPreMatchContext, knockoutTarget, renderClubPreMatch } from "../_shared/stakes-templates.ts";
import { parseRecentResults } from "./parsers.ts";

type Row = Record<string, unknown>;

export interface PreSayInput {
  team: Pick<Team, "id" | "api_football_id"> & { short_name?: string | null };
  /// extractNextFixture's result.
  fixture: { opponent: string; date: string; venue: string; fixture_id?: number; opponent_api_id?: number; league_id?: number };
  /// The page's cards as this run has them (standings, matchup, rivalry).
  cards: Record<string, unknown>;
  /// What renderClubPreMatch was given: names, positions, form, the stake.
  preMatch: ClubPreMatchContext;
  /// The European league-phase table was used rather than the league's.
  useEuro: boolean;
  /// raw_fetch_logs `api_football_fixtures_last` payloads, newest first.
  lastPayloads: unknown[];
  scorer: PreSayContext["scorer"];
  /// teams.short_name of the opponent when it is one of ours; a feed name (a
  /// club outside our twenty) is used as it comes. One form per line.
  opponentShort?: string | null;
}

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/\b(afc|fc)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/// Pure: the page's own facts, shaped for pickPreSay.
export function buildPreSayContext(a: PreSayInput): PreSayContext {
  const { fixture: f, cards, preMatch: p } = a;
  const league = f.league_id === 39;

  // Both rows, from the table the page itself used (the position fields are
  // set only when both clubs are in it and have played).
  const entries = ((cards[a.useEuro ? "europe_standings" : "standings"] as Row | undefined)?.entries ?? []) as Row[];
  const rowOf = (id: number | undefined): PreSayRow | null => {
    const e = id == null ? undefined : entries.find((x) => x.team_id_api_football === id);
    return e && typeof e.rank === "number" && typeof e.points === "number" && typeof e.played === "number"
      ? { rank: e.rank, points: e.points, played: e.played }
      : null;
  };
  const mine = p.myPosition != null && p.oppPosition != null ? rowOf(a.team.api_football_id) : null;
  const theirs = mine ? rowOf(f.opponent_api_id) : null;

  // Meetings from our side, for this fixture only. The feed names the clubs
  // the way it names the fixture's opponent, so the side that is not that name
  // is ours; a meeting where neither matches is left out.
  const matchup = cards.matchup as Row | undefined;
  const meetings = matchup?.fixture_id != null && matchup.fixture_id === f.fixture_id && Array.isArray(matchup.h2h)
    ? (matchup.h2h as Row[]).flatMap((m) => {
      const score = String(m.score ?? "").match(/^(\d+)-(\d+)$/);
      const oppHome = norm(m.home) === norm(f.opponent), oppAway = norm(m.away) === norm(f.opponent);
      if (!score || oppHome === oppAway || typeof m.date !== "string") return [];
      const [h, aw] = [Number(score[1]), Number(score[2])];
      return [{ date: m.date, mine: oppHome ? aw : h, theirs: oppHome ? h : aw, home: !oppHome }];
    })
    : [];

  const parsed = a.lastPayloads.map((l) => parseRecentResults(l, a.team.api_football_id)).find((r) => r.length > 0) ?? [];
  const rival = norm((cards.rivalry as Row | undefined)?.rival);

  return {
    seed: `${f.fixture_id ?? f.date}:${a.team.id}`,
    team: a.team.short_name || p.teamName, opp: a.opponentShort || p.opponentName, venue: f.venue === "away" ? "away" : "home",
    kickoff: f.date, league, euro: a.useEuro,
    table: mine && theirs ? { mine, theirs, size: entries.length } : null,
    myForm: p.myForm, oppForm: p.oppForm,
    h2h: meetings,
    results: parsed.map((r) => ({ venue: r.venue, result: r.result, scored: r.teamScore, conceded: r.oppScore })),
    derby: rival !== "" && (rival === norm(p.opponentName) || rival === norm(f.opponent)),
    scorer: a.scorer,
    target: knockoutTarget(p.knockoutLine),
    trophy: (p.knockoutLine ?? "").trim().endsWith(" winners."),
  };
}

/// On the club page's injury list, by any name we hold for him (the list has
/// the players-table name, she may say another one).
export function isInjured(names: Array<string | null>, injuries: unknown): boolean {
  return Array.isArray(injuries) && injuries.some((i) => names.some((n) => !!n && sameName(n, String((i as Row)?.name ?? ""))));
}

/// The opponent's leading league scorer, by the name she would say, or null
/// when he is injured: "watch McBurnie" about a man who is out. The
/// season tally is as of the nightly player sync, so it can be a goal behind
/// after the opponent's last game.
// ponytail: no check that the sync ran after their last match; upgrade is
// comparing players.stats_updated_at with their last kickoff.
async function leadingScorer(
  supabase: ReturnType<typeof getSupabaseClient>,
  opponentTeamId: string,
): Promise<PreSayContext["scorer"]> {
  try {
    const { data } = await supabase.from("players")
      .select("api_player_id, name, known_as, league_goals")
      .eq("team_id", opponentTeamId).gt("minutes", 0).gt("league_goals", 0)
      .order("league_goals", { ascending: false }).order("minutes", { ascending: true }).order("api_player_id").limit(1);
    const r = data?.[0];
    if (!r || typeof r.league_goals !== "number") return null;
    const name = spokenName(
      { player: r.name as string, playerApiId: r.api_player_id as number },
      new Map([[r.api_player_id as number, { name: r.name as string | null, knownAs: r.known_as as string | null }]]),
    );
    if (!name) return null;
    const { data: page, error } = await supabase.from("team_pages").select("injuries:content->cards->injuries").eq("team_id", opponentTeamId).maybeSingle();
    // Not knowing is not the same as fit: name nobody.
    if (error || !page) {
      console.warn(`pre-say injuries read failed for ${opponentTeamId}:`, error?.message ?? "no page");
      return null;
    }
    return isInjured([name, r.name as string | null, r.known_as as string | null], (page as Row).injuries) ? null : { name, goals: r.league_goals };
  } catch (e) {
    console.warn(`pre-say scorer read failed (non-fatal):`, e instanceof Error ? e.message : String(e));
    return null;
  }
}

/// The generic pre-game line (renderClubPreMatch's), in the same short names
/// as the specific one, for when no situation holds.
const genericLine = (a: PreSayInput, ctx: Pick<PreSayContext, "team" | "opp">) =>
  renderClubPreMatch({ ...a.preMatch, teamName: ctx.team, opponentName: ctx.opp }).talking_point;

/// next_fixture's talking_point (the specific line, or the generic one) and
/// say_facts: what the line was read from, which match-watcher's match line
/// uses while the game is on. Frozen at kickoff, so a refresh during the match
/// can never fold its own result into "before". Never throws.
export async function preMatchSay(
  supabase: ReturnType<typeof getSupabaseClient>,
  a: Omit<PreSayInput, "scorer"> & { opponentTeamId?: string | null; fallback: string; prevFacts?: unknown },
  now = Date.now(),
): Promise<{ talking_point: string; say_facts?: PreSayContext }> {
  try {
    const scorer = a.fixture.league_id === 39 && a.opponentTeamId ? await leadingScorer(supabase, a.opponentTeamId) : null;
    const ctx = buildPreSayContext({ ...a, scorer });
    const prev = a.prevFacts as PreSayContext | undefined;
    const say_facts = now < Date.parse(a.fixture.date) ? ctx : prev?.seed === ctx.seed ? prev : undefined;
    return { talking_point: renderPreSayLine(ctx, genericLine({ ...a, scorer }, ctx)), ...(say_facts ? { say_facts } : {}) };
  } catch (e) {
    console.warn(`pre-say failed for ${a.team.id} (non-fatal):`, e instanceof Error ? e.message : String(e));
    return { talking_point: a.fallback };
  }
}
