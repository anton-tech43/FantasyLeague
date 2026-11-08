// _shared/stakes-templates.ts
//
// Deterministic, LLM-free copy for the WC group-stage stakes surfaces:
// next_fixture.preview, the this_week card, and the post_match card.
// Every string is templated from the stakes engine output — no Anthropic
// call, no token cost. Mirrors consequence-templates.ts.
//
// Voice: the routines' gf-to-bf older-sister tone — declarative, dry, a
// knowing aside. Two rules baked in:
//   1. TONE FOLLOWS THE REASON. A dead rubber because they're already
//      through reads positive ("free hit"); a game where the top-two hope
//      has gone reads MUTED and respectful, never "enjoy it" (the user's
//      explicit note: a team out of it probably just got knocked out).
//   2. TRUTH. Only `certainty: "certain"` stakes assert a guaranteed
//      outcome ("they're through"). Soft stakes hedge ("keep hopes alive",
//      "in their own hands") and NEVER claim through/out.
//
// De-FIFA: app-visible copy says "knockouts" / "last 16" / "the
// tournament", never "World Cup". No em-dashes (campaign-copy rule).

import type { FixtureStakes, GroupSituation } from "./stakes-engine.ts";
import type { BestThirdResult } from "./best-third.ts";

// ============================================================
// next_fixture.preview — one factual sentence, tone by reason
// ============================================================

export interface NextFixtureContext {
  teamName: string;
  opponentName: string;
  groupLabel: string; // e.g. "Group D"
  stakes: FixtureStakes;
}

export function renderNextFixturePreview(ctx: NextFixtureContext): string {
  const { teamName, opponentName: opp, groupLabel: grp, stakes } = ctx;
  switch (stakes.reason) {
    case "avoid_defeat_through":
      return `A point against ${opp} sends ${teamName} into the knockouts.`;
    case "win_through":
      return `Beat ${opp} and ${teamName} are through to the last 16.`;
    case "seeding_top_spot":
      return `${teamName} are already through; beat ${opp} to finish top of ${grp}.`;
    case "group_won_dead_rubber":
      return `${teamName} have already won ${grp}, so the ${opp} game is a free hit.`;
    case "through_dead_rubber":
      return `${teamName} are already through; the ${opp} result will not change that.`;
    case "must_not_lose":
      return `${teamName} need a win over ${opp} to keep their last-16 hopes in their own hands.`;
    case "third_place_longshot":
      return `The top-two route has gone, but beating ${opp} keeps a best-third place alive for ${teamName}.`;
    case "at_worst_second":
      return `${teamName} are guaranteed at least 2nd in ${grp} and through to the last 16; the ${opp} game is about finishing top.`;
    case "third_place_through":
      return `${teamName} have done enough to go through as one of the best third-placed teams.`;
    case "third_place_out":
      return `${teamName} cannot reach the knockouts; their tournament ends in the group.`;
    case "group_opener":
      return `${teamName} open ${grp} against ${opp}.`;
    case "in_progress":
      return `${teamName} are playing ${opp} in ${grp} right now.`;
    case "just_finished":
      return `${teamName} have just finished their ${grp} game against ${opp}.`;
    case "contention_generic":
      return `A big ${grp} game against ${opp}, with a knockout place on the line.`;
    case "non_group":
      return `${teamName} face ${opp} in a tune-up before the tournament.`;
    default:
      return `${teamName} face ${opp} in ${grp}.`;
  }
}

// ============================================================
// Opponent detail — appended to next_fixture.preview so the
// "Coming up" card, when expanded, shows the upcoming OPPONENT's
// full ones-to-know (manager + each player's position + the
// opponent's own descriptive text). ALWAYS names the opponent
// (never "your"/"his") so it reads unmistakably as the away side.
// Text only (no-build); the pictured version is the 2.0.1 in-card
// block. No em-dashes; de-FIFA.
// ============================================================

export interface OpponentDetail {
  manager?: string;
  players: Array<{ name: string; position?: string; oneLiner?: string }>;
}

