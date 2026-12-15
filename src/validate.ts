// Client-side mirror of contracts/v1/crm-ingest.schema.json item rules. Items the server
// would reject are dropped before they occupy queue space or a sendBeacon budget, and the
// first failing rule follows the contract's x-rejection-precedence so codes match the server.
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type Item = Record<string, any>;

const EVENT = /^[a-z][a-z0-9_.:]{0,63}$/;
const EVENT_ID = /^[!-~]{1,128}$/;
const ANON = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const USER = /^[^\u0000-\u001f\u007f]{1,128}$/u;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/;
const PROP_KEY = /^[A-Za-z0-9_.:-]{1,64}$/;
const TRAIT_KEY = /^[a-z][a-z0-9_]{0,39}$/;
const PII = /(^|[_.:-])(phone|mobile|tel|email|mail|rrn|jumin|ssn|card|password|passwd)([_.:-]|$)/i;
const RESERVED = ["email", "name", "external_id"];
const KEYS: Record<string, string[]> = {
  track: ["type", "event_id", "event", "anonymous_id", "user_id", "timestamp", "properties", "context"],
  identify: ["type", "event_id", "anonymous_id", "user_id", "timestamp", "traits", "consent", "context"],
};
const CONTEXT: Record<string, string[]> = { library: ["name", "version"], app: ["id", "version", "build"], os: ["name", "version"] };
// context.push (push-client.schema.json context_push): the device and the proof of the wording shown.
const PUSH_CONTEXT: Record<string, RegExp> = {
  device_id: /^pdv_[0-9a-f]{32}$/,
  wording_hash: /^[0-9a-f]{64}$/,
  screen_id: /^[A-Za-z0-9_.:-]{1,64}$/,
  action_id: /^msgmcp_unsubscribe$/,
};
const CONSENT_KEYS = ["analytics", "marketing", "push_ad", "push_night"];

const encoder = new TextEncoder();
export const byteLength = (text: string) => encoder.encode(text).length;
const isObject = (value: unknown): value is Record<string, any> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const short = (value: unknown, max: number) => typeof value === "string" && [...value].length <= max;

export const isValidEventName = (name: unknown) =>
  typeof name === "string" && EVENT.test(name) && !/\d{6}/.test(name);
export const piiHint = (key: string) => PII.test(key);

// Depth counts the properties object as 1 and each nested container as one more level.
function valueValid(value: unknown, depth: number): boolean {
  if (typeof value === "string") return byteLength(value) <= 1024;
  if (typeof value === "number") return isFinite(value);
  if (typeof value === "boolean" || value === null) return true;
  if (depth >= 2) return false;
  if (Array.isArray(value)) return value.length <= 64 && value.every((entry) => valueValid(entry, depth + 1));
  return isObject(value) && objectValid(value, depth + 1);
}

function objectValid(object: Record<string, unknown>, depth: number): boolean {
  const entries = Object.entries(object);
  return entries.length <= 64 && entries.every(([key, value]) => PROP_KEY.test(key) && valueValid(value, depth));
}

function propertiesCode(value: unknown) {
  if (!isObject(value) || !objectValid(value, 1)) return "properties_invalid";
  return byteLength(JSON.stringify(value)) > 8192 ? "properties_too_large" : null;
}

// A secret key's identify may carry traits.email (a non-empty string, or null to remove the
// address) where the email channel runs; this SDK's publishable route keeps it reserved
// (x-semantics.email_trait).
function traitsCode(value: unknown, secret: boolean) {
  if (!isObject(value)) return "traits_invalid";
  const entries = Object.entries(value);
  const valid = entries.length <= 100 && entries.every(([key, entry]) =>
    TRAIT_KEY.test(key) &&
    (entry === null || typeof entry === "boolean" || (typeof entry === "number" && isFinite(entry)) || short(entry, 256)));
  if (!valid) return "traits_invalid";
  if (secret && "email" in value && value.email !== null && (typeof value.email !== "string" || value.email === "")) return "traits_invalid";
  return entries.some(([key]) => RESERVED.includes(key) && !(secret && key === "email")) ? "trait_reserved" : null;
}

function consentCode(value: unknown) {
  const entries = isObject(value) ? Object.entries(value) : [];
  const valid = entries.length > 0 &&
    entries.every(([key, entry]) => CONSENT_KEYS.includes(key) && (entry === "GRANTED" || entry === "DENIED"));
  return valid ? null : "consent_invalid";
}

function pushContextValid(value: unknown, identify: boolean) {
  return identify && isObject(value) && "device_id" in value &&
    Object.entries(value).every(([field, part]) => !!PUSH_CONTEXT[field] && typeof part === "string" && PUSH_CONTEXT[field].test(part));
}

function contextCode(value: unknown, identify: boolean) {
  if (!isObject(value)) return "context_invalid";
  for (const [key, entry] of Object.entries(value)) {
    const fields = CONTEXT[key];
    const valid = key === "push" ? pushContextValid(entry, identify) : key === "locale" || key === "timezone"
      ? short(entry, 64)
      : !!fields && isObject(entry) &&
        Object.entries(entry).every(([field, part]) => fields.includes(field) && short(part, 64)) &&
        (key !== "library" || (!!entry.name && !!entry.version));
    if (!valid) return "context_invalid";
  }
  return byteLength(JSON.stringify(value)) > 1024 ? "context_too_large" : null;
}

// validateItem returns null for an acceptable item, otherwise the contract rejection code.
export function validateItem(item: unknown, client: boolean, hasToken: boolean): string | null {
  if (!isObject(item) || !KEYS[item.type] || Object.keys(item).some((key) => !KEYS[item.type].includes(key))) return "item_invalid";
  if (typeof item.event_id !== "string" || !EVENT_ID.test(item.event_id)) return "invalid_event_id";
  if (typeof item.timestamp !== "string" || !TIME.test(item.timestamp) || isNaN(Date.parse(item.timestamp))) return "invalid_timestamp";
  if ("anonymous_id" in item && !(typeof item.anonymous_id === "string" && ANON.test(item.anonymous_id))) return "invalid_anonymous_id";
  if ("user_id" in item && !(typeof item.user_id === "string" && USER.test(item.user_id))) return "invalid_user_id";
  if (!("anonymous_id" in item) && !("user_id" in item)) return "identity_missing";
  const code = item.type === "track"
    ? (isValidEventName(item.event) ? null : "invalid_event_name") || ("properties" in item ? propertiesCode(item.properties) : null)
    : ("traits" in item ? traitsCode(item.traits, !client) : null) || ("consent" in item ? consentCode(item.consent) : null);
  if (code) return code;
  if ("context" in item) {
    const contextFailure = contextCode(item.context, item.type === "identify");
    if (contextFailure) return contextFailure;
  }
  if (client && ("user_id" in item || "traits" in item) && !hasToken) return "identity_token_required";
  if (client && item.consent?.marketing === "GRANTED") return "consent_not_allowed";
  // Push consent from a publishable key needs proof of the wording shown; the 수신거부 action
  // may only withdraw it (crm-ingest x-semantics.push_consent).
  const push = isObject(item.consent) ? ["push_ad", "push_night"].filter((key) => key in item.consent).map((key) => item.consent[key]) : [];
  const proof = item.context?.push;
  if (client && push.length && proof?.action_id && push.includes("GRANTED")) return "consent_not_allowed";
  if (client && push.length && !(proof?.wording_hash && proof?.screen_id)) return "consent_wording_required";
  return null;
}
