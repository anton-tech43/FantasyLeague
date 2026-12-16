// The weekly recap's facts: every Premier League match of the week, how each
// went, the surprises and the table before and after (docs/RECAP_DESIGN.md).
// Pure and deterministic; routine-ingest/recap.ts loads the rows and calls it,
// for the routine's read (recap_facts) and again for the write (upsert_recap),
// so a stored fact never comes from the model.
//
// How a match went is classifyFinish's reading, from the winner's side (the
// home side in a draw). Nothing here classifies a finish a second way.

import { classifyFinish, type Finish } from "./finish.ts";
import { ordinal, sideGoals } from "./last-match.ts";
import { numberWord } from "./stakes-templates.ts";
import type { StoredGoalEvent } from "./goal-push.ts";

export interface MatchRow {
  fixture_id: number;
  home_team_id: string;
  away_team_id: string;
  status: string | null;
  home_goals: number | null;
  away_goals: number | null;
  ht_home: number | null;
  ht_away: number | null;
  kickoff_time: string;
  fired_finished_at: string | null;
  goal_events: StoredGoalEvent[] | null;
  stat_snapshots?: { ft?: { home?: { red?: number | null }; away?: { red?: number | null } } } | null;
}
export interface TeamRow { id: string; display_name: string; short_name: string | null; api_football_id: number | null }
export interface StandingRow {
  rank: number;
  team: { id: number; name?: string };
  points: number;
  goalsDiff: number;
  form: string | null;
  all: { played: number; goals: { for: number; against: number } };
}
export interface Standings { fetched_at: string; table: StandingRow[] }
/// One fixture from the cached API-Football `fixtures?team=X&next=30` answers
/// (raw_fetch_logs `api_football_fixtures_next`). match_status_state holds no
/// row for a game that has not kicked off, so a Monday-night or postponed game
/// of the week comes from here.
export interface CachedFixture {
  fixture: { id: number; date: string; status?: { short?: string } };
  league: { id: number };
  teams: { home: { id: number }; away: { id: number } };
}

type Side = "home" | "away";
export interface RecapMatch {
  fixture_id: number;
  kickoff: string;
  status: string;
  finished: boolean;
  home: { id: string; name: string; rank_before: number | null };
  away: { id: string; name: string; rank_before: number | null };
  score: { home: number; away: number } | null;
  ht: { home: number; away: number } | null;
  goals: { side: Side; player: string | null; minute: string; own_goal: boolean; penalty: boolean }[];
  reds: { home: number; away: number };
  how: { situation: string; winner: Side | null; line: string } | null;
}
export interface Surprise { fixture_id: number; kinds: string[]; score: number; fact: string; why: string }
export interface TableRow { id: string; name: string; rank: number; rank_before: number; points: number; played: number; gd: number }
export interface RecapFacts {
  version: 1;
  week_of: string;
  league_id: 39;
  window: { from: string; to: string };
  matches: RecapMatch[];
  surprises: Surprise[];
  table: { as_of: string; rows: TableRow[]; climbers: TableRow[]; fallers: TableRow[] } | null;
}

const FINISHED = new Set(["FT", "AET", "PEN"]);
const HOUR = 3600_000;
export const MAX_SURPRISES = 4;
/// A match scoring below this is ordinary, however few others there are.
export const SURPRISE_FLOOR = 5;

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/// UTC instant of `hour`:00 London time on `date` (YYYY-MM-DD).
export function londonToUtc(date: string, hour: number): Date {
  const guess = new Date(`${date}T${String(hour).padStart(2, "0")}:00:00Z`);
  const lh = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(guess));
  let off = (((lh - hour) % 24) + 24) % 24;
  if (off > 12) off -= 24;
  return new Date(guess.getTime() - off * HOUR);
}
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 24 * HOUR).toISOString().slice(0, 10);

/// The week a Monday brief covers: after the previous Monday 08:00 London,
/// up to the end of this Monday (a Monday-night game is in it, not started).
export function recapWindow(weekOf: string): { from: Date; to: Date } {
  return { from: londonToUtc(addDays(weekOf, -7), 8), to: londonToUtc(addDays(weekOf, 1), 0) };
}

/// The Monday (London date) of the week `now` falls in.
export function mondayOf(now: Date): string {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" })
    .formatToParts(now);
  const get = (t: string) => p.find((x) => x.type === t)!.value;
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const dow = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
  return addDays(date, -dow);
}

interface Rec { pts: number; gd: number; gf: number; played: number; form: string }

