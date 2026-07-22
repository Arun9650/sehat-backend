/* Trust-boundary validation + the two shared security-definer RPC wrappers
   (rate limiting, audit). Ported from lib/validate.ts, lib/rateLimit.ts,
   lib/audit.ts — kept because these are security concerns, not boilerplate. */

import type { SupabaseClient } from "@supabase/supabase-js";

export function required(v: string, label: string): string | null {
  return v && v.trim() ? null : `${label} is required.`;
}
export function maxLen(v: string, n: number, label: string): string | null {
  return (v ?? "").length <= n ? null : `${label} is too long (max ${n}).`;
}
export function oneOf<T extends readonly string[]>(v: string, opts: T, label: string): string | null {
  return (opts as readonly string[]).includes(v) ? null : `${label} is invalid.`;
}
export function isEmail(v: string): string | null {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : "Enter a valid email address.";
}
export function minPassword(v: string): string | null {
  return v.length >= 8 ? null : "Password must be at least 8 characters.";
}
export function firstError(...errs: (string | null)[]): string | null {
  return errs.find(Boolean) ?? null;
}

/** Consume one unit of the caller's budget; false = over limit. Fail-open on
 *  infra error so a limiter outage never locks users out. RPC: check_rate_limit (0019). */
export async function allowAction(
  sb: SupabaseClient,
  action: string,
  limit: number,
  windowSec: number
): Promise<boolean> {
  try {
    const { data, error } = await sb.rpc("check_rate_limit", {
      p_action: action,
      p_limit: limit,
      p_window_seconds: windowSec,
    });
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}

/** Best-effort audit append (security-definer log_audit RPC, 0016). Never throws. */
export async function logAudit(
  sb: SupabaseClient,
  action: string,
  targetType: string,
  targetId: string | null,
  meta: Record<string, unknown> = {}
): Promise<void> {
  try {
    await sb.rpc("log_audit", {
      p_action: action,
      p_target_type: targetType,
      p_target_id: targetId,
      p_meta: meta,
    });
  } catch {
    /* best-effort */
  }
}
