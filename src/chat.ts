/* Doctor ↔ patient chat — threads, send, read receipts, pagination, attachments.
   Ported from lib/db.ts + lib/actions/data.ts. Attachments live in the private
   chat-attachments bucket (path <threadId>/…, enforced by storage RLS); URLs are
   signed per read. Realtime message streaming is in realtime.ts. */

import { sb, currentUserId } from "./client";
import { mapChatMessage, mapChatThread, CHAT_PAGE_SIZE } from "./mappers";
import { firstError, required, maxLen, oneOf, allowAction, logAudit } from "./guards";
import type { ChatMessage, ChatThread, Side, Row } from "./types";

const DEMO_PATIENT_NAME = "Alex Morgan";

async function signAttachmentUrls(rows: Row[]): Promise<Map<string, string>> {
  const paths = rows.map((r) => r.attachment_path).filter(Boolean) as string[];
  const signed = new Map<string, string>();
  if (!paths.length) return signed;
  const { data: urls } = await sb().storage.from("chat-attachments").createSignedUrls(paths, 3600);
  for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl);
  return signed;
}

/** Threads for one side. "patient": the signed-in patient's own + demo threads.
    "doctor": every thread addressed to `doctorId`. */
export async function getChatThreads(perspective: Side, opts: { doctorId?: string } = {}): Promise<ChatThread[]> {
  let q = sb().from("chat_threads").select("*, doctor:doctors(name, initials, photo, specialty)");
  if (perspective === "patient") {
    const userId = await currentUserId();
    q = userId
      ? q.or(`patient_id.eq.${userId},patient_name.eq.${DEMO_PATIENT_NAME}`)
      : q.eq("patient_name", DEMO_PATIENT_NAME);
  } else if (opts.doctorId) {
    q = q.eq("doctor_id", opts.doctorId);
  }
  const { data: threads, error } = await q.order("updated_at", { ascending: false });
  if (error || !threads?.length) return [];

  const ids = threads.map((t) => t.id);
  const { data: msgs } = await sb().rpc("recent_chat_messages", { p_thread_ids: ids, p_limit: CHAT_PAGE_SIZE });

  const byThread = new Map<string, Row[]>();
  for (const m of (msgs as Row[]) ?? []) {
    const key = String(m.thread_id);
    (byThread.get(key) ?? byThread.set(key, []).get(key)!).push(m);
  }
  for (const list of byThread.values()) list.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const signed = await signAttachmentUrls((msgs as Row[]) ?? []);
  return (threads as Row[]).map((t) => mapChatThread(t, byThread.get(String(t.id)) ?? [], perspective, signed));
}

/** Find or create the patient's thread with a doctor. Returns the thread id. */
export async function getOrCreatePatientThread(doctorId: string): Promise<{ ok: boolean; threadId?: string }> {
  const { data: { user } } = await sb().auth.getUser();
  let find = sb().from("chat_threads").select("id").eq("doctor_id", doctorId);
  find = user ? find.or(`patient_id.eq.${user.id},patient_name.eq.${DEMO_PATIENT_NAME}`) : find.eq("patient_name", DEMO_PATIENT_NAME);
  const { data: existing } = await find.limit(1).maybeSingle();
  if (existing) return { ok: true, threadId: String(existing.id) };
  if (!user) return { ok: false };

  const meta = user.user_metadata ?? {};
  const { data, error } = await sb().from("chat_threads").insert({
    doctor_id: doctorId, patient_id: user.id,
    patient_name: (meta.full_name as string) || "You",
    patient_initials: (meta.initials as string) || (user.email ?? "AM").slice(0, 2).toUpperCase(),
    patient_color: (meta.avatar_color as string) || "#0070d1",
    online: true,
  }).select("id").single();
  if (error || !data) return { ok: false };
  return { ok: true, threadId: String(data.id) };
}

/** Send a text message. Returns the persisted row so the sender can render it
    immediately (realtime dedupes the echo by id). */
