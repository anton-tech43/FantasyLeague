/// How current a league table is, from the standings payload itself — no
/// extra API call. Feeds the "Table as of ..." caption under the club table.
///
/// - `api_updated_at`: API-Football's own `update` stamp, the newest across the
///   rows. It is a DATE (midnight UTC) in practice, not a time, so the app
///   shows the day only when the time is 00:00.
/// - `clubs_on_fewer_games`: rows whose `all.played` is below the most played.
///   Mid-round that is the clubs yet to play; it also counts a postponed game,
///   which is still a game in hand. A round-level "unplayed this round" would
///   need every club's fixture feed, which a per-club generation does not have.
export function standingsFreshness(rows: Array<Record<string, unknown>>): {
  api_updated_at: string | null;
  clubs_on_fewer_games: number;
} {
  let newest: string | null = null;
  let newestMs = -Infinity;
  for (const row of rows) {
    const raw = row.update;
    if (typeof raw !== "string") continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > newestMs) { newestMs = ms; newest = raw; }
  }
  const played = rows.map((r) => (r.all as Record<string, unknown> | undefined)?.played)
    .filter((p): p is number => typeof p === "number");
  const most = played.length ? Math.max(...played) : 0;
  return {
    api_updated_at: newest,
    clubs_on_fewer_games: played.filter((p) => p < most).length,
  };
}