function finishFor(m: MatchRow, side: Side): Finish {
  const home = side === "home";
  const gf = (home ? m.home_goals : m.away_goals) ?? 0, ga = (home ? m.away_goals : m.home_goals) ?? 0;
  const ht = m.ht_home != null && m.ht_away != null
    ? (home ? { mine: m.ht_home, theirs: m.ht_away } : { mine: m.ht_away, theirs: m.ht_home })
    : null;
  return classifyFinish({
    teamScore: gf, oppScore: ga, goals: sideGoals(m.goal_events, side), ht,
    unusualFinish: m.status === "AET" || m.status === "PEN",
  });
}

/// "How it went", in words, from classifyFinish's situation.
function howLine(f: Finish, a: string, b: string, hs: number, as: number): string {
  const when = f.lateDecider?.when ?? "";
  switch (f.situation) {
    case "win_comeback_big": return `${a} came from ${numberWord(f.maxDeficit)} down to win`;
    case "win_late": return `${a} won it ${when}`;
    case "win_comeback": return `${a} came from behind to win`;
    case "win_big": return `${a} won by ${numberWord(f.margin)}`;
    case "win_clean_sheet": return `${a} won and kept a clean sheet`;
    case "win_two": return `${a} won by two`;
    case "win_narrow": return `${a} won by one`;
    case "draw_blown_lead_big": return `${a} led by ${numberWord(f.maxLead)} and were caught`;
    case "draw_comeback_big": return `${a} came back from ${numberWord(f.maxDeficit)} down`;
    case "draw_late_for": return `${a} levelled ${when}`;
    case "draw_late_against": return `${b} levelled ${when}`;
    case "draw_nil": return "No goals";
    default:
      if (f.maxLead > 0 && f.maxDeficit > 0) return `Both sides led, and it finished ${hs}-${as}`;
      if (f.goals.length) return `${f.goals[0].ours ? a : b} scored first, ${f.goals[0].ours ? b : a} pulled it back`;
      return `It finished ${hs}-${as}`;
  }
}

/// Leading run of results matching `p` in a newest-first form string.
const run = (form: string, p: (c: string) => boolean) => {
  let n = 0;
  while (n < form.length && p(form[n])) n++;
  return n;
};

function tables(matches: MatchRow[], standings: Standings | null, slugOf: Map<number, string>, names: Map<string, string>) {
  if (!standings?.table?.length) return null;
  const snap = new Map<string, Rec>();
  for (const r of standings.table) {
    const id = slugOf.get(r.team?.id);
    if (!id) return null; // a table we cannot map is no table
    snap.set(id, { pts: r.points, gd: r.goalsDiff, gf: r.all.goals.for, played: r.all.played, form: r.form ?? "" });
  }
  const fetched = Date.parse(standings.fetched_at);
  const before = new Map([...snap].map(([k, v]) => [k, { ...v }]));
  const after = new Map([...snap].map(([k, v]) => [k, { ...v }]));
  for (const m of matches) {
    if (!FINISHED.has(m.status ?? "") || m.home_goals == null || m.away_goals == null) continue;
    const ended = m.fired_finished_at ? Date.parse(m.fired_finished_at) : Date.parse(m.kickoff_time) + 2 * HOUR;
    const counted = ended + HOUR <= fetched;
    for (const [id, gf, ga] of [[m.home_team_id, m.home_goals, m.away_goals], [m.away_team_id, m.away_goals, m.home_goals]] as const) {
      const t = (counted ? before : after).get(id);
      if (!t) return null;
      const s = counted ? -1 : 1;
      t.pts += s * (gf > ga ? 3 : gf === ga ? 1 : 0);
      t.gd += s * (gf - ga);
      t.gf += s * gf;
      t.played += s;
      if (counted) t.form = t.form.slice(1);
    }
  }
  if ([...before.values()].some((t) => t.played < 0)) return null;
  const rank = (m: Map<string, Rec>) =>
    new Map([...m].sort(([a, x], [b, y]) => y.pts - x.pts || y.gd - x.gd || y.gf - x.gf || a.localeCompare(b)).map(([id], i) => [id, i + 1]));
  const rb = rank(before), ra = rank(after);
  const rows: TableRow[] = [...after].map(([id, t]) => ({
    id, name: names.get(id) ?? id, rank: ra.get(id)!, rank_before: rb.get(id)!, points: t.pts, played: t.played, gd: t.gd,
  })).sort((a, b) => a.rank - b.rank);
  const moved = (sign: number) => rows.filter((r) => sign * (r.rank_before - r.rank) > 0)
    .sort((a, b) => sign * ((b.rank_before - b.rank) - (a.rank_before - a.rank)) || a.rank - b.rank).slice(0, 3);
  return { rows, before, rankBefore: rb, table: { as_of: standings.fetched_at, rows, climbers: moved(1), fallers: moved(-1) } };
}

