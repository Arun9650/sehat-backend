/* Auth — mobile equivalent of lib/actions/auth.ts. The web version redirects;
   mobile returns { ok, error } and lets the app navigate. Sign-up metadata
   (role/initials/avatar) matches the web so the handle_new_user trigger builds
   the same profile row. */

import type { SupabaseClient, Session, User } from "@supabase/supabase-js";
import { sb } from "./client";
import { firstError, isEmail, minPassword, required, maxLen } from "./guards";
import type { Role } from "./types";

type Result = { ok: boolean; error?: string };
type SessionResult = Result & { session?: Session | null; needsEmailConfirm?: boolean };

function initialsFrom(name: string, email: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  if (parts.length === 1 && parts[0]) return parts[0].slice(0, 2).toUpperCase();
  return (email.slice(0, 2) || "AH").toUpperCase();
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

/* Backfill the public doctors catalog row for a doctor account (idempotent).
   Mirrors ensureDoctorRow in the web app so a doctor who signs up on mobile is
   immediately bookable. */
async function ensureDoctorRow(client: SupabaseClient, user: User): Promise<void> {
  const meta = user.user_metadata ?? {};
  const { data: existing } = await client
    .from("doctors").select("id").eq("profile_id", user.id).maybeSingle();
  if (existing) return;
  const fullName = (meta.full_name as string) || user.email || "Doctor";
  const specialty = (meta.specialty as string) || "General Physician";
  await client.from("doctors").insert({
    id: `${slugify(fullName) || "doctor"}-${user.id.slice(0, 6)}`,
    profile_id: user.id,
    name: fullName,
    specialty,
    qualifications: (meta.qualifications as string) || "",
    experience: Number(meta.experience) || 0,
    fee: Number(meta.fee) || 0,
    initials: (meta.initials as string) || initialsFrom(fullName, user.email ?? ""),
    photo: (meta.avatar_color as string) || "#0070d1",
    verified: true,
    next_slot: "Today",
    modes: ["Video", "Audio", "Chat"],
    languages: ["English"],
    about: `${fullName} is a ${specialty} on Aria Health.`,
  });
}

export async function signIn(email: string, password: string): Promise<SessionResult> {
  if (!email || !password) return { ok: false, error: "Enter your email and password." };
  const { data, error } = await sb().auth.signInWithPassword({ email: email.trim(), password });
  if (error) {
    const msg = error.message.toLowerCase();
    if (msg.includes("not confirmed") || msg.includes("confirm")) {
      return { ok: false, error: "Please confirm your email before signing in.", needsEmailConfirm: true };
    }
    return { ok: false, error: msg.includes("invalid") ? "Incorrect email or password." : error.message };
  }
  const role = (data.user?.user_metadata?.role as string) ?? "patient";
  if (role === "doctor" && data.user) await ensureDoctorRow(sb(), data.user);
  return { ok: true, session: data.session };
}

export async function signUpPatient(input: {
  email: string; password: string; fullName: string;
}): Promise<SessionResult> {
  const fullName = input.fullName.trim();
  const bad = firstError(isEmail(input.email), minPassword(input.password), required(fullName, "Full name"), maxLen(fullName, 100, "Full name"));
  if (bad) return { ok: false, error: bad };
  const { data, error } = await sb().auth.signUp({
    email: input.email, password: input.password,
    options: { data: { full_name: fullName, role: "patient", initials: initialsFrom(fullName, input.email), avatar_color: "#0070d1" } },
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true, session: data.session, needsEmailConfirm: !data.session };
}

export async function signUpDoctor(input: {
  email: string; password: string; fullName: string;
  specialty?: string; experience?: number; fee?: number; qualifications?: string;
}): Promise<SessionResult> {
  const fullName = input.fullName.trim();
  const bad = firstError(isEmail(input.email), minPassword(input.password), required(fullName, "Full name"), maxLen(fullName, 100, "Full name"));
  if (bad) return { ok: false, error: bad };
  const { data, error } = await sb().auth.signUp({
    email: input.email, password: input.password,
    options: {
      data: {
        full_name: fullName, role: "doctor",
        initials: initialsFrom(fullName, input.email), avatar_color: "#0070d1",
        specialty: input.specialty || "General Physician",
        experience: input.experience ?? 0, fee: input.fee ?? 0,
        qualifications: input.qualifications ?? "",
      },
    },
  });
  if (error) return { ok: false, error: error.message };
  if (data.user && data.session) await ensureDoctorRow(sb(), data.user);
  return { ok: true, session: data.session, needsEmailConfirm: !data.session };
}

export async function signOut(): Promise<Result> {
  const { error } = await sb().auth.signOut({ scope: "local" });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function getSession(): Promise<Session | null> {
  const { data } = await sb().auth.getSession();
  return data.session;
}

export type SessionUser = { id: string; email: string; role: Role; fullName: string; initials: string; plan: "free" | "plus" };

export async function getSessionUser(): Promise<SessionUser | null> {
  const { data } = await sb().auth.getUser();
  const u = data.user;
  if (!u) return null;
  const m = u.user_metadata ?? {};
  return {
    id: u.id,
    email: u.email ?? "",
    role: (m.role as Role) ?? "patient",
    fullName: (m.full_name as string) ?? "",
    initials: (m.initials as string) ?? "AH",
    plan: (m.plan as "free" | "plus") ?? "free",
  };
}

/** Subscribe to auth changes (sign-in/out, token refresh). Returns an unsubscribe fn. */
export function onAuthChange(cb: (session: Session | null) => void): () => void {
  const { data } = sb().auth.onAuthStateChange((_e, session) => cb(session));
  return () => data.subscription.unsubscribe();
}

export async function resendConfirmation(email: string): Promise<Result> {
  const { error } = await sb().auth.resend({ type: "signup", email: email.trim() });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function requestPasswordReset(email: string): Promise<Result> {
  // Always report ok — never reveal whether an account exists.
  await sb().auth.resetPasswordForEmail(email.trim());
  return { ok: true };
}

export async function changePassword(newPassword: string): Promise<Result> {
  if (newPassword.length < 8) return { ok: false, error: "Password must be at least 8 characters." };
  const { error } = await sb().auth.updateUser({ password: newPassword });
  return error ? { ok: false, error: error.message } : { ok: true };
}
