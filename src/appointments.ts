/* Appointments — booking, listing, slot locking, status changes. Ported from
   lib/actions/data.ts. The atomic booking (appointment + doctor notification in
   one transaction) is the book_appointment RPC; the doctor's in-app notification
   is created inside that transaction and streams to them via Realtime.

   Device push to the doctor's phone is NOT sent here — it needs secret keys
   (server-only). It happens out-of-client: the push-fanout Edge Function fires
   on the notifications INSERT this transaction writes and delivers via Expo.
   See supabase/functions/push-fanout/. The in-app notification streams over
   Realtime regardless. */

import { sb, currentUserId } from "./client";
import { mapAppointment, shortTime } from "./mappers";
import { allowAction, logAudit, maxLen } from "./guards";
import { searchDoctors } from "./catalog";
import { createNotification } from "./notifications";
import type { Appointment } from "./types";

type Result = { ok: boolean; error?: string };

/** The signed-in patient's appointments, newest first. RLS scopes to them. */
export async function getMyAppointments(): Promise<Appointment[]> {
  const userId = await currentUserId();
  if (!userId) return [];
  const { data } = await sb()
    .from("appointments").select("*")
    .eq("patient_id", userId)
    .order("created_at", { ascending: false });
  return (data ?? []).map(mapAppointment);
}

/** Incoming requests for a doctor (excludes the doctor's own demo "You" rows). */
export async function getDoctorAppointments(doctorId: string): Promise<Appointment[]> {
  const { data } = await sb()
    .from("appointments").select("*")
    .eq("doctor_id", doctorId)
    .neq("patient_name", "You")
    .order("created_at", { ascending: false });
  return (data ?? []).map(mapAppointment);
}

/** Soft-lock a slot for 5 min while booking (PRD 6.4.1). Fail-open: only a real
    `false` (someone else holds it / already booked) blocks. */
export async function lockSlot(input: { doctorId: string; date: string; time: string }): Promise<{ ok: boolean; locked: boolean }> {
  if (!input.doctorId || !input.date || !input.time) return { ok: false, locked: false };
  try {
    const { data, error } = await sb().rpc("lock_slot", {
      p_doctor_id: input.doctorId, p_date_label: input.date, p_time_label: input.time,
    });
    if (error) return { ok: true, locked: true };
    return { ok: true, locked: data === true };
  } catch {
    return { ok: true, locked: true };
  }
}

export async function bookAppointment(input: {
  doctorId: string; doctorName: string; specialty: string;
  mode: string; date: string; time: string; fee: number; reason: string;
}): Promise<Result & { id?: string }> {
  const { data: { user } } = await sb().auth.getUser();
  if (!user?.id) return { ok: false, error: "Please sign in to book an appointment." };

  if (!input.doctorId || !input.date || !input.time || !input.mode) {
    return { ok: false, error: "Missing appointment details. Pick a slot and try again." };
  }
  const reasonErr = maxLen(input.reason, 1000, "Reason");
  if (reasonErr) return { ok: false, error: reasonErr };

  if (!(await allowAction(sb(), "book", 10, 3600))) {
    return { ok: false, error: "You're booking too frequently. Please try again in a little while." };
  }

  // Idempotency: reuse an existing pending/upcoming booking for the same slot.
  const { data: existing } = await sb()
    .from("appointments").select("id")
    .eq("patient_id", user.id).eq("doctor_id", input.doctorId)
    .eq("date_label", input.date).eq("time_label", input.time)
    .in("status", ["Pending", "Upcoming"]).limit(1).maybeSingle();
  if (existing) return { ok: true, id: String(existing.id) };

  const meta = user.user_metadata ?? {};
  const patientName = (meta.full_name as string) || (user.email ? user.email.split("@")[0] : "") || "Patient";

  const { data, error } = await sb().rpc("book_appointment", {
    p_doctor_id: input.doctorId, p_doctor_name: input.doctorName, p_specialty: input.specialty,
    p_patient_id: user.id, p_patient_name: patientName,
    p_date_label: input.date, p_time_label: input.time,
    p_mode: input.mode, p_fee: input.fee, p_reason: input.reason,
  });
  if (error) {
    if (error.code === "23505") {
      return { ok: false, error: "That time was just booked by someone else. Please choose another slot." };
    }
    return { ok: false, error: "Couldn't save your appointment. Please try again." };
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.appointment_id) return { ok: false, error: "Couldn't save your appointment. Please try again." };
  const id = String(row.appointment_id);
  await logAudit(sb(), "appointment.book", "appointment", id, { doctorId: input.doctorId, slot: `${input.date} ${input.time}`, mode: input.mode });
  return { ok: true, id };
}

