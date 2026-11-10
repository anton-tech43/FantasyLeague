// team-page-generator/cards.ts
// Split out of index.ts (pure move, no logic changes).

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import type { Team } from "../_shared/types.ts";
import { buildMatchupCard, type ClubStyleRow, type MatchupCard, PREDICTIONS_SOURCE } from "../_shared/matchup-card.ts";

/// Load the upcoming OPPONENT's curated card data (manager + top players,
/// with photos) so the focal team's "Coming up" + ones_to_know cards can
/// say something about who they're playing. Keyed on the opponent's
/// API-Football id → teams.id → that team's own team_page. Returns null for
/// a non-WC friendly opponent (no row), so callers degrade gracefully.
/// Zero Claude — pure reads of data the opponent's own page already holds.
export async function loadOpponentCardInfo(
  supabase: ReturnType<typeof getSupabaseClient>,
  opponentApiId: number,
): Promise<
  | {
    /// Our own slug for them, so a caller can read their other rows
    /// (club_style, for the matchup card).
    teamId: string;
    teamName: string;
    /// How she says the club ("Spurs", "Man Utd"); teams.short_name, may be empty.
    shortName?: string | null;
    manager?: string;
    players: Array<{ name: string; position?: string; one_liner?: string; photo_url?: string }>;
  }
  | null
> {
  const { data: oppTeam } = await supabase
    .from("teams")
    .select("id, display_name, short_name")
    .eq("api_football_id", opponentApiId)
    // A tournament row's api_football_id is a LEAGUE id: 45 is Everton and the
    // FA Cup, 48 West Ham and the League Cup. Two rows made maybeSingle() fail,
    // so Everton's opponents had no "their ones to watch" (bug hunt D-C1).
    .neq("entity_type", "tournament")
    .maybeSingle();
  if (!oppTeam) return null;

  const { data: oppPage } = await supabase
    .from("team_pages")
    .select("content")
    .eq("team_id", oppTeam.id as string)
    .maybeSingle();
  if (!oppPage) return null;

  const cards = ((oppPage.content as Record<string, unknown> | null)?.cards ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const manager = (cards.manager?.name as string | undefined) ?? undefined;
  const rawPlayers = (cards.ones_to_know?.players as Array<Record<string, unknown>> | undefined) ?? [];
  const players = rawPlayers.slice(0, 3).map((p) => {
    // Drop one-liners written in the player's-OWN-fan voice (they carry a
    // "[his name]" / "[her name]" personalisation token, e.g. "[his name]
    // will be buzzing if he starts"). On the OPPONENT's page that token
    // resolves to the reader's partner and reads backwards — a USA fan is
    // not buzzing about a Türkiye player. Neutral, factual descriptors (no
    // token) are kept; they read fine as opponent context.
    const oneLiner = p.one_liner as string | undefined;
    return {
      name: p.name as string,
      position: (p.position as string | undefined) ?? "",
      one_liner: oneLiner && !oneLiner.includes("[") ? oneLiner : undefined,
      photo_url: p.photo_url as string | undefined,
    };
  });

  return {
    teamId: oppTeam.id as string,
    teamName: oppTeam.display_name as string,
    shortName: oppTeam.short_name as string | null,
    manager,
    players,
  };
}

/// The matchup card: what is true of THIS opponent rather than of a generic
/// one. Two reads, no Claude, no API call —
///   * the `/predictions` payload data-fetcher bought once for this fixture
///     (form, clean sheets, formations, previous meetings, the feed's verdict);
///   * the opponent's hand-verified `club_style` row (migration 112), which is
///     the only style-of-play data that exists anywhere in this system.
///
/// Returns null when we hold no predictions row for the fixture yet — the
/// fixture id only becomes the "next" one when a game is played, so there is a
/// window of up to one data-fetcher run before the payload lands. The caller
/// leaves the card off rather than showing last week's.
export async function loadMatchupCard(
  supabase: ReturnType<typeof getSupabaseClient>,
  team: Team,
  fixtureId: number,
  opponentName: string,
  opponentTeamId: string | null,
  nowIso: string,
): Promise<MatchupCard | null> {
  const { data: rows } = await supabase
    .from("raw_fetch_logs")
    .select("data")
    .eq("team_id", team.id)
    .eq("source", PREDICTIONS_SOURCE)
    .eq("data->>fixture_id", String(fixtureId))
    .order("fetched_at", { ascending: false })
    .limit(1);
  const payload = rows?.[0]?.data;
  if (!payload) return null;

  // No row is the normal case for a cup opponent from outside the division,
  // and it claims nothing rather than guessing.
  let style: ClubStyleRow | null = null;
  if (opponentTeamId) {
    const { data } = await supabase
      .from("club_style")
      .select("set_piece, counter, aerial, long_range, close_range, attacks_side, verified_at")
      .eq("team_id", opponentTeamId)
      .maybeSingle();
    style = (data as ClubStyleRow | null) ?? null;
  }

  return buildMatchupCard({
    payload,
    fixtureId,
    ourApiId: team.api_football_id,
    opponentName,
    style,
    updatedAt: nowIso,
  });
}