/**
 * Multi-line summary of the upcoming OPPONENT (their manager + each key
 * player's position and the opponent's own one-liner), copied from the
 * opponent's curated ones-to-know. Returns "" when there is nothing to say
 * (e.g. a non-WC friendly opponent with no page), so the caller can append
 * unconditionally. One-liners are already token-stripped upstream, so they
 * never read in the opponent's-own-fan voice here.
 */
export function renderOpponentDetail(opponentName: string, info: OpponentDetail | null): string {
  if (!info) return "";
  const players = info.players.filter((p) => p.name && p.name.trim().length > 0);
  // Sections separated by a blank line for breathing room; players within the
  // ones-to-watch list also get a blank line between each (the user's "row
  // skip"). PLAIN text only — the current build renders the preview as a
  // verbatim Text, so bold (markdown) would show literal asterisks; bolding
  // is done natively by the structured Coming-up rendering in the 2.0.1 build.
  const sections: string[] = [];
  if (info.manager) sections.push(`${opponentName} are managed by ${info.manager}.`);
  if (players.length > 0) {
    const rows = players.map((p) => {
      const pos = p.position ? ` (${p.position})` : "";
      const desc = p.oneLiner ? `: ${p.oneLiner}` : "";
      return `${p.name}${pos}${desc}`;
    });
    sections.push(`Their ones to watch:\n\n${rows.join("\n\n")}`);
  }
  return sections.join("\n\n");
}

// ============================================================
// this_week card — group context + a light aside
// ============================================================

export interface ThisWeekContext {
  teamName: string;
  opponentName: string;
  groupLabel: string;
  stakes: FixtureStakes;
  /** Optional "the other game" framing, e.g. "Brazil meet Serbia". */
  otherFixtureLabel?: string;
}

export function renderThisWeek(ctx: ThisWeekContext): { text: string; talking_point: string } {
  const { teamName, opponentName: opp, groupLabel: grp, stakes, otherFixtureLabel } = ctx;
  // Live / just-finished games get their own present-tense framing rather than
  // the future-tense "face" sentence (the game is happening now, or just ended).
  if (stakes.reason === "in_progress") {
    return {
      text: `${grp} this week: ${teamName} are playing ${opp} right now.`,
      talking_point: `${teamName} against ${opp} is on now. Every goal moves this group.`,
    };
  }
  if (stakes.reason === "just_finished") {
    return {
      text: `${grp} this week: ${teamName} have just played ${opp}.`,
      talking_point: `${teamName} have just played ${opp}. Now it's about the rest of the group.`,
    };
  }
  const other = otherFixtureLabel ? ` ${otherFixtureLabel} in the other game.` : "";
  const stakeClause = stakeClauseFor(stakes, teamName);
  return {
    text: `${grp} this week: ${teamName} face ${opp}.${other} ${stakeClause}`.trim(),
    talking_point: talkingPointFor(stakes, teamName, opp),
  };
}

function stakeClauseFor(stakes: FixtureStakes, teamName: string): string {
  switch (stakes.reason) {
    case "avoid_defeat_through":
      return `A draw is enough to go through.`;
    case "win_through":
      return `A win books their place in the last 16.`;
    case "seeding_top_spot":
      return `Already through; this one is about topping the group.`;
    case "group_won_dead_rubber":
    case "through_dead_rubber":
      return `Their knockout spot is already secured.`;
    case "must_not_lose":
      return `They cannot afford to lose this one.`;
    case "third_place_longshot":
      return `It is a long shot now, but not over.`;
    case "at_worst_second":
      return `Already through; this one decides whether they finish top.`;
    case "third_place_through":
      return `Through as one of the best third-placed teams.`;
    case "third_place_out":
      return `Out of the tournament.`;
    case "group_opener":
      return `First game, everything still to play for.`;
    default:
      return `A knockout place is on the line.`;
  }
}

function talkingPointFor(stakes: FixtureStakes, teamName: string, opp: string): string {
  switch (stakes.reason) {
    case "group_won_dead_rubber":
    case "through_dead_rubber":
      return `The hard work's done. ${teamName} can play this one with their feet up.`;
    case "third_place_longshot":
      return `They need a big win and a favour from another group. It's a long shot.`;
    case "at_worst_second":
    case "third_place_through":
      return `They're through whatever happens. Now it's about who they get next.`;
    case "third_place_out":
      return `Their tournament's over. Shame, honestly.`;
    case "avoid_defeat_through":
      return `A draw is enough for ${teamName}. Just don't lose it.`;
    case "win_through":
      return `Beat ${opp} and they're through. Simple as that.`;
    default:
      return `${opp} next, and everything's still to play for.`;
  }
}

