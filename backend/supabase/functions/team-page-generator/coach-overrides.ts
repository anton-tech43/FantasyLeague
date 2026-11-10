// team-page-generator/coach-overrides.ts
// Split out of index.ts (pure move, no logic changes).



/**
 * Deterministic dynamic refresh for a WC country — ZERO Claude calls.
 * Rebuilds standings (group table), upcoming_fixtures (stakes-annotated),
 * next_fixture (+ templated preview), this_week, and form (group position)
 * from raw_fetch_logs. Preserves all LLM-generated cards (manager, players,
 * season/form summaries). Falls back to existing cards on any missing data
 * so a transient empty fetch never wipes good content (newest-good-wins).
 */
// Web-verified national-team coach overrides for cases where API-Football's
// /coachs data is stale or unusable. API-Football does not reliably backdate
// a sacked coach's stint or open the new appointee's, so the "most recent
// open stint" matcher can return a coach who has left (Sweden still resolves
// to Tomasson — sacked Oct 2025 — instead of Potter, whose record still lists
// West Ham). The three <UNKNOWN> cases had no open stint at all. These are
// applied deterministically on every dynamic refresh, so they survive the
// weekly full regen. Verified against Wikipedia / ESPN / Sky / club sources
// on 2026-06-11. REMOVE an entry once API-Football reflects reality (Sweden)
// or once a full regen is confirmed to populate it from the now-present data
// (France / Scotland / Uruguay). Photo ids are real API-Football coach ids.
/// `photoUrl` is OPTIONAL. Five of these entries used to hardcode the exact
/// URLs migration 109 deleted as placeholders (Scotland 76, Spain 5832, South
/// Africa 2883, Senegal 17636, New Zealand 8214 — all the grey "NO PHOTO YET"
/// silhouette), and the block below wrote them back unconditionally on every
/// refresh. Dormant only because the 48 countries are is_active=false; the
/// moment migration 079's reverse step runs for the next tournament, the
/// daily pipeline would have restored the broken image within two hours.
/// Omit it when we have no real headshot, and the card carries none.
export const COACH_OVERRIDES: Record<
  string,
  { name: string; photoUrl?: string; summary: string }
> = {
  sweden: {
    name: "Graham Potter",
    photoUrl: "https://media.api-sports.io/football/coachs/12.png",
    summary:
      "Graham Potter took over Sweden in October 2025 and guided them through the playoffs to the World Championship. The English coach, formerly of Brighton and Chelsea, favours a calm, possession-based style.",
  },
  france: {
    name: "Didier Deschamps",
    photoUrl: "https://media.api-sports.io/football/coachs/180.png",
    summary:
      "Didier Deschamps has managed France since 2012 and won the 2018 World Championship. This is his last tournament in charge before he steps down afterwards.",
  },
  scotland: {
    name: "Steve Clarke",
    summary:
      "Steve Clarke has led Scotland since 2019 and signed a new deal through 2030. He has built a resilient side and taken them back to the game's biggest stage.",
  },
  uruguay: {
    name: "Marcelo Bielsa",
    photoUrl: "https://media.api-sports.io/football/coachs/105.png",
    summary:
      "Marcelo Bielsa, the Argentine tactician nicknamed 'El Loco', has coached Uruguay since 2023. His relentless, high-pressing football is among the most distinctive in the game.",
  },
  // Found wrong in the 2026-06-11 full coach audit (API-Football data stale):
  spain: {
    name: "Luis de la Fuente",
    summary:
      "Luis de la Fuente has coached Spain since 2022 and won Euro 2024. He came up through the Spanish youth setup before taking the senior job.",
  },
  ghana: {
    name: "Carlos Queiroz",
    photoUrl: "https://media.api-sports.io/football/coachs/324.png",
    summary:
      "Carlos Queiroz, the well-travelled Portuguese coach, took charge of Ghana shortly before the World Championship. He has previously led Portugal, Iran, Colombia and Egypt.",
  },
  tunisia: {
    name: "Sabri Lamouchi",
    photoUrl: "https://media.api-sports.io/football/coachs/102.png",
    summary:
      "Sabri Lamouchi, the French-Tunisian coach with Premier League experience at Nottingham Forest, leads Tunisia at the World Championship.",
  },
  south_africa: {
    name: "Hugo Broos",
    summary:
      "Hugo Broos, the Belgian coach who won the Africa Cup of Nations with Cameroon, has led South Africa since 2021 and back to the World Championship.",
  },
  senegal: {
    name: "Pape Thiaw",
    summary:
      "Pape Thiaw, a former Senegal international, stepped up from within the setup and guided the Lions of Teranga to the World Championship.",
  },
  saudi_arabia: {
    name: "Georgios Donis",
    photoUrl: "https://media.api-sports.io/football/coachs/1106.png",
    summary:
      "Georgios Donis, the experienced Greek coach, leads Saudi Arabia at the World Championship.",
  },
  czech_republic: {
    name: "Miroslav Koubek",
    photoUrl: "https://media.api-sports.io/football/coachs/15041.png",
    summary:
      "Miroslav Koubek is a vastly experienced Czech coach who leads the national team at the World Championship.",
  },
  new_zealand: {
    name: "Darren Bazeley",
    summary:
      "Darren Bazeley leads New Zealand, guiding the All Whites at the World Championship.",
  },
};
