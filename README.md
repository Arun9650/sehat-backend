# Aria Health — mobile backend SDK

**There is no separate server.** Aria's backend already exists: it's the
Supabase project the web app uses (Postgres + Row-Level Security + Auth +
Realtime + Storage, defined in `../supabase/migrations`). A mobile app talks to
it directly over HTTPS, and RLS enforces every permission — exactly as it does
for the web client.

This package is the thin, typed client the React Native / Expo app imports. It's
the mobile equivalent of the web app's `lib/db.ts` (reads) + `lib/actions/*`
(writes): same tables, same RPCs (`book_appointment`, `create_notification`,
`lock_slot`, `check_rate_limit`, `log_audit`, `recent_chat_messages`), same
validation at the trust boundary.

> **Why not an Express/Nest API in this folder?** It would re-wrap what Supabase
> already exposes and duplicate every RLS rule in app code — a second thing to
> keep in sync with the schema. Build a small server function only for the two
> things a client genuinely can't do: **device push** (FCM/APNs — needs secret
> keys) and any **third-party secret** (payments). Everything else is here.

## Install

From the mobile app:

```bash
pnpm add @aria/mobile-backend @supabase/supabase-js @react-native-async-storage/async-storage
```

## Initialise once (App.tsx)

```ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import { initAria } from "@aria/mobile-backend";

initAria({
  url: process.env.EXPO_PUBLIC_SUPABASE_URL!,
  anonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!,
  storage: AsyncStorage, // persists the session across app restarts
});
```

## Use

```ts
import { auth, catalog, appointments, chat, realtime } from "@aria/mobile-backend";

// Auth
await auth.signIn("a@b.co", "password");
const me = await auth.getSessionUser();

// Browse + book
const { doctors } = await catalog.searchDoctors({ q: "cardio", limit: 9 });
const res = await appointments.bookAppointment({
  doctorId: doctors[0].id, doctorName: doctors[0].name, specialty: doctors[0].specialty,
  mode: "Video", date: "Aug 2", time: "9:00 AM", fee: doctors[0].fee, reason: "Chest pain",
});

// Chat + realtime
const threads = await chat.getChatThreads("patient");
const off = realtime.onThreadMessages(threads[0].id, (m) => console.log("new message", m));
// ...later: off();
```

### File uploads (records / chat attachments)

React Native has no `File`; turn a picked URI into a `Blob` first:

```ts
const blob = await (await fetch(uri)).blob();
await records.uploadRecord({ blob, name: "report.pdf", type: "Lab Report", contentType: "application/pdf", size: blob.size });
```

### Video/audio calls (WebRTC)

`realtime.joinConsultationRoom(appointmentId, handlers)` gives you the Supabase
broadcast channel used for signaling (offer/answer/ICE via `sendSignal`,
presence, `end`). Attach `react-native-webrtc` on top — the SDK only carries the
signaling, there's no third-party calling service (matches the web app).

## Surface

| Module | Key functions |
|--------|---------------|
| `auth` | signIn, signUpPatient, signUpDoctor, signOut, getSession, getSessionUser, onAuthChange, changePassword, requestPasswordReset, resendConfirmation |
| `catalog` | getSpecialties, getDoctors, getFeaturedDoctors, searchDoctors, getDoctor, getReviews, getDoctorAvailability |
| `appointments` | getMyAppointments, getDoctorAppointments, bookAppointment, instantMatch, lockSlot, cancelMyAppointment, rescheduleAppointment, updateAppointmentStatus |
| `prescriptions` | getMyPrescriptions, issuePrescription |
| `records` | getMyRecords, getPatientRecords, uploadRecord |
| `chat` | getChatThreads, getOrCreatePatientThread, sendChatMessage, sendChatAttachment, markThreadRead, loadOlderChatMessages, signChatAttachmentUrl |
| `notifications` | getMyNotifications, createNotification, markNotificationsRead |
| `profile` | updateProfile, setPlan |
| `realtime` | onNewNotification, onThreadMessages, joinConsultationRoom |

## Verify

```bash
pnpm install
pnpm typecheck   # tsc
pnpm selfcheck   # asserts the pure mappers + validation logic (no network)
```

## Not included (needs a small server function, by design)

- **Device push** — web uses VAPID/Web Push with a server-only private key. For
  mobile use FCM/APNs from a Supabase Edge Function triggered on new
  notifications. The in-app notification (streamed via `realtime.onNewNotification`)
  already works without it.
- **Payments** — `profile.setPlan` flips a metadata flag only; wire a processor
  server-side when Aria Plus takes real money.