// ============================================================
// post_match card — written by match-watcher at FT, tone by outcome
// ============================================================

export type PostMatchState = "win" | "loss" | "draw";

export interface PostMatchContext {
  teamName: string;
  opponentName: string;
  teamScore: number; // goals the followed team scored
  oppScore: number; // goals conceded
  state: PostMatchState;
  /** The team's group situation AFTER this result. */
  situation: GroupSituation;
  /** Cross-group best-third verdict, when top-2 is closed (else undefined). */
  bestThird?: BestThirdResult;
}

export function renderPostMatch(
  ctx: PostMatchContext,
): { state: PostMatchState; text: string; talking_point: string } {
  const { teamName, opponentName: opp, teamScore, oppScore, state, situation } = ctx;
  const scoreline = `${teamScore}-${oppScore}`;
  const resultPhrase = state === "win"
    ? `beat ${opp} ${scoreline}`
    : state === "loss"
    ? `lost ${scoreline} to ${opp}`
    : `drew ${scoreline} with ${opp}`;

  // Tone is driven by the NEW situation, not just the result.
  switch (situation.state) {
    case "group_won":
      return {
        state,
        text: `${teamName} ${resultPhrase} and have won their group. Top seeds going into the knockouts.`,
        talking_point: `Group winners. Now it's all about who they get in the last 16.`,
      };
    case "through":
      return {
        state,
        text: `${teamName} ${resultPhrase} and are through to the last 16.`,
        talking_point: `Through to the last 16. It's knockout football from here.`,
      };
    case "top2_gone": {
      // Top-2 is gone. The best-third verdict (across the other groups)
      // decides the tone: in = upbeat; out = definitive but kind; pending =
      // honest "out of their hands". Never "enjoy it".
      const bt = ctx.bestThird?.status;
      if (bt === "guaranteed_in") {
        return {
          state,
          text: `${teamName} ${resultPhrase}, but they are through as one of the best third-placed teams.`,
          talking_point: `Through as one of the best third-placed teams. Side door, but they're in.`,
        };
      }
      if (bt === "out") {
        return {
          state,
          text: `${teamName} ${resultPhrase} and are out of the tournament.`,
          talking_point: `Out of the tournament. It's over, and that one will hurt for a while.`,
        };
      }
      return {
        state,
        text: `${teamName} ${resultPhrase}. The top-two route has gone; a best-third place is still in play, decided by the other groups.`,
        talking_point: `It's out of their hands now. It comes down to the other groups.`,
      };
    }
    default: {
      // The group is still open. This is by far the most common branch, and it
      // used to return one fixed sentence — "Ask him what they need from their
      // next game." — which covered 111 of the 158 matchday cards the 2026
      // World Cup produced. On the day of the match, to almost everybody.
      //
      // It was never a writing problem: the branch already receives the result,
      // the opponent, the margin and how settled the group is, and used none of
      // it. No new data, no LLM call — just stop throwing the inputs away.
      const margin = Math.abs(teamScore - oppScore);
      const talking_point = state === "win"
        ? (margin >= 3
          ? `A ${scoreline} win moves a group. Goal difference could matter now.`
          : `A win, and the group is still all to play for.`)
        : state === "loss"
        ? (margin >= 3
          ? `A ${scoreline} defeat hurts, and goal difference could matter now.`
          : margin === 1
          ? `Beaten by one goal. The group is still alive.`
          : `Beaten by two. They need a result in the next one.`)
        : (situation.certainty === "soft"
          ? `A point keeps them alive. It comes down to the last group game.`
          : `A draw, so the group is still all to play for.`);
      return {
        state,
        text: `${teamName} ${resultPhrase}. It is still all to play for in the group.`,
        talking_point,
      };
    }
  }
}

