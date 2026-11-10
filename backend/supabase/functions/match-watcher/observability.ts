// match-watcher/observability.ts — best-effort pipeline_health rows (routine fires, LA sends, watch).

import { getSupabaseClient } from "../_shared/supabase-client.ts";
import { fanOutRow } from "../_shared/pipeline-logger.ts";
import { type APNsEnvironment, type ChannelResult } from "../_shared/apns-client.ts";
import { type LaAudience } from "../_shared/la-notes.ts";

// V2.x observability: record every routine-fire attempt into pipeline_health.
// stage = 'matchday_fire' | 'live_brief_fire' | 'consequence_fire'. Captures
// success, failure (non-2xx from the routine API, or DB error on the
// consequence INSERT), and throws (network errors). The observability rule
// is: never let a hop fail silently — every attempt produces a row.
//
// Wrapped in try/catch so a logging failure can never break the actual
// fire loop. logging is best-effort.
export async function logFire(
  supabase: ReturnType<typeof getSupabaseClient>,
  args: {
    stage: "matchday_fire" | "live_brief_fire" | "consequence_fire";
    teamId: string;
    fixtureId: number;
    trigger?: string; // "HT" for live_brief; consequence_type for consequence_fire; absent for matchday
    httpStatus: number | null;
    success: boolean;
    threw: boolean;
    bodyExcerpt: string | null;
    /**
     * Optional explicit status override. Used by consequence_fire to
     * distinguish "INSERT inserted a new row" (success) from "INSERT
     * deduplicated against the partial unique index" (skipped). Without
     * this, every detector run that re-detects a still-true consequence
     * would log as failure.
     */
    status?: "success" | "failure" | "skipped";
    /// Overrides the derived error_class/message (matchday not configured).
    errorClass?: string;
    message?: string;
  },
): Promise<void> {
  try {
    const target = args.trigger
      ? `${args.stage}:${args.teamId}:${args.fixtureId}:${args.trigger}`
      : `${args.stage}:${args.teamId}:${args.fixtureId}`;
    const status = args.status ?? (args.success ? "success" : "failure");

    // Single dispatch off status. The failure branch still has to peek
    // at args.threw to distinguish network errors from non-2xx HTTP.
    const meta: { error_class: string; message: string | null } =
      status === "success"
        ? { error_class: "success", message: null }
        : status === "skipped"
          ? { error_class: "success", message: "Deduplicated against existing consequence row" }
          : args.threw
            ? { error_class: "fire_threw", message: "Network error reaching routine API" }
            : { error_class: "fire_failed", message: `Routine API returned non-2xx: ${args.httpStatus}` };

    await supabase.from("pipeline_health").insert({
      team_id: args.teamId,
      stage: args.stage,
      status,
      target,
      http_status: args.httpStatus,
      response_excerpt: args.bodyExcerpt,
      error_class: args.errorClass ?? meta.error_class,
      message: args.message ?? meta.message,
    });
  } catch (e) {
    // Logging is best-effort. Don't break the fire loop.
    console.error("logFire failed (non-fatal):", e);
  }
}

/// One la_send row for a channel create or delete:
/// target la:<fixture>:<op>:channel:<env>:<audience>. Best-effort, never throws.
export async function logLaChannelOp(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  fixtureId: number,
  op: "create" | "delete",
  env: APNsEnvironment,
  res: ChannelResult,
  audience: LaAudience,
): Promise<void> {
  try {
    await supabase.from("pipeline_health").insert({
      stage: "la_send",
      target: `la:${fixtureId}:${op}:channel:${env}:${audience}`,
      ...fanOutRow(`la channel ${op} ${env}`, [res]),
    });
  } catch (e) {
    console.warn("la channel row insert threw (non-fatal):", e instanceof Error ? e.message : String(e));
  }
}

/// One pipeline_health row per Live Activity fan-out (stage la_send, migration
/// 150): target la:<fixture>:<event>:p<priority>[:sweep], so the updates a
/// match cost can be counted by priority. Best-effort, never throws.
export async function logLaSend(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  fixtureId: number | null,
  event: string,
  priority: number,
  results: Array<{ success: boolean; status?: number; reason?: string }>,
  source?: string,
): Promise<void> {
  if (results.length === 0) return;
  try {
    const { error } = await supabase.from("pipeline_health").insert({
      stage: "la_send",
      target: `la:${fixtureId ?? "none"}:${event}:p${priority}${source ? `:${source}` : ""}`,
      ...fanOutRow(`la ${event} p${priority}`, results),
    });
    if (error) console.warn("la_send row insert failed (non-fatal):", error.message);
  } catch (e) {
    console.warn("la_send row insert threw (non-fatal):", e instanceof Error ? e.message : String(e));
  }
}

/// Best-effort aggregated pipeline_health row for a match-watcher run
/// (stage 'watch', mig 080). Never throws — observability must not take the
/// watcher down with it.
export async function logWatchRow(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  status: "success" | "partial" | "failure",
  summary: Record<string, unknown>,
  reason: string,
): Promise<void> {
  try {
    await supabase.from("pipeline_health").insert({
      stage: "watch",
      status,
      target: `watch:${(summary.date as string) ?? new Date().toISOString().slice(0, 10)}:${reason}`,
      message: JSON.stringify(summary).slice(0, 2000),
    });
  } catch (e) {
    console.warn("match-watcher: watch row insert failed (non-fatal):", e instanceof Error ? e.message : String(e));
  }
}
