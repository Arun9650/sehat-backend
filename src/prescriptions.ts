/* Prescriptions — patient read + doctor issue. Ported from lib/db.ts +
   lib/actions/data.ts. RLS (0012) allows issuing only by doctors. */

import { sb, currentUserId } from "./client";
import { mapPrescription } from "./mappers";
import { firstError, maxLen, logAudit } from "./guards";
import { createNotification } from "./notifications";
import type { Prescription, Medicine } from "./types";

type Result = { ok: boolean; error?: string };

/** The signed-in patient's prescriptions (their own + seeded demo rows), newest first. */
export async function getMyPrescriptions(): Promise<Prescription[]> {
  const userId = await currentUserId();
  const filter = userId ? `patient_id.eq.${userId},patient_id.is.null` : `patient_id.is.null`;
  const { data } = await sb().from("prescriptions").select("*").or(filter).order("created_at", { ascending: false });
  return (data ?? []).map(mapPrescription);
}

/** Doctor issues a prescription; notifies the patient. Optionally links it to an
    appointment (issued during a consultation). */
export async function issuePrescription(input: {
  patientId?: string;
  appointmentId?: string;
  doctorName: string;
  specialty: string;
  diagnosis: string;
  medicines: Medicine[];
  tests: string[];
  notes: string;
}): Promise<Result & { prescription?: Prescription }> {
  const bad = firstError(maxLen(input.diagnosis, 500, "Diagnosis"), maxLen(input.notes, 2000, "Notes"));
  if (bad || input.medicines.length > 50) return { ok: false, error: bad ?? "Too many medicines." };

  const dateLabel = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const { data: row, error } = await sb().from("prescriptions").insert({
    patient_id: input.patientId ?? null,
    appointment_id: input.appointmentId ?? null,
    doctor_name: input.doctorName,
    specialty: input.specialty,
    date_label: dateLabel,
    diagnosis: input.diagnosis,
    medicines: input.medicines,
    tests: input.tests,
    notes: input.notes,
  }).select("id").single();
  if (error) return { ok: false, error: "Couldn't issue the prescription. Please try again." };

  if (input.patientId) {
    await createNotification({
      userId: input.patientId,
      title: "New prescription available",
      body: `${input.doctorName} issued a prescription${input.diagnosis ? ` for ${input.diagnosis}` : ""}.`,
      kind: "prescription",
    });
  }
  await logAudit(sb(), "prescription.issue", "prescription", String(row?.id ?? ""), { patientId: input.patientId ?? null, diagnosis: input.diagnosis });
  return {
    ok: true,
    prescription: {
      id: String(row?.id ?? `rx-${Date.now()}`),
      doctorName: input.doctorName, specialty: input.specialty, date: dateLabel,
      diagnosis: input.diagnosis, medicines: input.medicines, tests: input.tests, notes: input.notes,
    },
  };
}