// ============================================================
// CLUB pre game talk — deterministic, league vocabulary
//
// The WC templates above speak group-stage ("Group D", "the last 16"). A
// Premier League Saturday has no group and no qualification maths, so the
// facts that matter are different: which competition, home or away, where the
// two clubs sit in the table and how far apart, how each has been playing,
// who is favoured, and for a cup tie what a win actually wins.
//
// Until September 2026 nothing wrote any of this for a club: `next_fixture`
// carried the Monday routine's one sentence, verbatim, for up to six days
// after that fixture had been played (Sunderland's card named Arsenal above a
// sentence about Hull City). This runs on every 2-hourly dynamic_only refresh,
// costs nothing, and cannot go stale by more than two hours.
//
// House rules: no em-dashes, UK English, and the preview never says "he" or
// "him" (it is about the two clubs). Neither does the talking point: it is the
// one line she can SAY before kickoff, a fact and a take that make her sound
// like she knows, never advice about him ("Ask him whether...", 2026-11-08).
// ============================================================

import type { PreMatchVerdict } from "./matchup-verdict.ts";

export interface ClubPreMatchContext {
  teamName: string;
  opponentName: string;
  venue: "home" | "away";
  /** The competition, already in prose ("Premier League", "League Cup (Carabao Cup)"). */
  competition?: string;
  /** The round in words ("last 32"), empty/absent for a league or league-phase game. */
  round?: string;
  /** League positions. Both set ONLY when both clubs are in the same table. */
  myPosition?: number | null;
  /**
   * What that table is, in the sentence: "in the table" (default) for a league
   * game, "in the league" for a domestic cup tie between two league clubs (the
   * positions are still the league's, and the card must say so), "in the
   * league phase" for a European night, where the positions come from the
   * competition's own 36-club table rather than the domestic one.
   */
  tableLabel?: string;
  oppPosition?: number | null;
  myPoints?: number | null;
  oppPoints?: number | null;
  /** Last-five form strings ("WWDLW"); either may be missing. */
  myForm?: string | null;
  oppForm?: string | null;
  favorite?: PreMatchVerdict | null;
  /** For a covered cup tie: `knockoutOutcome(...)`, e.g. "Through to the last 16." */
  knockoutLine?: string | null;
}

/**
 * The pre game talk for a club: two to four sentences of fact, plus the one
 * line she can say before kickoff. Pure — every input is already-fetched data,
 * no Claude, no I/O. The caller appends the Monday routine's colour sentence
 * after a blank line, and only while its fixture id still matches.
 */
export function renderClubPreMatch(
  ctx: ClubPreMatchContext,
): { preview: string; talking_point: string } {
  const { teamName: team, opponentName: opp, venue } = ctx;
  const where = venue === "home" ? `are at home to ${opp}` : `are away at ${opp}`;
  const comp = ctx.competition
    ? ` in the ${ctx.competition}${ctx.round ? `, ${ctx.round}` : ""}`
    : "";
  const opening = `${team} ${where}${comp}.`;

  const table = tableSentence(ctx);
  const form = formSentence(ctx);
  const verdict = verdictSentence(ctx);
  const stake = stakeSentence(ctx.knockoutLine, team);

  // Two to four sentences. The opening always earns its place and the stake is
  // the only thing she cannot work out from the rest of the card, so when a
  // cup tie between two table clubs would run to five, the form goes.
  let parts = [opening, table, form, verdict, stake].filter((s): s is string => !!s);
  if (parts.length > 4) parts = parts.filter((s) => s !== form);

  return { preview: parts.join(" "), talking_point: clubTalkingPoint(ctx) };
}

/** The this_week card in league vocabulary. Mirrors renderThisWeek's shape. */
export function renderClubThisWeek(
  ctx: ClubPreMatchContext,
): { text: string; talking_point: string } {
  const { teamName: team, opponentName: opp, venue } = ctx;
  const where = venue === "home" ? `are at home to ${opp}` : `are away at ${opp}`;
  const head = ctx.competition ? `${ctx.competition} this week` : "This week";
  const context = tableSentence(ctx) ?? verdictSentence(ctx) ??
    stakeSentence(ctx.knockoutLine, team);
  return {
    text: `${head}: ${team} ${where}.${context ? ` ${context}` : ""}`,
    // Deliberately not the pre-game talking point: both cards render on the
    // same tab, and the same sentence twice reads like a bug.
    talking_point: thisWeekTalkingPoint(ctx),
  };
}

