// team-page-generator/index.ts
// Goal Digger — Generates and updates team page content for the "His Team" tab
// Two modes: "full" (Claude regeneration) and "dynamic_only" (structured data only)
//
// ⚠️ COST WARNING ⚠️
// "full" mode calls Anthropic at ~$0.045/team (Sonnet 4.5). The 2026-05-20
// 50-team basics backfill via this endpoint burned ~$4-5 and bottomed the
// API balance. Cross-team backfills MUST go through SQL (if the data is
// already in raw_fetch_logs) or a one-off claude.ai routine — NOT a loop
// over this endpoint. See /BACKFILL_RULES.md before scripting anything
// that fires this in bulk. "dynamic_only" mode is safe — no Claude call.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { getSupabaseClient } from "../_shared/supabase-client.ts";
import { logPipelineEvent } from "../_shared/pipeline-logger.ts";
import { requireServiceAuth } from "../_shared/require-service-auth.ts";
import type { Team } from "../_shared/types.ts";
import { updateDynamicFields } from "./dynamic-club.ts";
import { generateFullPage } from "./full-page.ts";
import type { TeamPageRequest } from "./types.ts";

// ============================================================
// MAIN
// ============================================================

serve(async (req) => {
  // Caller-auth gate — this function makes paid Claude calls. Without it,
  // anyone with the anon key (shipped in the app) could loop POSTs and
  // drain the Anthropic balance. All legit callers (data-fetcher +
  // content-generator via triggerFunction) send the service key.
  const denied = requireServiceAuth(req);
  if (denied) return denied;

  const startTime = Date.now();
  const supabase = getSupabaseClient();

  try {
    const payload: TeamPageRequest = await req.json();
    const { mode, team_id } = payload;

    // COST-1 (CLAUDE.md hard rule): `full` mode calls Claude PER TEAM. A full run
    // with no team_id loops every team — the exact paid-API-loop-across-teams the
    // rule forbids; that work belongs in a claude.ai routine, not an Edge cron.
    // (The legacy weekly `team-page-refresh` cron that did this no longer exists
    // in cron.job.) Refuse it so a stray invocation or a re-applied legacy
    // migration can't bottom the API balance. Single-team full and the
    // deterministic dynamic_only batch are unaffected.
    if (mode === "full" && !team_id) {
      return new Response(
        JSON.stringify({
          error:
            "Refused: full mode requires team_id. Bulk full regeneration across all teams calls Claude per team (paid API) and must run as a claude.ai routine, not this Edge function. See BACKFILL_RULES.md / CLAUDE.md.",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    // Get teams to process
    let teams: Team[];
    if (team_id) {
      const { data } = await supabase.from("teams").select("*").eq("id", team_id).single();
      if (!data) throw new Error(`Team not found: ${team_id}`);
      teams = [data];
    } else {
      // is_active filter skips relegated clubs (mig 074) in the all-teams
      // dynamic_only batch.
      const { data } = await supabase.from("teams").select("*").eq("is_active", true).order("id");
      teams = data ?? [];
    }

    const results: Record<string, string> = {};

    for (const team of teams) {
      try {
        if (mode === "full") {
          await generateFullPage(supabase, team, startTime);
          results[team.id] = "full_updated";
        } else {
          await updateDynamicFields(supabase, team);
          results[team.id] = "dynamic_updated";
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(`Error processing ${team.id}:`, msg);
        results[team.id] = `error: ${msg}`;

        await logPipelineEvent(supabase, {
          team_id: team.id,
          stage: "generate",
          status: "failure",
          duration_ms: Date.now() - startTime,
          message: `team-page-generator (${mode}): ${msg}`,
          content_item_id: null,
        });
      }

      // Small delay between teams to avoid rate limits (full mode only)
      if (mode === "full" && teams.length > 1) {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }

    return new Response(JSON.stringify({ success: true, results }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("team-page-generator error:", message);

    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
