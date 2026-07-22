/* snake_case DB rows → camelCase domain types, plus the two display-time
   helpers the mappers need. Ported from the web app's lib/db.ts + lib/time.ts. */

import type {
  Doctor, Review, Appointment, Prescription, MedicalRecord,
  NotificationItem, ChatMessage, ChatThread, Specialty, Side, Row,
} from "./types";

export function shortTime(ts?: unknown): string {
  if (!ts) return "";
  const d = new Date(String(ts));
  return isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function relativeTime(ts?: unknown): string {
  if (!ts) return "";
  const t = new Date(String(ts)).getTime();
  if (isNaN(t)) return "";
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(t).toLocaleDateString();
}

export function mapDoctor(r: Row): Doctor {
  return {
    id: String(r.id),
    profile_id: String(r.profile_id ?? ""),
    name: String(r.name),
    specialty: String(r.specialty),
    specialtySlug: String(r.specialty_slug ?? ""),
    qualifications: String(r.qualifications ?? ""),
    experience: Number(r.experience ?? 0),
    rating: Number(r.rating ?? 0),
    reviews: Number(r.reviews ?? 0),
    fee: Number(r.fee ?? 0),
    location: String(r.location ?? ""),
    languages: (r.languages as string[]) ?? [],
    photo: String(r.photo ?? "#0070d1"),
    initials: String(r.initials ?? "DR"),
    verified: Boolean(r.verified),
    nextSlot: String(r.next_slot ?? ""),
    modes: (r.modes as Doctor["modes"]) ?? [],
    about: String(r.about ?? ""),
    tags: (r.tags as string[]) ?? [],
  };
}

export function mapReview(r: Row): Review {
  return {
    id: String(r.id),
    patient: String(r.patient ?? ""),
    initials: String(r.initials ?? ""),
    rating: Number(r.rating ?? 5),
    date: String(r.date_label ?? ""),
    body: String(r.body ?? ""),
    doctorId: (r.doctor_id as string) ?? undefined,
  };
}

export function mapAppointment(r: Row): Appointment {
  return {
    id: String(r.id),
    doctorId: String(r.doctor_id ?? ""),
    doctorName: String(r.doctor_name ?? ""),
    specialty: String(r.specialty ?? ""),
    patientName: String(r.patient_name ?? ""),
    date: String(r.date_label ?? ""),
    time: String(r.time_label ?? ""),
    mode: (r.mode as Appointment["mode"]) ?? "Video",
    status: (r.status as Appointment["status"]) ?? "Pending",
    fee: Number(r.fee ?? 0),
    reason: String(r.reason ?? ""),
  };
}

export function mapPrescription(r: Row): Prescription {
  return {
    id: String(r.id),
    doctorName: String(r.doctor_name ?? ""),
    specialty: String(r.specialty ?? ""),
    date: String(r.date_label ?? ""),
    diagnosis: String(r.diagnosis ?? ""),
    medicines: (r.medicines as Prescription["medicines"]) ?? [],
    tests: (r.tests as string[]) ?? [],
    notes: String(r.notes ?? ""),
  };
}

export function mapRecord(r: Row): MedicalRecord {
  return {
    id: String(r.id),
    title: String(r.title ?? ""),
    type: (r.type as MedicalRecord["type"]) ?? "Lab Report",
    date: String(r.date_label ?? ""),
    by: String(r.issued_by ?? ""),
    size: String(r.size ?? ""),
    url: r.file_url ? String(r.file_url) : undefined,
  };
}

export function mapNotification(r: Row): NotificationItem {
  const createdAt = r.created_at ? String(r.created_at) : undefined;
  return {
    id: String(r.id),
    title: String(r.title ?? ""),
    body: String(r.body ?? ""),
    time: createdAt ? relativeTime(createdAt) : String(r.time_label ?? ""),
    createdAt,
    kind: (r.kind as NotificationItem["kind"]) ?? "system",
    unread: Boolean(r.unread),
    appointmentId: r.appointment_id ? String(r.appointment_id) : undefined,
  };
}

export function mapSpecialty(r: Row): Specialty {
  return {
    slug: String(r.slug),
    name: String(r.name),
    icon: String(r.icon ?? ""),
    doctors: Number(r.doctors_count ?? 0),
    blurb: String(r.blurb ?? ""),
  };
}

export function mapChatMessage(m: Row, signedUrls?: Map<string, string>): ChatMessage {
  const path = m.attachment_path ? String(m.attachment_path) : "";
  return {
    id: String(m.id),
    from: (m.sender as Side) ?? "doctor",
    text: String(m.body ?? ""),
    time: shortTime(m.created_at),
    createdAt: String(m.created_at ?? ""),
    readAt: m.read_at ? String(m.read_at) : null,
    attachmentUrl: path ? signedUrls?.get(path) : undefined,
    attachmentName: m.attachment_name ? String(m.attachment_name) : undefined,
    attachmentType: m.attachment_type ? String(m.attachment_type) : undefined,
  };
}

export function mapChatThread(
  t: Row,
  msgs: Row[],
  perspective: Side,
  signedUrls?: Map<string, string>
): ChatThread {
  const doc = (t.doctor as Row) ?? {};
  const messages = msgs.map((m) => mapChatMessage(m, signedUrls));
  const otherSide = perspective === "patient" ? "doctor" : "patient";
  let unread = 0;
  for (let i = messages.length - 1; i >= 0 && messages[i].from === otherSide; i--) unread++;
  const lastTs = msgs.length ? msgs[msgs.length - 1].created_at : (t.updated_at ?? t.created_at);
  return {
    id: String(t.id),
    doctorId: String(t.doctor_id ?? ""),
    doctorName: String(doc.name ?? "Doctor"),
    doctorInitials: String(doc.initials ?? "DR"),
    doctorColor: String(doc.photo ?? "#0070d1"),
    specialty: String(doc.specialty ?? ""),
    patientName: String(t.patient_name ?? "Patient"),
    patientInitials: String(t.patient_initials ?? "P"),
    patientColor: String(t.patient_color ?? "#0070d1"),
    online: Boolean(t.online),
    lastActive: relativeTime(lastTs),
    unread,
    messages,
    hasMoreMessages: msgs.length >= CHAT_PAGE_SIZE,
  };
}

export const CHAT_PAGE_SIZE = 50;
