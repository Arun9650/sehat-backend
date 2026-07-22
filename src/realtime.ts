/* Realtime — live notifications, live chat, and the consultation signaling room.
   Mirrors the web app's Realtime usage: postgres_changes for tables in the
   supabase_realtime publication (0006/0009), and a broadcast channel per
   appointment (room:<id>) for WebRTC signaling (no dedicated signaling server —
   both parties resolve to the same appointment id). Every helper returns an
   unsubscribe function. */

import type { RealtimeChannel } from "@supabase/supabase-js";
import { sb } from "./client";
import { mapNotification, mapChatMessage } from "./mappers";
import type { NotificationItem, ChatMessage, Row } from "./types";

/** New notifications for a user (their own rows) as they arrive. */
export function onNewNotification(userId: string, cb: (n: NotificationItem) => void): () => void {
  const ch = sb()
    .channel(`notif:${userId}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
      (p) => cb(mapNotification(p.new as Row)))
    .subscribe();
  return () => { sb().removeChannel(ch); };
}

/** New messages in a chat thread as they arrive. Attachment rows carry only the
    storage path — resolve the URL with chat.signChatAttachmentUrl if present. */
export function onThreadMessages(threadId: string, cb: (m: ChatMessage) => void): () => void {
  const ch = sb()
    .channel(`thread:${threadId}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages", filter: `thread_id=eq.${threadId}` },
      (p) => cb(mapChatMessage(p.new as Row)))
    .subscribe();
  return () => { sb().removeChannel(ch); };
}

export type SignalPayload = Record<string, unknown>;

export type ConsultationRoom = {
  channel: RealtimeChannel;
  sendSignal: (payload: SignalPayload) => void;
  sendChat: (payload: SignalPayload) => void;
  end: () => void;
  leave: () => void;
};

/** Join the peer-to-peer signaling room for an appointment. Wire WebRTC on top:
    forward your SDP/ICE through sendSignal and handle the peer's via onSignal.
    Presence tracks who's currently in the room. */
export function joinConsultationRoom(appointmentId: string, handlers: {
  onSignal?: (payload: SignalPayload) => void;
  onChat?: (payload: SignalPayload) => void;
  onEnd?: () => void;
  onPresence?: (count: number) => void;
}): ConsultationRoom {
  const channel = sb().channel(`room:${appointmentId}`, { config: { presence: { key: "" } } });

  channel
    .on("broadcast", { event: "signal" }, ({ payload }) => handlers.onSignal?.(payload))
    .on("broadcast", { event: "chat" }, ({ payload }) => handlers.onChat?.(payload))
    .on("broadcast", { event: "end" }, () => handlers.onEnd?.())
    .on("presence", { event: "sync" }, () => {
      handlers.onPresence?.(Object.keys(channel.presenceState()).length);
    })
    .subscribe(async (status) => {
      if (status === "SUBSCRIBED") await channel.track({ at: Date.now() });
    });

  const send = (event: string, payload: SignalPayload) => channel.send({ type: "broadcast", event, payload });
  return {
    channel,
    sendSignal: (p) => send("signal", p),
    sendChat: (p) => send("chat", p),
    end: () => send("end", {}),
    leave: () => { sb().removeChannel(channel); },
  };
}
