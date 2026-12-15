import { KEYS, type KeyValue } from "./storage";
import type { Item } from "./validate";

export const QUEUE_LIMIT = 500;

// The in-memory queue is authoritative; the localStorage mirror only exists so events
// survive a reload. It is written only after analytics consent is granted, because a
// pending consent must leave no trace on the device.
export class Queue {
  items: Item[] = [];
  private persistent = false;

  constructor(private readonly kv: KeyValue, private readonly overflow: (dropped: number) => void) {}

  setPersistent(persistent: boolean) {
    this.persistent = persistent;
    if (persistent) this.save();
    else this.kv.remove(KEYS.queue);
  }

  load() {
    try {
      const stored = JSON.parse(this.kv.get(KEYS.queue) ?? "[]");
      if (Array.isArray(stored)) this.items = stored.filter((item) => item && typeof item === "object").concat(this.items);
    } catch {
      this.kv.remove(KEYS.queue);
    }
    this.trim();
    this.save();
  }

  push(item: Item) {
    this.items.push(item);
    this.trim();
    this.save();
  }

  remove(sent: Item[]) {
    const gone = new Set(sent);
    this.items = this.items.filter((item) => !gone.has(item));
    this.save();
  }

  replace(previous: Item[], next: Item[]) {
    this.items = this.items.map((item) => {
      const index = previous.indexOf(item);
      return index < 0 ? item : next[index];
    });
    this.save();
  }

  clear() {
    this.items = [];
    this.save();
  }

  private trim() {
    const excess = this.items.length - QUEUE_LIMIT;
    if (excess > 0) {
      this.items.splice(0, excess);
      this.overflow(excess);
    }
  }

  private save() {
    if (this.persistent) this.kv.set(KEYS.queue, JSON.stringify(this.items));
  }
}
