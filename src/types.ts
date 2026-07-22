/* Domain types — the API contract for the mobile app. Copied verbatim from the
   web app's lib/data.ts so the package is self-contained (the mobile repo won't
   have the web source). Keep in sync if the web types change. */

export type Specialty = {
  slug: string;
  name: string;
  icon: string;
  doctors: number;
  blurb: string;
};

export type Doctor = {
  id: string;
  profile_id?: string;
  name: string;
  specialty: string;
  specialtySlug: string;
  qualifications: string;
  experience: number;
  rating: number;
  reviews: number;
  fee: number;
  location: string;
  languages: string[];
  photo: string;
  initials: string;
  verified: boolean;
  nextSlot: string;
  modes: ("Video" | "Audio" | "Chat" | "In-person")[];
  about: string;
  tags: string[];
};

export type Review = {
  id: string;
  patient: string;
  initials: string;
  rating: number;
  date: string;
  body: string;
  doctorId?: string;
};

export type Appointment = {
  id: string;
  doctorId: string;
  doctorName: string;
  specialty: string;
  patientName: string;
  date: string;
  time: string;
  mode: "Video" | "Audio" | "Chat" | "In-person";
  status: "Upcoming" | "Completed" | "Pending" | "Cancelled";
  fee: number;
  reason: string;
};

export type Medicine = { name: string; dose: string; frequency: string; duration: string };

export type Prescription = {
  id: string;
  doctorName: string;
  specialty: string;
  date: string;
  diagnosis: string;
  medicines: Medicine[];
  tests: string[];
  notes: string;
};

export type MedicalRecord = {
  id: string;
  title: string;
  type: "Lab Report" | "Prescription" | "Scan" | "Discharge Summary" | "Vaccination";
  date: string;
  by: string;
  size: string;
  url?: string;
};

export type NotificationItem = {
  id: string;
  title: string;
  body: string;
  time: string;
  kind: "appointment" | "prescription" | "payment" | "system";
  unread: boolean;
  createdAt?: string;
  appointmentId?: string;
};

export type ChatMessage = {
  id: string;
  from: "patient" | "doctor";
  text: string;
  time: string;
  createdAt?: string;
  readAt?: string | null;
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentType?: string;
};

export type ChatThread = {
  id: string;
  doctorId: string;
  doctorName: string;
  doctorInitials: string;
  doctorColor: string;
  specialty: string;
  patientName: string;
  patientInitials: string;
  patientColor: string;
  online: boolean;
  lastActive: string;
  unread: number;
  messages: ChatMessage[];
  hasMoreMessages?: boolean;
};

export type Role = "patient" | "doctor" | "admin";
export type Side = "patient" | "doctor";
export type NotificationKind = NotificationItem["kind"];

export type Row = Record<string, unknown>;