// ============================================================
// CLUB post_match card — deterministic, league vocabulary
//
// The sibling of renderClubPreMatch, and the reason it had to be written
// separately from renderPostMatch above: the WC card speaks group-stage
// ("have won their group", "through to the last 16"), and a Premier League
// Saturday has no group and no qualification maths. Until September 2026
// nothing wrote a post-match card for a club at all — match-watcher knew full
// time to the minute and the Info tab carried on showing "Coming up" with the
// next fixture, as if the match she had just watched him watch had not
// happened.
//
// What matters for a club is the result, which competition it was in, the run
// it continues, and for a cup tie what the night actually settled.
//
// Deliberately NOT the league position. The standings are refreshed by
// planPageRefresh after the whistle, not inside the same tick, so any position
// stated here would be last week's. The Info tab has its own standings card.
//
// House rules, same as the pre-match block: no em-dashes, UK English, and
// `text` never says "he" or "him" (it is about the two clubs), and nor does
// the talking point: a line she says, not a line about him.
// ============================================================

/// How long a club post-match card stays on the Info tab.
///
/// The WC card uses 48h, spaced to group games three days apart. A Premier
/// League Saturday 15:00 result would then still be sitting there on Monday
/// afternoon with a midweek fixture already announced. 36h matches
/// LingoDeck.afterWindow on the client, so the card and the Lingo deck stop
/// talking about the same match at the same moment.
export const CLUB_POST_MATCH_TTL_HOURS = 36;

export interface ClubPostMatchContext {
  teamName: string;
  opponentName: string;
  venue: "home" | "away";
  /** Goals scored and conceded in normal time (plus extra time). */
  teamScore: number;
  oppScore: number;
  /** Resolved by the caller: after a shootout, level goals are a win. */
  state: PostMatchState;
  /** competitionProse(leagueId), e.g. "Premier League". */
  competition?: string;
  /** roundLabel(...). Absent or empty for a league game. */
  round?: string;
  /** True when the match went to extra time. */
  afterExtraTime?: boolean;
  /** Shootout score from this team's side, when there was one. */
  shootout?: { mine: number; theirs: number } | null;
  /** knockoutOutcome(...) — pass ONLY when this match settled the tie. */
  knockoutLine?: string | null;
}

// Two things that look like they belong on this card and deliberately do not:
//
// THE RUN ("that is three wins in their last five"). It would have to come
// from cards.form.recent_form with this result folded in, and that string's
// ORDER IS NOT DEFINED. In the full generator path it is a Claude tool-call
// field described only as "Last 5 results as W/D/L string, e.g. 'WWDLW'"
// (team-page-generator:125). Checked against eight live team_pages rows on
// 2026-09-23: seven had the newest result first, Aston Villa's second letter
// disagreed with its own second-newest result. Fold a result into a string
// whose ends you cannot tell apart and the card states a run that did not
// happen, in the one place she is about to repeat it out loud.
//
// THE SCORERS. Trusted data, but they are resolved inside the WC block from a
// /fixtures/events call that can lag the whistle by a tick — match-watcher
// defers a goal a whole minute when the scorer is not published yet. The FT
// push already names them, live, and the feed article carries them again.
//
// What is certain at the whistle is the score, the ground, the competition,
// and for a settled cup tie what it settled. So that is the card.

/**
 * The after-match card for a club: two to three sentences of fact, plus the
 * one line she can use. Pure — every input is already in hand at the final
 * whistle, no Claude, no I/O, no extra API call.
 */
export function renderClubPostMatch(
  ctx: ClubPostMatchContext,
): { state: PostMatchState; text: string; talking_point: string } {
  const parts = [
    resultSentence(ctx),
    (ctx.knockoutLine ?? "").trim() || null,
  ].filter((s): s is string => !!s);

  return { state: ctx.state, text: parts.join(" "), talking_point: postMatchTalkingPoint(ctx) };
}

