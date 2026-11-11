// match-watcher/context.ts — the state tick.ts hands to the phases it runs per fixture.

import type { getSupabaseClient } from "../_shared/supabase-client.ts";
import type { StoredGoalEvent } from "../_shared/goal-push.ts";
import type { SideStats } from "../_shared/last-match.ts";
import type { Ruling } from "./var-correction.ts";
import type { ApiFixture } from "./feed.ts";
import type { sendPlayingTeamPush } from "./push.ts";

/// Built once per tick in handleRequest.
export interface TickCtx {
  supabase: ReturnType<typeof getSupabaseClient>;
  apiFootballKey: string;
  routineUrl: string | undefined;
  routineToken: string | undefined;
  matchdayConfigured: boolean;
  activeTeamIds: Set<string>;
  teamIdMap: Map<number, string>;
  apiIdBySlug: Map<string, number>;
  ourClubApiIds: Set<number>;
  liveMeta: (teamId: string) => { name: string; flag: string } | null;
  /// Counter for the tick summary (fires_dispatched).
  firesDispatched: number;
}

/// Built once per fixture, just before the matchday fire. The phases write the
/// mutable fields and push to the queues; tick.ts reads them for the state
/// upsert and flushes the queues only after that upsert succeeded.
export interface FixtureCtx {
  fx: ApiFixture;
  fixtureId: number;
  rawStatus: string;
  status: string;
  homeApiId: number;
  awayApiId: number;
  homeTeamId: string;
  awayTeamId: string;
  homeGoals: number | null;
  awayGoals: number | null;
  kickoffTime: string;
  fixtureLeagueId: number;
  /// The match_status_state row as tick.ts selects it; its columns come back untyped.
  // deno-lint-ignore no-explicit-any
  prior: Record<string, any> | null;
  shouldFireMatchday: boolean;
  elapsed: number | null;
  isLive: boolean;
  briefsFired: string[];
  /// Per-perspective gd-matchday fire success; fired_finished_at is set only when both are true.
  homeFireOk: boolean;
  awayFireOk: boolean;
  /// Live-box scorers (068): set ONLY on a tick that fetched /fixtures/events
  /// (i.e. a detected goal). Stays null on quiet ticks so the upsert leaves
  /// match_status_state.goal_events untouched rather than clobbering it.
  goalEventsStored: StoredGoalEvent[] | null;
  /// The full-time /fixtures/statistics reading, reused by the live take.
  ftStats: Map<number, SideStats> | undefined;
  stateMarkers: string[];
  /// A goal ruled out whose lower score held for two polls (var-correction.ts); alerts.ts queues its push.
  varRuling: Ruling | null;
  wcResultItemIds: Record<string, string>;
  pendingAlertPushes: Array<{ args: Parameters<typeof sendPlayingTeamPush>[1]; isGoal: boolean }>;
  pendingTournamentItems: Array<Record<string, unknown>>;
}
