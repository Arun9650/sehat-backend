/* Runnable self-check for the pure logic (mappers + validation) — no network,
   no Supabase. Run: `npx tsx src/selfcheck.ts` (or `pnpm selfcheck`). */

import assert from "node:assert";
import { mapDoctor, mapAppointment, mapChatThread, relativeTime } from "./mappers";
import { firstError, maxLen, oneOf, isEmail } from "./guards";

// snake_case DB row → camelCase domain type
const doc = mapDoctor({ id: "d1", name: "Dr. Rao", specialty: "Cardiology", specialty_slug: "cardiology", next_slot: "Today", fee: "40", modes: ["Video"] });
assert.equal(doc.specialtySlug, "cardiology");
assert.equal(doc.nextSlot, "Today");
assert.equal(doc.fee, 40); // coerced from string
assert.deepEqual(doc.modes, ["Video"]);

const appt = mapAppointment({ id: "a1", doctor_id: "d1", doctor_name: "Dr. Rao", date_label: "Aug 2", time_label: "9:00 AM" });
assert.equal(appt.doctorId, "d1");
assert.equal(appt.date, "Aug 2");
assert.equal(appt.mode, "Video"); // default
assert.equal(appt.status, "Pending"); // default

// unread = trailing run of messages from the other party (patient perspective → doctor's trailing msgs)
const thread = mapChatThread(
  { id: "t1", doctor_id: "d1", doctor: { name: "Dr. Rao" }, patient_name: "Alex" },
  [
    { id: "m1", sender: "patient", body: "hi", created_at: "2026-01-01T10:00:00Z" },
    { id: "m2", sender: "doctor", body: "hello", created_at: "2026-01-01T10:01:00Z" },
    { id: "m3", sender: "doctor", body: "how are you", created_at: "2026-01-01T10:02:00Z" },
  ],
  "patient"
);
assert.equal(thread.unread, 2);
assert.equal(thread.messages[0].from, "patient");

// validation
assert.equal(maxLen("abc", 5, "X"), null);
assert.ok(maxLen("abcdef", 5, "X"));
assert.equal(oneOf("Video", ["Video", "Audio"] as const, "Mode"), null);
assert.ok(oneOf("Zoom", ["Video", "Audio"] as const, "Mode"));
assert.equal(isEmail("a@b.co"), null);
assert.ok(isEmail("nope"));
assert.equal(firstError(null, null, "boom", "later"), "boom");

// relativeTime is bounded and non-empty for a recent timestamp
assert.equal(relativeTime(new Date(Date.now() - 30_000).toISOString()), "just now");
assert.equal(relativeTime(""), "");

console.log("selfcheck: all assertions passed ✓");