/// "Arsenal beat Tottenham 2-1 at home in the Premier League."
function resultSentence(ctx: ClubPostMatchContext): string {
  const { teamName: team, opponentName: opp, teamScore: gf, oppScore: ga } = ctx;
  const where = ctx.venue === "home" ? "at home" : "away";
  const comp = ctx.competition
    ? ` in the ${ctx.competition}${ctx.round ? `, ${ctx.round}` : ""}`
    : "";

  // A shootout leaves the goals level and the tie decided, so the plain
  // scoreline would call a win a draw.
  if (ctx.shootout) {
    const { mine, theirs } = ctx.shootout;
    const verb = ctx.state === "win" ? "beat" : "lost to";
    const pens = ctx.state === "win" ? `${mine}-${theirs}` : `${theirs}-${mine}`;
    return `${team} ${verb} ${opp} ${pens} on penalties after a ${gf}-${ga} draw ${where}${comp}.`;
  }

  const extra = ctx.afterExtraTime ? " after extra time" : "";
  const phrase = ctx.state === "win"
    ? `beat ${opp} ${gf}-${ga}`
    : ctx.state === "loss"
    ? `lost ${gf}-${ga} to ${opp}`
    : `drew ${gf}-${ga} with ${opp}`;
  return `${team} ${phrase} ${where}${comp}${extra}.`;
}

function postMatchTalkingPoint(ctx: ClubPostMatchContext): string {
  const line = (ctx.knockoutLine ?? "").trim();
  const through = line.match(/^Through to (.+)\.$/);
  if (through) return `Through to ${through[1]}. Now it's about who they draw.`;
  if (/ winners\.$/.test(line)) return `They've won it. Nights like this are why you put up with the rest.`;
  if (/^Out of the /.test(line)) return `The run is over, and that stings.`;

  // The score is all this card knows, so the take stays with the score:
  // "comfortable" or "closer than it looks" would be a guess about a game it
  // never saw (a 3-2 from 0-2 down got "felt comfortable", 2026-11-03). The
  // After card swaps in a line from the goals when it has them (renderSayLine).
  const { teamScore: gf, oppScore: ga } = ctx;
  const margin = Math.abs(gf - ga);
  if (ctx.state === "win") {
    return margin >= 3
      ? `${gf}-${ga}. Doesn't get much better than that.`
      : margin === 2
      ? `Won by two against ${ctx.opponentName}. That's a good night.`
      : `${gf}-${ga}. A win's a win, on to the next one.`;
  }
  if (ctx.state === "loss") {
    return margin >= 3
      ? `Lost ${gf}-${ga}. That's one to forget quickly.`
      : margin === 1
      ? `A goal in it against ${ctx.opponentName}. Fine margins.`
      // A 0-2 is not "a goal in it" (bug hunt 2026-11-03, man_utd and
      // crystal_palace After cards).
      : `Lost by two to ${ctx.opponentName}. That's a tough one to take.`;
  }
  return ctx.venue === "home"
    ? `A point at home. Feels like two dropped.`
    : `A point away from home. I'd have taken that before kickoff.`;
}

function tableSentence(ctx: ClubPreMatchContext): string | null {
  const { myPosition: mine, oppPosition: theirs } = ctx;
  if (mine == null || theirs == null) return null;
  const heads = `${ordinal(mine)} against ${ordinal(theirs)} ${ctx.tableLabel ?? "in the table"}`;
  if (ctx.myPoints == null || ctx.oppPoints == null) return `${heads}.`;
  const gap = Math.abs(ctx.myPoints - ctx.oppPoints);
  if (gap === 0) return `${heads}, level on points.`;
  if (gap === 1) return `${heads}, a point between them.`;
  return `${heads}, ${numberWord(gap)} points between them.`;
}

function formSentence(ctx: ClubPreMatchContext): string | null {
  const mine = formClause(ctx.myForm);
  const theirs = formClause(ctx.oppForm);
  if (!mine && !theirs) return null;
  if (mine && theirs) return `${ctx.teamName} come in ${mine}, ${ctx.opponentName} ${theirs}.`;
  if (mine) return `${ctx.teamName} come in ${mine}.`;
  return `${ctx.opponentName} come in ${theirs}.`;
}

