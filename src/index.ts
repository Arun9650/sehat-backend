/* Aria Health mobile backend SDK — public surface. Initialise once, then call
   the domain functions; RLS enforces every permission just as it does on web. */

export { initAria, sb, currentUserId } from "./client";
export type { InitOptions, AriaStorage } from "./client";

export * from "./types";
export * as auth from "./auth";
export * as catalog from "./catalog";
export * as appointments from "./appointments";
export * as prescriptions from "./prescriptions";
export * as records from "./records";
export * as chat from "./chat";
export * as notifications from "./notifications";
export * as push from "./push";
export * as profile from "./profile";
export * as realtime from "./realtime";

export type { DoctorQuery, DoctorPage, AvailabilityDay } from "./catalog";
export type { SessionUser } from "./auth";
export type { ConsultationRoom, SignalPayload } from "./realtime";
