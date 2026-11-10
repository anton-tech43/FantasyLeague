// team-page-generator/types.ts
// Split out of index.ts (pure move, no logic changes).



// ============================================================
// TYPES
// ============================================================

export interface TeamPageRequest {
  mode: "full" | "dynamic_only";
  team_id?: string; // If omitted, process all teams
}

export interface RawFetchLog {
  source: string;
  data: unknown;
}
