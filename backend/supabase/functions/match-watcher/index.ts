// match-watcher/index.ts
// Goal Digger — Polls API-Football every 1 min for fixture status across
// ALL active leagues (PL + WC), detects transitions to "finished", and
// fires the gd-matchday Claude Code Routine for both teams in the match.
//
// V2.0: parameterised across leagues. Reads `SELECT DISTINCT league_id FROM
// teams` at request time, so new leagues (Euros, FA Cup, etc.) added to
// the teams table get watched automatically without code changes.
//
// State lives in match_status_state (migration 007). On first observation
// of a fixture (no prior row), we record the state but do NOT fire the
// routine — only fire on a transition we observe firsthand. Prevents
// mass-firing on initial deploy when several matches are already FT.
//
// Schedule: every 1 min via pg_cron (see migration 017).

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { requireServiceAuth } from "../_shared/require-service-auth.ts";
import { handleRequest } from "./tick.ts";

serve(async (req) => {
  // Caller-auth gate (see _shared/require-service-auth.ts). Server-only
  // function — rejects anon-key / no-auth callers; accepts the service
  // key that triggerFunction + pg_cron present.
  const denied = requireServiceAuth(req);
  if (denied) return denied;
  try {
    return await handleRequest(req);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const stack = e instanceof Error ? e.stack : undefined;
    // Stack stays server-side. HTTP response only carries the message so
    // any future stack frames that mention env-derived URLs or sandbox
    // paths don't leak via the response body.
    console.error("match-watcher unhandled:", msg, stack);
    return new Response(
      JSON.stringify({ error: "unhandled", message: msg }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
});