/** Consult Now — match to the top-rated available doctor for the mode and book
    an instant slot. Returns a room id to open the consultation screen. */
export async function instantMatch(input: { mode: "Video" | "Audio" | "Chat"; specialty?: string }): Promise<{ ok: boolean; roomId?: string; doctorName?: string; error?: string }> {
  if (!["Video", "Audio", "Chat"].includes(input.mode)) return { ok: false, error: "Pick a consultation mode." };
  const { doctors } = await searchDoctors({
    modes: [input.mode], specialties: input.specialty ? [input.specialty] : undefined, sort: "rating", limit: 1,
  });
  const doc = doctors[0];
  if (!doc) return { ok: false, error: "No doctor is available for that choice right now. Try another mode or specialty." };
  const res = await bookAppointment({
    doctorId: doc.id, doctorName: doc.name, specialty: doc.specialty, mode: input.mode,
    date: "Today", time: shortTime(new Date().toISOString()), fee: doc.fee, reason: "Instant consultation",
  });
  if (!res.ok) return { ok: false, error: res.error || "Couldn't start your consultation. Please try again." };
  return { ok: true, roomId: res.id, doctorName: doc.name };
}

/** Patient cancels their own appointment; notifies the doctor. */
export async function cancelMyAppointment(id: string): Promise<Result> {
  if (!id) return { ok: false };
  const userId = await currentUserId();
  if (!userId) return { ok: false, error: "You're not signed in." };
  const { data: appt, error } = await sb()
    .from("appointments").update({ status: "Cancelled" })
    .eq("id", id).eq("patient_id", userId)
    .select("doctor_id, patient_name, date_label, time_label").maybeSingle();
  if (error || !appt) return { ok: false };
  await notifyDoctorOfChange(appt, "Appointment cancelled",
    `${appt.patient_name ?? "A patient"} cancelled their ${appt.date_label} ${appt.time_label} consultation.`);
  await logAudit(sb(), "appointment.cancel", "appointment", id, {});
  return { ok: true };
}

/** Patient reschedules to a new slot; notifies the doctor. */
export async function rescheduleAppointment(id: string, date: string, time: string): Promise<Result> {
  if (!id || !date || !time) return { ok: false };
  const userId = await currentUserId();
  if (!userId) return { ok: false, error: "You're not signed in." };
  const { data: appt, error } = await sb()
    .from("appointments").update({ date_label: date, time_label: time })
    .eq("id", id).eq("patient_id", userId)
    .select("doctor_id, patient_name").maybeSingle();
  if (error || !appt) return { ok: false };
  await notifyDoctorOfChange(appt, "Appointment rescheduled",
    `${appt.patient_name ?? "A patient"} moved their consultation to ${date} at ${time}.`);
  await logAudit(sb(), "appointment.reschedule", "appointment", id, { slot: `${date} ${time}` });
  return { ok: true };
}

/** Doctor accepts / declines / completes a request; notifies the patient. */
export async function updateAppointmentStatus(id: string, status: "Upcoming" | "Cancelled" | "Completed"): Promise<Result> {
  const { data: appt } = await sb()
    .from("appointments").update({ status }).eq("id", id)
    .select("patient_id, doctor_name").maybeSingle();
  if (appt?.patient_id && (status === "Upcoming" || status === "Cancelled")) {
    const confirmed = status === "Upcoming";
    const doctor = (appt.doctor_name as string) || "Your doctor";
    await createNotification({
      userId: appt.patient_id as string,
      title: confirmed ? "Appointment confirmed" : "Appointment declined",
      body: confirmed ? `${doctor} accepted your consultation request.` : `${doctor} is unavailable for the requested slot. Please pick another time.`,
      kind: "appointment",
    });
  }
  await logAudit(sb(), "appointment.status_change", "appointment", id, { status });
  return { ok: true };
}

/* Notify the doctor behind an appointment (via their linked auth profile). */
async function notifyDoctorOfChange(appt: { doctor_id?: unknown }, title: string, body: string): Promise<void> {
  if (!appt.doctor_id) return;
  const { data: doc } = await sb().from("doctors").select("profile_id").eq("id", appt.doctor_id).maybeSingle();
  if (doc?.profile_id) await createNotification({ userId: String(doc.profile_id), title, body, kind: "appointment" });
}
