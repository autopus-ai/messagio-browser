// Time window and batch cutting rules shared with the server through crm-vectors.
const MINUTE = 60000;
const DAY = 1440 * MINUTE;

export interface ClockResult {
  outcome: "accepted" | "too_old" | "clamped";
  at: number | null;
  adjusted: boolean;
}

// adjustClock is the server's skew correction. The SDK runs it with sent_at = received_at
// to drop queued items the server could only reject as too_old.
export function adjustClock(received: number, sent: number | null, occurred: number): ClockResult {
  let adjusted = false;
  if (sent !== null && Math.abs(received - sent) > MINUTE) {
    occurred += received - sent;
    adjusted = true;
  }
  if (occurred < received - 30 * DAY) return { outcome: "too_old", at: null, adjusted };
  if (occurred > received + 10 * MINUTE) return { outcome: "clamped", at: received, adjusted: true };
  return { outcome: "accepted", at: occurred, adjusted };
}

// QUIET_CODES are per-item answers a retry cannot change: the name needs registering with a
// secret key or in the console, the id or timestamp is out of contract, or the profile denied
// analytics (dropped_consent is the person's choice, not a failure).
export const QUIET_CODES = ["event_name_unregistered", "invalid_event_id", "dropped_consent", "too_old"];

// isStale is the local drop rule. The server rejects a raw timestamp older than 34 days
// whatever sent_at says, and after skew correction anything older than 30 days; the SDK stamps
// sent_at from the same clock as the item, so the corrected check is the device-clock age. An
// unreadable timestamp is stale too, since the server could only refuse it.
export function isStale(now: number, occurred: number) {
  return !(occurred >= now - 34 * DAY) || adjustClock(now, now, occurred).outcome === "too_old";
}

// splitBatch cuts greedily in queue order. A body costs overhead + sizes + one comma per
// additional item; an item that cannot fit alone is reported in oversize and never sent.
export function splitBatch(sizes: number[], maxItems: number, maxBytes: number, overhead: number) {
  const chunks: number[][] = [];
  const oversize: number[] = [];
  let current: number[] = [];
  let used = overhead;
  sizes.forEach((size, index) => {
    if (overhead + size > maxBytes) {
      oversize.push(index);
      return;
    }
    if (current.length === maxItems || used + size + (current.length ? 1 : 0) > maxBytes) {
      chunks.push(current);
      current = [];
      used = overhead;
    }
    used += size + (current.length ? 1 : 0);
    current.push(index);
  });
  if (current.length) chunks.push(current);
  return { chunks, oversize };
}

// isRetryable follows x-sdk-guidance.retry_statuses: network failures (status 0), 5xx and a
// time-bound 429. profile_cap_reached is a 429 no amount of waiting lifts, so it is final.
export function isRetryable(status: number, code: string | null) {
  if (status === 429) return code !== "profile_cap_reached";
  return status === 0 || status >= 500;
}

// backoffDelay grows 1 s -> 60 s with equal jitter; Retry-After raises the floor.
export function backoffDelay(attempt: number, random: number, retryAfterMs = 0) {
  const ceiling = Math.min(60000, 1000 * 2 ** attempt);
  return Math.min(60000, Math.max(retryAfterMs, ceiling / 2 + (random * ceiling) / 2));
}
