import { KEYS, type KeyValue } from "./storage";
import type { Item } from "./validate";

export const QUEUE_LIMIT = 500;
// Web Storage enumeration is unordered. The symbol preserves FIFO for events
// with identical timestamps without adding fields to the API payload.
const ordinal = Symbol();
type Entry = Item & { [ordinal]?: number };
const keyOf = (item: Entry) =>
  KEYS.queue + item.timestamp + "/" + String(item[ordinal]).padStart(10, "0") + "/" + item.event_id;

// A write or receipt for one event must never overwrite a sibling tab's backlog.
// Only the initial restore reads other tabs' items. Concurrent retries use the
// original event id, the server's deduplication key.
export class Queue {
  items: Item[] = [];
  private serial = 0;
  private persistent = false;

  constructor(private readonly kv: KeyValue, private readonly overflow: (dropped: number) => void) {}

  persist() {
    if (this.persistent) return;
    this.persistent = true;
    this.items.forEach((item) => this.save(item));
  }

  load(id: string) {
    this.persistent = true;
    for (const key of this.kv.keys(KEYS.queue).sort()) {
      try {
        const item = JSON.parse(this.kv.get(key)!);
        const serial = Number(key.split("/")[1]);
        item[ordinal] = serial;
        if (Number.isSafeInteger(serial) && item.anonymous_id === id && key === keyOf(item)) {
          this.serial = Math.max(this.serial, serial);
          this.items.push(item);
          continue;
        }
      } catch {
        // A corrupt record must not block recovery of unrelated events.
      }
      this.kv.remove(key);
    }
    this.trim();
  }

  push(item: Entry) {
    item[ordinal] = ++this.serial;
    this.items.push(item);
    this.trim();
    this.save(item);
  }

  remove(sent: Item[]) {
    const gone = new Set(sent);
    this.items = this.items.filter((item) => !gone.has(item));
    if (this.persistent) for (const item of sent) this.kv.remove(keyOf(item));
  }

  reconcile() {
    if (this.persistent) this.items = this.items.filter((item) => this.kv.get(keyOf(item)) !== null);
  }

  replace(previous: Item[], next: Item[]) {
    this.items = this.items.map((item) => {
      const index = previous.indexOf(item);
      if (index < 0) return item;
      this.save(next[index]);
      return next[index];
    });
  }

  clear(purge: boolean) {
    this.remove(this.items);
    if (purge) for (const key of this.kv.keys(KEYS.queue)) this.kv.remove(key);
    this.persistent = false;
  }

  private trim() {
    const excess = this.items.length - QUEUE_LIMIT;
    if (excess > 0) {
      this.remove(this.items.slice(0, excess));
      this.overflow(excess);
    }
  }

  private save(item: Item) {
    if (!this.persistent) return;
    this.kv.set(keyOf(item), JSON.stringify(item));
    // Pages share the durable budget. Keep the cheap local trim for a single
    // writer and enumerate only when the origin could be above the limit.
    const keys = this.kv.keys(KEYS.queue, QUEUE_LIMIT);
    if (keys.length > QUEUE_LIMIT) {
      for (const key of keys.sort().slice(0, -QUEUE_LIMIT)) this.kv.remove(key);
      this.reconcile();
      this.overflow(keys.length - QUEUE_LIMIT);
    }
  }
}
