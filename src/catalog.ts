/* Public catalog reads — doctors, specialties, reviews, availability. Ported
   from lib/db.ts, minus the mock fallback and Next unstable_cache (both are
   web-only). RLS makes these world-readable, so a signed-out browse works. */

import { sb } from "./client";
import { mapDoctor, mapReview, mapSpecialty } from "./mappers";
import type { Doctor, Review, Specialty, Row } from "./types";

export type DoctorQuery = {
  q?: string;
  specialties?: string[];
  modes?: string[];
  maxFee?: number;
  minRating?: number;
  sort?: string;
  offset?: number;
  limit?: number;
};
export type DoctorPage = { doctors: Doctor[]; total: number };
export const DOCTOR_PAGE_SIZE = 9;

export async function getSpecialties(): Promise<Specialty[]> {
  const { data } = await sb().from("specialties").select("*");
  return (data ?? []).map(mapSpecialty);
}

export async function getDoctors(): Promise<Doctor[]> {
  const { data } = await sb().from("doctors").select("*").order("rating", { ascending: false });
  return (data ?? []).map(mapDoctor);
}

export async function getFeaturedDoctors(): Promise<Doctor[]> {
  return (await getDoctors()).slice(0, 4);
}

/** Paginated server-side search. Clamps every field at the trust boundary and
    sanitises the free-text query before it reaches PostgREST's .or() grammar
    (same injection guard as the web app). */
export async function searchDoctors(query: DoctorQuery): Promise<DoctorPage> {
  const offset = Math.max(0, Math.min(10000, Math.floor(query.offset ?? 0)));
  const limit = Math.max(1, Math.min(24, Math.floor(query.limit ?? DOCTOR_PAGE_SIZE)));
  let sel = sb().from("doctors").select("*", { count: "exact" });

  const safeQ = (query.q ?? "").slice(0, 100).replace(/[,()%*\\:]/g, " ").trim();
  if (safeQ) sel = sel.or(`name.ilike.%${safeQ}%,specialty.ilike.%${safeQ}%`);
  if (query.specialties?.length) sel = sel.in("specialty", query.specialties.slice(0, 20));
  if (query.modes?.length) sel = sel.overlaps("modes", query.modes.slice(0, 8));
  if (query.maxFee != null) sel = sel.lte("fee", Math.max(0, Math.min(100000, query.maxFee)));
  if (query.minRating) sel = sel.gte("rating", Math.max(0, Math.min(5, query.minRating)));

  if (query.sort === "Lowest price") sel = sel.order("fee", { ascending: true });
  else if (query.sort === "Most experienced") sel = sel.order("experience", { ascending: false });
  else if (query.sort === "Soonest available") sel = sel.order("next_slot", { ascending: true });
  else sel = sel.order("rating", { ascending: false });

  const { data, count } = await sel.range(offset, offset + limit - 1);
  return { doctors: (data ?? []).map(mapDoctor), total: count ?? 0 };
}

export async function getDoctor(id: string): Promise<Doctor | null> {
  const { data } = await sb().from("doctors").select("*").eq("id", id).maybeSingle();
  return data ? mapDoctor(data) : null;
}

export async function getReviews(doctorId?: string): Promise<Review[]> {
  let q = sb().from("reviews").select("*");
  if (doctorId) q = q.eq("doctor_id", doctorId);
  const { data } = await q;
  return (data ?? []).map(mapReview);
}

export type AvailabilityDay = { day: string; enabled: boolean; slots: string[] };

/** A doctor's saved weekly availability. Empty => nothing saved yet. */
export async function getDoctorAvailability(doctorId: string): Promise<AvailabilityDay[]> {
  if (!doctorId) return [];
  const { data } = await sb().from("availability").select("day, enabled, slots").eq("doctor_id", doctorId);
  return (data ?? []).map((r: Row) => ({
    day: String(r.day),
    enabled: Boolean(r.enabled),
    slots: Array.isArray(r.slots) ? (r.slots as string[]) : [],
  }));
}
