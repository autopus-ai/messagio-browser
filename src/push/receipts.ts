import { backoffDelay, isRetryable } from "../batching";
import { beacon, post } from "../transport";
import { Queue } from "../queue";
import type { Item } from "../validate";
import type { PushStore } from "./storage";
import { isReceiptToken, MAX_RECEIPTS, type Receipt } from "./wire";

const EVENTS = ["delivered", "opened", "dismissed"];

export interface ReceiptDeps {
  store: PushStore;
  url: string;
  fetcher: typeof fetch;
  now: () => number;
  random: () => number;
  error: (code: string, detail?: unknown) => void;
}

const valid = (receipt: any): receipt is Receipt =>
  !!receipt && isReceiptToken(receipt.receipt_token) && EVENTS.includes(receipt.event) && typeof receipt.timestamp === "string";

// ReceiptQueue holds delivered/opened/dismissed receipts the service worker could not post
// itself and flushes them to PCL03 (/v1/client/push/receipts) on the CRM batch timer, at most
// 100 per call. Receipts never enter /v1/client/batch and are not held by the analytics consent
// gate; a validated answer is final for every item, including receipt_invalid and duplicates.
export class ReceiptQueue {
  private readonly queue: Queue;
  private inFlight = false;
  private attempt = 0;
  private retryAt = 0;

  constructor(private readonly deps: ReceiptDeps) {
    this.queue = new Queue(deps.store.kv, (n) => deps.error("receipt_queue_overflow", n));
    this.queue.load("push");
    this.queue.remove(this.queue.items.filter((item) => !valid(item.receipt)));
  }

  get items(): Receipt[] {
    return this.queue.items.map((item) => item.receipt);
  }

  add(receipts: unknown[]) {
    for (const receipt of receipts.filter(valid)) {
      // The opaque token stays in the value and never becomes a storage key.
      this.queue.push({ anonymous_id: "push", event_id: crypto.randomUUID(), timestamp: new Date(this.deps.now()).toISOString(), receipt });
    }
  }

  async flush(): Promise<void> {
    const { now, fetcher, url } = this.deps;
    if (this.inFlight || !this.queue.items.length || now() < this.retryAt) return;
    this.queue.reconcile();
    this.inFlight = true;
    try {
      while (this.queue.items.length) {
        const chunk = this.queue.items.slice(0, MAX_RECEIPTS);
        const result = await post(fetcher, url, this.body(chunk), chunk.length);
        if (isRetryable(result.status, result.code) && !(result.status >= 200 && result.status < 300)) {
          const delay = backoffDelay(this.attempt++, this.deps.random(), result.retryAfterMs);
          this.retryAt = now() + delay;
          break;
        }
        this.attempt = 0;
        this.queue.remove(chunk);
        if (result.status < 200 || result.status >= 300) this.deps.error("receipts_rejected", result.status);
      }
    } finally {
      this.inFlight = false;
    }
  }

  // A beacon is best effort. Keep it queued until an HTTP response confirms it.
  beaconAll() {
    if (this.inFlight || this.deps.now() < this.retryAt) return;
    this.queue.reconcile();
    for (let start = 0; start < this.queue.items.length; start += MAX_RECEIPTS) {
      if (!beacon(this.deps.url, this.body(this.queue.items.slice(start, start + MAX_RECEIPTS)))) return;
    }
  }

  private body(items: Item[]) {
    return JSON.stringify({ receipts: items.map((item) => item.receipt), sent_at: new Date(this.deps.now()).toISOString() });
  }
}
