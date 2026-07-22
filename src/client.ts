/* -------------------------------------------------------------------------
   Aria Health — mobile backend SDK.

   There is no separate server: Supabase IS the backend (Postgres + RLS + Auth
   + Realtime + Storage). This package is the thin, typed client the React
   Native / Expo app imports to talk to it directly — the mobile equivalent of
   the web app's lib/db.ts (reads) + lib/actions/* (writes). RLS enforces every
   permission, exactly as it does for the web client.
   ---------------------------------------------------------------------- */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type AriaStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

export type InitOptions = {
  /** NEXT_PUBLIC_SUPABASE_URL — same project the web app uses. */
  url: string;
  /** The publishable / anon key (sb_publishable_… or the legacy anon JWT). */
  anonKey: string;
  /**
   * Session store. On Expo/React Native pass AsyncStorage (or expo-secure-store)
   * so the login survives app restarts. Omit for an in-memory session.
   */
  storage?: AriaStorage;
};

let client: SupabaseClient | null = null;

/** Initialise once at app startup (e.g. in App.tsx) before any other call. */
export function initAria(opts: InitOptions): SupabaseClient {
  if (!opts.url || !opts.anonKey) {
    throw new Error("initAria: url and anonKey are required.");
  }
  client = createClient(opts.url, opts.anonKey, {
    auth: {
      storage: opts.storage,
      autoRefreshToken: true,
      persistSession: true,
      // Native apps have no callback URL to parse a session out of.
      detectSessionInUrl: false,
    },
  });
  return client;
}

/** The initialised client. Throws if initAria() hasn't run yet. */
export function sb(): SupabaseClient {
  if (!client) {
    throw new Error("Aria backend not initialised — call initAria({ url, anonKey, storage }) first.");
  }
  return client;
}

/** Current signed-in user's id, or undefined when signed out. */
export async function currentUserId(): Promise<string | undefined> {
  const { data } = await sb().auth.getUser();
  return data.user?.id;
}
