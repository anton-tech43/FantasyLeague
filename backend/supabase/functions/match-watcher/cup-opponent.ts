// match-watcher/cup-opponent.ts — register a covered cup tie's unknown opponent (moved out of tick.ts as is).

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import { COVERED_CUP_LEAGUES } from "../_shared/league-helpers.ts";
import { type ApiFixture } from "./feed.ts";

/// True when the fixture was a covered cup tie with one unknown side: the
/// caller counts it as skipped and moves on (the tie resolves next tick).
export async function registerCupOpponent(
  supabase: ReturnType<typeof getSupabaseClient>,
  fx: ApiFixture,
  homeTeamId: string | undefined,
  awayTeamId: string | undefined,
  fixtureLeagueId: number | undefined,
): Promise<boolean> {
  // A covered cup fixture where one side is ours and the other is a club we
  // have never seen: register the opponent as an inactive row so the tie
  // resolves from the next tick. Seeding a list by hand would be wrong within
  // a season — the Champions League draw changes every round. Sixty seconds
  // of delay on a match we poll for two hours is a fair price for a list that
  // maintains itself.
  if (
    fixtureLeagueId && COVERED_CUP_LEAGUES.includes(fixtureLeagueId) &&
    ((homeTeamId && !awayTeamId) || (!homeTeamId && awayTeamId))
  ) {
    const unknown = homeTeamId ? fx.teams.away : fx.teams.home;
    const slug = unknown.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/_+$/, "");
    const { error: regErr } = await supabase.from("teams").upsert({
      id: slug,
      display_name: unknown.name,
      // The Live Activity and the FT push show this. "Atletico Madri" was
      // the 14-char slice; the whole name fits the strap up to about 20.
      short_name: unknown.name.length <= 20 ? unknown.name : unknown.name.split(" ")[0],
      api_football_id: unknown.id,
      entity_type: "club",
      league_id: fixtureLeagueId,
      is_active: false,
    }, { onConflict: "id", ignoreDuplicates: true });
    if (regErr) {
      console.warn(`could not register cup opponent ${unknown.name}:`, regErr.message);
    } else {
      console.log(`registered cup opponent ${slug} (${unknown.name}) for league ${fixtureLeagueId}`);
    }
    return true;
  }
  return false;
}