export function buildRecapFacts(
  weekOf: string,
  played: MatchRow[],
  teams: TeamRow[],
  standings: Standings | null,
  cached: CachedFixture[] = [],
): RecapFacts {
  const w = recapWindow(weekOf);
  const names = new Map(teams.map((t) => [t.id, t.short_name || t.display_name]));
  const slugOf = new Map(teams.filter((t) => t.api_football_id != null).map((t) => [t.api_football_id!, t.id]));
  // A match_status_state row wins; the cache only adds fixtures it has not got.
  const have = new Set(played.map((m) => m.fixture_id));
  const unplayed: MatchRow[] = [];
  for (const c of cached) {
    const h = slugOf.get(c?.teams?.home?.id), a = slugOf.get(c?.teams?.away?.id);
    if (c?.league?.id !== 39 || !h || !a || have.has(c.fixture.id)) continue;
    have.add(c.fixture.id);
    unplayed.push({
      fixture_id: c.fixture.id, home_team_id: h, away_team_id: a, status: c.fixture.status?.short ?? "NS",
      home_goals: null, away_goals: null, ht_home: null, ht_away: null, kickoff_time: c.fixture.date,
      fired_finished_at: null, goal_events: null,
    });
  }
  const matches = [...played, ...unplayed]
    .filter((m) => { const k = Date.parse(m.kickoff_time); return k > w.from.getTime() && k < w.to.getTime(); })
    .sort((a, b) => Date.parse(a.kickoff_time) - Date.parse(b.kickoff_time) || a.fixture_id - b.fixture_id);
  const tb = tables(matches, standings, slugOf, names);
  const nm = (id: string) => names.get(id) ?? id;

  const surprises: Surprise[] = [];
  // Each club's league form going into each of its matches, walked in kickoff
  // order: in a two-round week the second match sees the first's result.
  const form = new Map([...(tb?.before ?? new Map<string, Rec>())].map(([id, r]) => [id, r.form]));
  const out: RecapMatch[] = matches.map((m) => {
    const finished = FINISHED.has(m.status ?? "") && m.home_goals != null && m.away_goals != null;
    const hs = m.home_goals ?? 0, as = m.away_goals ?? 0;
    const reds = { home: m.stat_snapshots?.ft?.home?.red ?? 0, away: m.stat_snapshots?.ft?.away?.red ?? 0 };
    const rec: RecapMatch = {
      fixture_id: m.fixture_id, kickoff: m.kickoff_time, status: m.status ?? "NS", finished,
      home: { id: m.home_team_id, name: nm(m.home_team_id), rank_before: tb?.rankBefore.get(m.home_team_id) ?? null },
      away: { id: m.away_team_id, name: nm(m.away_team_id), rank_before: tb?.rankBefore.get(m.away_team_id) ?? null },
      score: finished ? { home: hs, away: as } : null,
      ht: finished && m.ht_home != null && m.ht_away != null ? { home: m.ht_home, away: m.ht_away } : null,
      goals: finished ? sideGoals(m.goal_events, "home").map((g) => ({
        side: g.ours ? "home" as const : "away" as const,
        player: g.player, minute: g.shownMinute, own_goal: g.isOwnGoal, penalty: g.isPenalty,
      })) : [],
      reds,
      how: null,
    };
    if (!finished) return rec;
    const winner: Side | null = hs > as ? "home" : hs < as ? "away" : null;
    const view: Side = winner ?? "home";
    const f = finishFor(m, view);
    const [a, b] = view === "home" ? [rec.home.name, rec.away.name] : [rec.away.name, rec.home.name];
    rec.how = { situation: f.situation, winner, line: howLine(f, a, b, hs, as) };
    const forms = tb ? { home: form.get(m.home_team_id) ?? "", away: form.get(m.away_team_id) ?? "" } : null;
    const s = scoreSurprise(rec, f, forms);
    if (s) surprises.push(s);
    if (tb) {
      form.set(m.home_team_id, (hs > as ? "W" : hs < as ? "L" : "D") + (forms!.home));
      form.set(m.away_team_id, (as > hs ? "W" : as < hs ? "L" : "D") + (forms!.away));
    }
    return rec;
  });

  const winnerRank = (s: Surprise) => {
    const m = out.find((x) => x.fixture_id === s.fixture_id)!;
    return (m.how?.winner ? m[m.how.winner].rank_before : null) ?? 0;
  };
  surprises.sort((x, y) => y.score - x.score || winnerRank(y) - winnerRank(x) || x.fixture_id - y.fixture_id);
  return {
    version: 1, week_of: weekOf, league_id: 39, window: { from: iso(w.from), to: iso(w.to) },
    matches: out, surprises: surprises.filter((s) => s.score >= SURPRISE_FLOOR).slice(0, MAX_SURPRISES), table: tb?.table ?? null,
  };
}

