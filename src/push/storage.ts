import type { KeyValue } from "../storage";
import type { ConsentKind, ConsentValue } from "./consent";
import type { Receipt, Registration } from "./wire";

// The push state lives beside the CRM keys. It is written once the person has granted the
// browser notification permission, which makes it part of the service they asked for (the
// device record and its consent proof), not analytics, so it is not held by the CRM consent gate.
export const PUSH_KEYS = { state: "msgmcp:push", receipts: "msgmcp:prq" };

export interface Acknowledged extends Registration {
  device_id: string;
  anonymous_id: string;
  subscribed: boolean;
  web_keys: { p256dh: string; auth: string };
}

export interface PushState {
  ack?: Acknowledged;
  consent?: Partial<Record<ConsentKind, ConsentValue>>;
  // When the soft prompt was last dismissed with "나중에", so it is not shown again too soon.
  prompt_dismissed_at?: number;
}

export function readJson<T>(kv: KeyValue, key: string, fallback: T): T {
  try {
    const value = JSON.parse(kv.get(key) ?? "null");
    return value && typeof value === "object" ? value : fallback;
  } catch {
    kv.remove(key);
    return fallback;
  }
}

export class PushStore {
  state: PushState;

  constructor(private readonly kv: KeyValue) {
    this.state = readJson<PushState>(kv, PUSH_KEYS.state, {});
  }

  update(patch: Partial<PushState>) {
    this.state = { ...this.state, ...patch };
    this.kv.set(PUSH_KEYS.state, JSON.stringify(this.state));
  }

  loadReceipts(): Receipt[] {
    const stored = readJson<unknown>(this.kv, PUSH_KEYS.receipts, []);
    return Array.isArray(stored) ? stored : [];
  }

  saveReceipts(receipts: Receipt[]) {
    if (receipts.length) this.kv.set(PUSH_KEYS.receipts, JSON.stringify(receipts));
    else this.kv.remove(PUSH_KEYS.receipts);
  }
}