export async function sendChatMessage(input: { threadId: string; sender: Side; body: string }): Promise<{ ok: boolean; id?: string; time?: string; createdAt?: string }> {
  const body = input.body.trim();
  if (firstError(required(body, "Message"), maxLen(body, 4000, "Message"), oneOf(input.sender, ["patient", "doctor"] as const, "Sender"))) {
    return { ok: false };
  }
  if (!(await allowAction(sb(), "chat", 30, 60))) return { ok: false };
  const { data, error } = await sb().from("chat_messages")
    .insert({ thread_id: input.threadId, sender: input.sender, body })
    .select("id, created_at").single();
  if (error || !data) return { ok: false };
  await sb().from("chat_threads").update({ updated_at: new Date().toISOString() }).eq("id", input.threadId);
  await logAudit(sb(), "chat.message", "chat_thread", input.threadId, { sender: input.sender });
  const msg = mapChatMessage(data);
  return { ok: true, id: msg.id, time: msg.time, createdAt: msg.createdAt };
}

/** Mark the other party's messages in a thread as read (read receipts). */
export async function markThreadRead(threadId: string, readerSide: Side): Promise<{ ok: boolean }> {
  if (!threadId) return { ok: false };
  const otherSide = readerSide === "patient" ? "doctor" : "patient";
  await sb().from("chat_messages").update({ read_at: new Date().toISOString() })
    .eq("thread_id", threadId).eq("sender", otherSide).is("read_at", null);
  return { ok: true };
}

/** Page of messages older than `before` (ISO cursor), ascending — for scroll-up. */
export async function loadOlderChatMessages(threadId: string, before: string, limit = CHAT_PAGE_SIZE): Promise<ChatMessage[]> {
  if (!threadId || !before) return [];
  const { data } = await sb().from("chat_messages")
    .select("id, sender, body, created_at, read_at, attachment_path, attachment_name, attachment_type")
    .eq("thread_id", threadId).lt("created_at", before)
    .order("created_at", { ascending: false }).limit(limit);
  const rows = ((data ?? []) as Row[]).reverse();
  const signed = await signAttachmentUrls(rows);
  return rows.map((m) => mapChatMessage(m, signed));
}

/** Sign one attachment path (used by the realtime path — an incoming row carries
    the path but no URL). */
export async function signChatAttachmentUrl(path: string): Promise<string | null> {
  if (!path) return null;
  const { data } = await sb().storage.from("chat-attachments").createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

/** Send a file/image attachment. On RN, pass a Blob (see records.ts note). */
export async function sendChatAttachment(input: {
  threadId: string; sender: Side; blob: Blob; name: string; contentType?: string; size: number; caption?: string;
}): Promise<{ ok: boolean; error?: string; message?: ChatMessage }> {
  const caption = (input.caption ?? "").trim();
  if (!input.threadId) return { ok: false, error: "Missing conversation." };
  if (firstError(oneOf(input.sender, ["patient", "doctor"] as const, "Sender"), maxLen(caption, 4000, "Caption")))
    return { ok: false, error: "Invalid message." };
  if (!input.blob || input.size === 0) return { ok: false, error: "Choose a file to send." };
  if (input.size > 15 * 1024 * 1024) return { ok: false, error: "File is too large (max 15 MB)." };
  if (!(await allowAction(sb(), "chat_attachment", 20, 3600))) return { ok: false, error: "You're sending files too quickly. Please try again shortly." };

  const safeName = input.name.replace(/[^\w.\-]+/g, "_");
  const path = `${input.threadId}/${Date.now()}-${safeName}`;
  const { error: upErr } = await sb().storage.from("chat-attachments").upload(path, input.blob, { contentType: input.contentType || undefined });
  if (upErr) return { ok: false, error: "Couldn't upload the file. Please try again." };

  const { data, error } = await sb().from("chat_messages").insert({
    thread_id: input.threadId, sender: input.sender, body: caption,
    attachment_path: path, attachment_name: input.name, attachment_type: input.contentType || null,
  }).select("id, sender, body, created_at, read_at, attachment_path, attachment_name, attachment_type").single();
  if (error || !data) return { ok: false, error: "Couldn't send the file. Please try again." };
  await sb().from("chat_threads").update({ updated_at: new Date().toISOString() }).eq("id", input.threadId);
  await logAudit(sb(), "chat.attachment", "chat_thread", input.threadId, { sender: input.sender, name: input.name });
  const signed = await signAttachmentUrls([data as Row]);
  return { ok: true, message: mapChatMessage(data as Row, signed) };
}
