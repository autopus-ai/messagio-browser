import type { Msgmcp } from "../client";
import { keyValue } from "../storage";
import type { AnalyticsOptions } from "./options";

const idle = 30 * 60 * 1000;
type Session = { id: string; last: number; count: number };

function tabStorage() {
  try {
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
}

function restore(raw: string | null): Session | undefined {
  if (!raw) return;
  try {
    const s = JSON.parse(raw);
    if (
      typeof s?.id === "string" &&
      /^[0-9a-f]{32}$/.test(s.id) &&
      Number.isSafeInteger(s.last) &&
      Number.isSafeInteger(s.count) &&
      s.count >= 0
    )
      return s;
  } catch {
    /* A corrupt session record is never sent. */
  }
}

// A tab session survives full page navigation but never a change of visitor.
// The counter limits only this add-on; receipt and application events stay separate.
export function sessions(sdk: Msgmcp, options: AnalyticsOptions) {
  const storage = keyValue(
    sdk.previewOnly || options.debugOnly
      ? null
      : options.sessionStorage === undefined
        ? tabStorage()
        : options.sessionStorage,
  );
  let session: Session | undefined;
  let key = "";
  return {
    touch(limit: number) {
      const now = Date.now();
      if (!session) {
        key = "msgmcp:analytics:" + sdk.key + ":" + sdk.anonymousId;
        session = restore(storage.get(key));
      }
      if (!session || now < session.last || now - session.last >= idle) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        const id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
        session = { id, last: now, count: 0 };
      }
      session.last = now;
      const started = session.count === 0;
      const emit = session.count + Number(started) < limit;
      session.count += Number(started) + Number(emit);
      storage.set(key, JSON.stringify(session));
      return { id: session.id, started, emit };
    },
    clear() {
      if (key) storage.remove(key);
      session = undefined;
    },
  };
}