/// One match's surprise candidates, scored; the strongest leads, each extra
/// kind adds one. Null when there is nothing out of the ordinary.
/// `forms`: each side's league form going in, newest first (standings form is five long, so a run that fills it is "at least").
export function scoreSurprise(m: RecapMatch, f: Finish, forms: { home: string; away: string } | null): Surprise | null {
  if (!m.score || !m.how) return null;
  const { home: hs, away: as } = m.score;
  const w = m.how.winner, l: Side | null = w === "home" ? "away" : w === "away" ? "home" : null;
  const c: { kind: string; score: number; why: string }[] = [];
  const add = (kind: string, score: number, why: string) => c.push({ kind, score, why });

  if (w && l && m[w].rank_before != null && m[l].rank_before != null) {
    const gap = m[w].rank_before! - m[l].rank_before!;
    if (gap >= 6) add("upset", gap, `${m[w].name} were ${ordinal(m[w].rank_before!)}, ${m[l].name} ${ordinal(m[l].rank_before!)}`);
  } else if (!w && m.home.rank_before != null && m.away.rank_before != null) {
    const gap = Math.abs(m.home.rank_before - m.away.rank_before);
    const low = m.home.rank_before > m.away.rank_before ? m.home : m.away, high = low === m.home ? m.away : m.home;
    if (gap >= 10) add("upset", gap - 4, `${low.name} (${ordinal(low.rank_before!)}) held ${high.name} (${ordinal(high.rank_before!)})`);
  }
  if (Math.abs(f.margin) >= 3) add("big_margin", 4 + 2 * (Math.abs(f.margin) - 3), `Won by ${numberWord(Math.abs(f.margin))}`);
  switch (f.situation) {
    case "win_comeback_big": add("comeback", 9, `Came from ${numberWord(f.maxDeficit)} down`); break;
    case "win_comeback": add("comeback", 5, "Came from behind"); break;
    case "draw_comeback_big": add("comeback", 8, `${m.home.name} came back from ${numberWord(f.maxDeficit)} down`); break;
    case "draw_blown_lead_big": add("blown_lead", 8, `${m.home.name} let a ${f.maxLead}-goal lead go`); break;
    case "win_late": add("late", 5, `Won it ${f.lateDecider!.when}`); break;
    case "draw_late_for": case "draw_late_against": add("late", 5, `Levelled ${f.lateDecider!.when}`); break;
  }
  if (hs + as >= 6) add("goals", 6, `${cap(numberWord(hs + as))} goals`);
  if (!w && f.maxLead > 0 && f.maxDeficit > 0) add("both_led", 5, "Both sides led");
  if (forms) {
    for (const side of ["home", "away"] as const) {
      const fm = forms[side], t = m[side].name;
      const n = (k: number) => `${k === fm.length ? "at least " : ""}${numberWord(k)}`;
      if (side === w) {
        const winless = run(fm, (x) => x !== "W"), lost = run(fm, (x) => x === "L");
        // A higher-placed side winning at home is the expected result: its run
        // ending counts only when long, and never outranks a real upset.
        const o = m[l!];
        const favourite = side === "home" && m[side].rank_before != null && o.rank_before != null && m[side].rank_before! < o.rank_before!;
        if (lost >= (favourite ? 4 : 3)) add("run_ended", favourite ? lost - 1 : lost + 2, `${t} had lost ${n(lost)} league games in a row`);
        else if (winless >= (favourite ? 5 : 4)) add("run_ended", favourite ? winless - 1 : winless + 1, `${t} had gone ${n(winless)} league games without a win`);
      } else {
        const wins = run(fm, (x) => x === "W");
        if (wins >= 3) add("run_ended", wins + 2, `${t}'s run of ${n(wins)} league wins ended`);
      }
    }
  }
  for (const side of ["home", "away"] as const) {
    const r = m.reds[side];
    if (r > 0 && side !== w) add("red_card", 4, `${m[side].name} had ${r === 1 ? "a man" : `${numberWord(r)} men`} sent off`);
  }
  if (!c.length) return null;
  c.sort((x, y) => y.score - x.score);
  const kinds = [...new Set(c.map((x) => x.kind))];
  const fact = w && l
    ? (w === "home" ? `${m.home.name} beat ${m.away.name} ${hs}-${as}` : `${m.away.name} won ${as}-${hs} at ${m.home.name}`)
    : `${m.home.name} ${hs}-${as} ${m.away.name}`;
  return { fixture_id: m.fixture_id, kinds, score: c[0].score + kinds.length - 1, fact, why: c[0].why };
}
