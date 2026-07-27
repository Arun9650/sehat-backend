/* Expo push token registration. The app calls registerPushToken() after the
   user grants notification permission (see the RN snippet in
   supabase/functions/push-fanout/README.md); the push-fanout Edge Function
   reads these rows when a notifications row is inserted and delivers to the
   device via the Expo Push service. Best-effort — never throws.

   Reuses the existing push_subscriptions table (shared with web): the Expo
   token lives in `endpoint`, the web-only key columns stay null. */

import { sb, currentUserId } from "./client";

type Result = { ok: boolean };

/** Store (or refresh) this device's Expo push token for the signed-in user. */
export async function registerPushToken(
  token: string,
  platform?: "ios" | "android"
): Promise<Result> {
  const userId = await currentUserId();
  if (!userId || !token) return { ok: false }; // must be signed in; RLS scopes the row
  try {
    await sb()
      .from("push_subscriptions")
      .upsert(
        { endpoint: token, user_id: userId, user_agent: platform ?? null },
        { onConflict: "endpoint" }
      );
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/** Remove this device's token (sign-out, or notifications turned off). */
export async function unregisterPushToken(token: string): Promise<Result> {
  if (!token) return { ok: false };
  try {
    await sb().from("push_subscriptions").delete().eq("endpoint", token);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