/// "with three wins in their last five league games" from a W/D/L form string.
/// Counts over however many games there are, so an August page says "last
/// three" rather than claiming five that have not been played. Says "league
/// games" because that is what the standings form string counts: on
/// 2026-09-09 Bournemouth's card read "without a win in their last three" the
/// morning after a 4-0 League Cup win listed two cards below it.
function formClause(form: string | null | undefined): string | null {
  const letters = (form ?? "").toUpperCase().replace(/[^WDL]/g, "").slice(-5);
  if (letters.length === 0) return null;
  const wins = letters.split("").filter((c) => c === "W").length;
  const played = `their last ${numberWord(letters.length)} league games`;
  if (wins === 0) return `without a win in ${played}`;
  if (wins === letters.length) return `having won ${played}`;
  return `with ${numberWord(wins)} ${wins === 1 ? "win" : "wins"} in ${played}`;
}

function verdictSentence(ctx: ClubPreMatchContext): string | null {
  switch (ctx.favorite?.tag) {
    case "likely_win":
      return `${ctx.teamName} go into it as the favourites.`;
    case "likely_loss":
      return `${ctx.opponentName} go into it as the favourites.`;
    case "even":
      return `It is close enough to go either way.`;
    default:
      return null;
  }
}

/// What a win wins, from `knockoutOutcome`. Null for a league game (empty
/// line), a league phase, or a first leg the tie does not settle.
///
/// Names the club rather than saying "them": in a cup tie between two clubs in
/// the same table, the sentence before this one has just named the FAVOURITE,
/// which may be the other side ("Chelsea go into it as the favourites. A win
/// takes them through" read as Chelsea on Leeds's own page).
function stakeSentence(
  knockoutLine: string | null | undefined,
  teamName: string,
): string | null {
  const line = (knockoutLine ?? "").trim();
  if (!line) return null;
  const through = line.match(/^Through to (.+)\.$/);
  if (through) return `A win takes ${teamName} through to ${through[1]}.`;
  const winners = line.match(/^(.+) winners\.$/);
  if (winners) return `Win it and ${teamName} are ${winners[1]} winners.`;
  return null;
}

/// The round a win reaches ("the last 16"), for the talking point.
function knockoutTarget(knockoutLine: string | null | undefined): string | null {
  const m = (knockoutLine ?? "").trim().match(/^Through to (.+)\.$/);
  return m ? m[1] : null;
}

function clubTalkingPoint(ctx: ClubPreMatchContext): string {
  const target = knockoutTarget(ctx.knockoutLine);
  if (target) return `This one is all about reaching ${target}.`;
  if ((ctx.knockoutLine ?? "").trim().endsWith(" winners.")) {
    return `Win this one and they lift the trophy.`;
  }
  const bothPlaced = ctx.myPosition != null && ctx.oppPosition != null;
  switch (ctx.favorite?.tag) {
    case "likely_win":
      return bothPlaced
        ? `${ordinal(ctx.myPosition!)} against ${ordinal(ctx.oppPosition!)}. On paper, one they should win.`
        : `They're the favourites, which is exactly when it can go wrong.`;
    case "likely_loss":
      return `${ctx.opponentName} go in as favourites. A result there would be a bonus.`;
    case "even":
      return `Not much between them on paper, so it's about who turns up.`;
    default:
      return `${ctx.opponentName} ${ctx.venue === "home" ? "at home" : "away"} next. One game at a time.`;
  }
}

function thisWeekTalkingPoint(ctx: ClubPreMatchContext): string {
  const target = knockoutTarget(ctx.knockoutLine);
  if (target) return `${cap(target)} is the prize this week.`;
  switch (ctx.favorite?.tag) {
    case "likely_win":
      return `I've seen the table. I fancy them for this one.`;
    case "likely_loss":
      return `This is the hard one. Keep it tight and see what happens.`;
    case "even":
      return `Honestly, I think this one could go either way.`;
    default:
      return `${ctx.opponentName} this week. Should be a good one.`;
  }
}

const NUMBER_WORDS = [
  "no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
  "eighteen", "nineteen", "twenty",
];

/// Small numbers read better as words in a sentence she is about to say out
/// loud ("nine points between them"). Anything past twenty stays a numeral.
export function numberWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/// "3rd", "12th". Local copy: the team-page generator's own getOrdinal is not
/// exported and this module has no other reason to import it.
function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
