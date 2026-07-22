/* Profile + plan. Ported from lib/actions/profile.ts. Name/initials are mirrored
   into auth metadata so the app shell reflects changes immediately. Plan lives in
   user_metadata (no migration), same as role. */

import { sb } from "./client";
import { firstError, required, maxLen, logAudit } from "./guards";

type Result = { ok: boolean; error?: string };

function initialsFrom(name: string, fallback: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return fallback;
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

export async function updateProfile(input: { full_name: string; phone: string; dob: string; gender: string }): Promise<Result> {
  const full_name = input.full_name.trim();
  const err = firstError(required(full_name, "Name"), maxLen(full_name, 100, "Name"), maxLen(input.phone, 30, "Phone"), maxLen(input.gender, 20, "Gender"));
  if (err) return { ok: false, error: err };

  const { data: { user } } = await sb().auth.getUser();
  if (!user) return { ok: false, error: "You're not signed in." };

  const initials = initialsFrom(full_name, (user.email ?? "AH").slice(0, 2).toUpperCase());
  const { error } = await sb().from("profiles").update({
    full_name, phone: input.phone.trim() || null, dob: input.dob || null, gender: input.gender || null, initials,
  }).eq("id", user.id);
  if (error) return { ok: false, error: error.message };

  await sb().auth.updateUser({ data: { full_name, initials } });
  await logAudit(sb(), "profile.update", "profile", user.id, {});
  return { ok: true };
}

/** Subscribe to / cancel Aria Plus. ponytail: no real payment yet — wire a
    processor (and current_period_end) here when payments go live. */
export async function setPlan(plan: "plus" | "free"): Promise<Result> {
  if (plan !== "plus" && plan !== "free") return { ok: false, error: "Invalid plan." };
  const { data: { user } } = await sb().auth.getUser();
  if (!user) return { ok: false, error: "You're not signed in." };
  const { error } = await sb().auth.updateUser({ data: { plan } });
  if (error) return { ok: false, error: error.message };
  await logAudit(sb(), plan === "plus" ? "plan.subscribe" : "plan.cancel", "profile", user.id, { plan });
  return { ok: true };
}
