import { backoffDelay, isRetryable } from "../batching";
import { beacon, post } from "../transport";
import type { PushStore } from "./storage";
import { isReceiptToken, MAX_RECEIPTS, type Receipt } from "./wire";

export const RECEIPT_QUEUE_LIMIT = 500;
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
// gate; a 2xx answer is final for every item, including receipt_invalid and duplicates.
export class ReceiptQueue {
  items: Receipt[];
  private inFlight = false;
  private attempt = 0;
  private retryAt = 0;

  constructor(private readonly deps: ReceiptDeps) {
    this.items = deps.store.loadReceipts().filter(valid);
  }

  add(receipts: unknown[]) {
    this.items.push(...receipts.filter(valid));
    const excess = this.items.length - RECEIPT_QUEUE_LIMIT;
    if (excess > 0) {
      this.items.splice(0, excess);
      this.deps.error("receipt_queue_overflow", excess);
    }
    this.deps.store.saveReceipts(this.items);
  }

  async flush(): Promise<void> {
    const { now, fetcher, url } = this.deps;
    if (this.inFlight || !this.items.length || now() < this.retryAt) return;
    this.inFlight = true;
    try {
      while (this.items.length) {
        const chunk = this.items.slice(0, MAX_RECEIPTS);
        const result = await post(fetcher, url, this.body(chunk));
        if (isRetryable(result.status, result.code) && !(result.status >= 200 && result.status < 300)) {
          const delay = backoffDelay(this.attempt++, this.deps.random(), result.retryAfterMs);
          this.retryAt = now() + delay;
          break;
        }
        this.attempt = 0;
        this.remove(chunk);
        if (result.status < 200 || result.status >= 300) this.deps.error("receipts_rejected", result.status);
      }
    } finally {
      this.inFlight = false;
    }
  }

  // beaconAll hands what it can to sendBeacon when the page goes away.
  beaconAll() {
    while (this.items.length && !this.inFlight) {
      const chunk = this.items.slice(0, MAX_RECEIPTS);
      if (!beacon(this.deps.url, this.body(chunk))) return;
      this.remove(chunk);
    }
  }

  private body(receipts: Receipt[]) {
    return JSON.stringify({ receipts, sent_at: new Date(this.deps.now()).toISOString() });
  }

  private remove(sent: Receipt[]) {
    const gone = new Set(sent);
    this.items = this.items.filter((item) => !gone.has(item));
    this.deps.store.saveReceipts(this.items);
  }
}
