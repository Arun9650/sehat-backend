/* Medical records — patient upload + read, doctor read-one-patient. The bucket
   is private (0011): we store only the path and mint short-lived signed URLs per
   read. Ported from lib/db.ts + lib/actions/records.ts.

   On React Native, turn a file URI into a Blob first:
     const blob = await (await fetch(uri)).blob();
   then pass it to uploadRecord. */

import { sb, currentUserId } from "./client";
import { mapRecord } from "./mappers";
import { firstError, maxLen, oneOf, logAudit } from "./guards";
import type { MedicalRecord, Row } from "./types";

const RECORD_TYPES = ["Lab Report", "Prescription", "Scan", "Discharge Summary", "Vaccination"] as const;
const MAX_BYTES = 15 * 1024 * 1024;

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const kb = n / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

async function withSignedUrls(bucket: string, rows: Row[]): Promise<MedicalRecord[]> {
  const paths = rows.map((r) => r.file_path).filter(Boolean) as string[];
  const signed = new Map<string, string>();
  if (paths.length) {
    const { data: urls } = await sb().storage.from(bucket).createSignedUrls(paths, 3600);
    for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl);
  }
  return rows.map((r) => {
    const rec = mapRecord(r);
    const path = r.file_path ? String(r.file_path) : "";
    return { ...rec, url: path ? signed.get(path) : rec.url };
  });
}

/** The signed-in patient's records (their own + seeded demo rows), with signed URLs. */
export async function getMyRecords(): Promise<MedicalRecord[]> {
  const userId = await currentUserId();
  const filter = userId ? `patient_id.eq.${userId},patient_id.is.null` : `patient_id.is.null`;
  const { data } = await sb().from("medical_records").select("*").or(filter);
  return withSignedUrls("medical-records", (data ?? []) as Row[]);
}

/** Doctor reads ONE patient's uploaded records. RLS (0015) scopes to their own patients. */
export async function getPatientRecords(patientId: string): Promise<MedicalRecord[]> {
  if (!patientId) return [];
  const { data } = await sb().from("medical_records").select("*").eq("patient_id", patientId);
  return withSignedUrls("medical-records", (data ?? []) as Row[]);
}

/** Patient uploads a record file. Path is namespaced by user id (storage insert
    policy enforces the first segment). */
export async function uploadRecord(input: {
  blob: Blob;
  name: string;
  type: string; // one of RECORD_TYPES
  contentType?: string;
  size: number;
  title?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!input.blob || input.size === 0) return { ok: false, error: "Choose a file to upload." };
  if (input.size > MAX_BYTES) return { ok: false, error: "File is too large (max 15 MB)." };
  const title = (input.title ?? "").trim();
  const bad = firstError(maxLen(title, 120, "Title"), oneOf(input.type, RECORD_TYPES, "Type"));
  if (bad) return { ok: false, error: bad };

  const { data: { user } } = await sb().auth.getUser();
  if (!user?.id) return { ok: false, error: "Please sign in to upload records." };

  const safeName = input.name.replace(/[^\w.\-]+/g, "_");
  const path = `${user.id}/${Date.now()}-${safeName}`;
  const { error: upErr } = await sb().storage.from("medical-records")
    .upload(path, input.blob, { contentType: input.contentType || undefined });
  if (upErr) return { ok: false, error: "Couldn't upload the file. Please try again." };

  const meta = user.user_metadata ?? {};
  const { error: insErr } = await sb().from("medical_records").insert({
    patient_id: user.id,
    title: title || input.name,
    type: input.type,
    date_label: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    issued_by: (meta.full_name as string) || "You",
    size: formatBytes(input.size),
    file_path: path,
  });
  if (insErr) return { ok: false, error: "Couldn't save the record. Please try again." };
  await logAudit(sb(), "record.upload", "medical_record", null, { title: title || input.name, type: input.type });
  return { ok: true };
}
