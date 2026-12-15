// The platform-independent contract rules: item validation, the clock window, batch cutting,
// backoff and identity token inspection. They touch no DOM, storage or network API, so other
// JavaScript runtimes (the React Native SDK) import them from "@messagio/sdk-browser/core"
// instead of keeping a second copy that could drift from the shared crm-vectors.
export { adjustClock, backoffDelay, isRetryable, isStale, QUIET_CODES, splitBatch } from "./batching";
export type { ClockResult } from "./batching";
export { inspectIdentityToken } from "./token";
export type { TokenInfo } from "./token";
export { byteLength, isValidEventName, piiHint, validateItem } from "./validate";
export type { Item, Json } from "./validate";
