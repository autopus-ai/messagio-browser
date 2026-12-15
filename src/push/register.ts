import { VERSION } from "../client";
import type { Acknowledged } from "./storage";
import { registrationCode, shouldRegister, type Permission } from "./wire";

export interface RegisterInput {
  appId: string;
  acknowledged: Acknowledged | null;
  token: string;
  webKeys: { p256dh: string; auth: string };
  permission: Permission;
  anonymousId: string;
  identity: { userId: string; token: string } | null;
  context: Record<string, string>;
  nowMs: number;
  // A console test-device enrollment token to present once: it forces a registration.
  testEnrollment?: string | null;
}

export interface RegisterPlan {
  request: Record<string, unknown>;
  // The acknowledgement to keep once PCL01 answers 200 (device_id and subscribed come from it).
  next: Omit<Acknowledged, "device_id" | "subscribed">;
}

// deviceContext is the PCL01 context: SDK and app version, locale and time zone, each at most
// 64 characters (no IP, user agent or location).
export function deviceContext(appVersion?: string): Record<string, string> {
  const context: Record<string, string> = { sdk_version: VERSION };
  if (appVersion) context.app_version = appVersion.slice(0, 64);
  if (typeof navigator !== "undefined" && navigator.language) context.locale = navigator.language.slice(0, 64);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone) context.timezone = zone.slice(0, 64);
  return context;
}

// planRegistration builds the PCL01 body when register_when says to send, else null.
// - previous_token: the acknowledged token, when the browser replaced the subscription.
// - user_id + identity_token: while the CRM client holds a sendable identity token.
// - reset: the anonymous id rotated (Msgmcp.reset on logout) and nobody is signed in, so the
//   device moves to the new anonymous profile and profile-subject consent stops applying.
// A request with neither leaves an identified device where it is (an expired token never logs out).
export function planRegistration(input: RegisterInput): RegisterPlan | string | null {
  const { acknowledged: ack, identity } = input;
  const reset = !!ack && ack.anonymous_id !== input.anonymousId && !identity;
  const user = identity ? { user_id: identity.userId } : {};
  const current = { token: input.token, permission: input.permission, context: input.context, ...user, ...(reset ? { reset: true } : {}) };
  const decision = shouldRegister(ack, current, input.nowMs);
  if (!decision.send && !input.testEnrollment) return null;
  const request = {
    app_id: input.appId, platform: "web", provider: "webpush", token: input.token,
    ...(decision.previous_token ? { previous_token: decision.previous_token } : {}),
    web_keys: input.webKeys, permission: input.permission, anonymous_id: input.anonymousId,
    ...(identity ? { user_id: identity.userId, identity_token: identity.token } : {}), ...(reset ? { reset: true } : {}),
    context: input.context, ...(input.testEnrollment ? { test_enrollment: input.testEnrollment } : {}),
  };
  const invalid = registrationCode(request);
  if (invalid) return invalid;
  const next = {
    token: input.token, permission: input.permission, context: input.context, at_ms: input.nowMs,
    anonymous_id: input.anonymousId, web_keys: input.webKeys, ...user,
  };
  return { request, next };
}
