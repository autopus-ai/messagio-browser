// Pure mirrors of contracts/v1/push-client.schema.json: the PCL01 register request and PCL03
// receipt batch shapes, the register-when rule and the web permission mapping. They touch no
// DOM, storage or network API, so the shared crm-vectors/push vectors test them directly.
export type Permission = "granted" | "denied" | "provisional" | "unknown";
export type ReceiptEvent = "delivered" | "opened" | "dismissed";

export interface Receipt {
  receipt_token: string;
  event: ReceiptEvent;
  timestamp: string;
}

export const MAX_RECEIPTS = 100;
export const DAY_MS = 86400000;
export const SCREEN_ID = "msgmcp.consent.v1";
export const UNSUBSCRIBE_ACTION = "msgmcp_unsubscribe";
export const UNSUBSCRIBE_LABEL = "수신거부";

const APP = /^pap_[0-9a-f]{32}$/;
const ANON = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const USER = /^[^\u0000-\u001f\u007f]{1,128}$/u;
const IDENTITY = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/;
const NATIVE = /^[!-~]{1,4096}$/;
const WEB = /^https:\/\/[!-~]+$/;
const P256DH = /^[A-Za-z0-9_-]{87}$/;
const AUTH = /^[A-Za-z0-9_-]{22}$/;
const RECEIPT_TOKEN = /^[A-Za-z0-9._~-]{1,512}$/;
const TEST_ENROLLMENT = /^[!-~]{1,1024}$/;
const TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z$/;
const PROVIDERS: Record<string, string> = { ios: "apns", android: "fcm", web: "webpush" };
const PERMISSIONS = ["granted", "denied", "provisional", "unknown"];
const REQUEST_KEYS = ["app_id", "platform", "provider", "token", "previous_token", "web_keys", "permission",
  "anonymous_id", "user_id", "identity_token", "reset", "context", "test_enrollment"];
const CONTEXT_KEYS = ["app_version", "os_version", "sdk_version", "locale", "timezone"];

const isObject = (value: unknown): value is Record<string, any> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const matches = (pattern: RegExp, value: unknown) => typeof value === "string" && pattern.test(value);
const only = (object: Record<string, unknown>, keys: string[]) => Object.keys(object).every((key) => keys.includes(key));

function tokenValid(platform: string, value: unknown) {
  return platform === "web" ? matches(WEB, value) && (value as string).length <= 4096 : matches(NATIVE, value);
}

function contextValid(value: unknown) {
  return isObject(value) && only(value, CONTEXT_KEYS) &&
    Object.values(value).every((entry) => typeof entry === "string" && [...entry].length <= 64);
}

// registrationCode returns null for a PCL01 body the server accepts, otherwise the code it
// answers before touching a device (422 validation_error, 403 identity_token_required).
export function registrationCode(request: unknown): string | null {
  if (!isObject(request) || !only(request, REQUEST_KEYS)) return "validation_error";
  const r = request;
  const web = r.platform === "web";
  const valid = matches(APP, r.app_id) && PROVIDERS[r.platform] !== undefined && r.provider === PROVIDERS[r.platform] &&
    tokenValid(r.platform, r.token) &&
    (!("previous_token" in r) || (tokenValid(r.platform, r.previous_token) && r.previous_token !== r.token)) &&
    (web ? isObject(r.web_keys) && only(r.web_keys, ["p256dh", "auth"]) && matches(P256DH, r.web_keys.p256dh) &&
      matches(AUTH, r.web_keys.auth) : !("web_keys" in r)) &&
    PERMISSIONS.includes(r.permission) && matches(ANON, r.anonymous_id) &&
    (!("user_id" in r) || matches(USER, r.user_id)) &&
    (!("identity_token" in r) || (matches(IDENTITY, r.identity_token) && (r.identity_token as string).length <= 2048 && "user_id" in r)) &&
    (!("reset" in r) || (r.reset === true && !("user_id" in r))) &&
    (!("context" in r) || contextValid(r.context)) &&
    (!("test_enrollment" in r) || isTestEnrollment(r.test_enrollment));
  if (!valid) return "validation_error";
  return "user_id" in r && !("identity_token" in r) ? "identity_token_required" : null;
}

function receiptValid(value: unknown) {
  return isObject(value) && only(value, ["receipt_token", "event", "timestamp"]) &&
    matches(RECEIPT_TOKEN, value.receipt_token) && ["delivered", "opened", "dismissed"].includes(value.event) &&
    matches(TIME, value.timestamp);
}

// receiptBatchCode returns null for a PCL03 body the server accepts, else its 422 code.
export function receiptBatchCode(body: unknown): string | null {
  if (!isObject(body) || !only(body, ["receipts", "sent_at"]) || !Array.isArray(body.receipts) || !matches(TIME, body.sent_at)) {
    return "validation_error";
  }
  if (body.receipts.length > MAX_RECEIPTS) return "batch_limit";
  return body.receipts.length && body.receipts.every(receiptValid) ? null : "validation_error";
}

export const isReceiptToken = (value: unknown): value is string => matches(RECEIPT_TOKEN, value);

// isTestEnrollment is the shape of a console test-device enrollment token (opaque to the SDK).
export const isTestEnrollment = (value: unknown): value is string => matches(TEST_ENROLLMENT, value);

// Registration is what the SDK last had acknowledged (acknowledged) or holds now (current).
export interface Registration {
  token: string;
  permission: Permission;
  user_id?: string;
  reset?: boolean;
  context?: Record<string, string>;
  at_ms?: number;
}

const sameContext = (a: Record<string, string> = {}, b: Record<string, string> = {}) =>
  Object.keys({ ...a, ...b }).every((key) => a[key] === b[key]);

// shouldRegister is x-sdk-guidance.register_when: send on any change of token, permission,
// user_id, reset or context, or once the acknowledgement is a day old. previous_token is the
// acknowledged token when the OS replaced it.
export function shouldRegister(acknowledged: Registration | null, current: Registration, nowMs: number) {
  if (!acknowledged) return { send: true, previous_token: null };
  const rotated = acknowledged.token !== current.token;
  const send = rotated || acknowledged.permission !== current.permission ||
    (acknowledged.user_id ?? null) !== (current.user_id ?? null) || current.reset === true ||
    !sameContext(acknowledged.context, current.context) || nowMs - (acknowledged.at_ms ?? 0) >= DAY_MS;
  return { send, previous_token: rotated ? acknowledged.token : null };
}

// webPermission maps Notification.permission (x-sdk-guidance.permission_mapping).
export function webPermission(value: string): Permission {
  return value === "granted" ? "granted" : value === "denied" ? "denied" : "unknown";
}
