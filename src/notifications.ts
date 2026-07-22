/* Notifications — read + create + mark-read. Inserts go through the
   security-definer create_notification RPC (0013) so the caller↔target
   relationship is authorised (a doctor can notify their patient, and vice
   versa) without letting anyone spoof notifications. Ported from lib/db.ts +
   lib/actions/data.ts. */

import { sb, currentUserId } from "./client";
import { mapNotification } from "./mappers";
import type { NotificationItem, NotificationKind, Row } from "./types";

type Result = { ok: boolean };

/** The signed-in user's notifications (their own + global demo rows), newest first. */
export async function getMyNotifications(): Promise<NotificationItem[]> {
  const userId = await currentUserId();
  const filter = userId ? `user_id.eq.${userId},user_id.is.null` : `user_id.is.null`;
  let res = await sb().from("notifications").select("*").or(filter).order("created_at", { ascending: false });
  if (res.error) res = await sb().from("notifications").select("*").or(filter); // created_at may be missing
  const rows = ((res.data ?? []) as Row[]).slice()
    .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  return rows.map(mapNotification);
}

export async function createNotification(input: {
  userId?: string | null; title: string; body: string; kind: NotificationKind;
}): Promise<Result> {
  try {
    await sb().rpc("create_notification", {
      p_user_id: input.userId ?? null,
      p_title: input.title, p_body: input.body, p_kind: input.kind,
    });
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/** Mark notifications read. With ids, just those; otherwise all of the user's unread. */
export async function markNotificationsRead(ids?: string[]): Promise<Result> {
  try {
    const patch = { unread: false, read_at: new Date().toISOString() };
    if (ids?.length) {
      await sb().from("notifications").update(patch).in("id", ids);
    } else {
      const userId = await currentUserId();
      const filter = userId ? `user_id.eq.${userId},user_id.is.null` : `user_id.is.null`;
      await sb().from("notifications").update(patch).or(filter).eq("unread", true);
    }
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
