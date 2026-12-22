import { backoffDelay, isRetryable, isStale, QUIET_CODES, splitBatch } from "./batching";
import { Queue } from "./queue";
import { defaultStorage, KEYS, keyValue, storageScope, type KeyValue } from "./storage";
import { inspectIdentityToken } from "./token";
import { beacon, post } from "./transport";
import { byteLength, piiHint, validateItem, type Item, type Json } from "./validate";

export const VERSION = "0.2.1";
const ANON = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_ITEMS = 100;
const MAX_BYTES = 65536;

export type Consent = "pending" | "granted" | "denied";
export type ErrorHandler = (code: string, detail?: unknown) => void;
// SdkEvent is what add-ons such as the push module (a separate entry, @messagio/sdk-browser/push)
// follow: the batch timer tick, the page being hidden, and identity, consent and teardown changes.
export type SdkEvent = "tick" | "hide" | "identify" | "reset" | "consent" | "destroy";
export interface MsgmcpOptions {
  key: string;
  endpoint?: string;
  appVersion?: string;
  flushIntervalMs?: number;
  flushAt?: number;
  onError?: ErrorHandler;
  // debug logs each kind of quiet server drop (see QUIET_CODES) once with console.debug.
  debug?: boolean;
  fetch?: typeof fetch;
  storage?: Storage | null;
  // A local simulator cannot inherit consent or send even an identify item.
  previewOnly?: boolean;
  now?: () => number;
  random?: () => number;
  uuid?: () => string;
}
interface Outgoing {
  items: Item[];
  body: string;
}

function uuidv4() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const strip = ({ user_id, traits, ...rest }: Item): Item => rest;

// Msgmcp is the browser client for a publishable key. It never reads anything back from
// the server: the client route is write-only, so the only state it keeps is the queue, the
// anonymous id, the consent choice and the identity token its own backend issued.
export class Msgmcp {
  consent: Consent;
  anonymousId: string;
  readonly key: string;
  readonly endpoint: string;
  readonly previewOnly: boolean;
  private readonly listeners = new Set<(event: SdkEvent) => void>();
  private token: string | null;
  private readonly kv: KeyValue;
  private readonly queue: Queue;
  private readonly url: string;
  private readonly context: Record<string, Json>;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly uuid: () => string;
  private readonly error: ErrorHandler;
  private readonly flushAt: number;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly warned = new Set<string>();
  private readonly debug: boolean;
  private generation = 0;
  private inFlight = false;
  private attempt = 0;
  private retryAt = 0;
  private destroyed = false;

  constructor(options: MsgmcpOptions) {
    if (!/^pk_[0-9a-f]{32}$/.test(options.key)) throw new Error("msgmcp: a publishable key (pk_...) is required");
    this.key = options.key;
    this.endpoint = (options.endpoint ?? "https://api.messag.io").replace(/\/+$/, "");
    this.url = `${this.endpoint}/v1/client/batch?k=${options.key}`;
    this.fetcher = options.fetch ?? ((...args) => fetch(...args));
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
    this.uuid = options.uuid ?? uuidv4;
    this.error = options.onError ?? (() => {});
    this.flushAt = options.flushAt ?? 20;
    this.debug = options.debug === true;
    this.previewOnly = options.previewOnly === true;
    this.kv = keyValue(this.previewOnly ? null : options.storage === undefined ? defaultStorage() : options.storage,
      storageScope(this));
    const stored = this.kv.get(KEYS.anonymousId);
    this.anonymousId = stored && ANON.test(stored) ? stored : this.newAnonymousId();
    this.token = this.kv.get(KEYS.token);
    const consent = this.kv.get(KEYS.consent);
    this.consent = consent === "granted" || consent === "denied" ? consent : "pending";
    this.queue = new Queue(this.kv, (dropped) => this.error("queue_overflow", dropped));
    if (this.consent === "granted") {
      this.queue.load(this.anonymousId);
    }
    const library = { name: "msgmcp-browser", version: VERSION };
    this.context = { library, ...(options.appVersion ? { app: { version: options.appVersion.slice(0, 64) } } : {}) };
    if (typeof navigator !== "undefined" && navigator.language) this.context.locale = navigator.language.slice(0, 64);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone) this.context.timezone = zone.slice(0, 64);
    this.timer = setInterval(() => {
      void this.flush();
      this.emit("tick");
    }, options.flushIntervalMs ?? 5000);
    if (typeof addEventListener === "function") {
      addEventListener("pagehide", this.onHide);
      addEventListener("visibilitychange", this.onHide);
      addEventListener("storage", this.sync);
    }
  }

  get queued() {
    return this.queue.items.length;
  }

  track(event: string, properties?: Record<string, Json>) {
    this.enqueue({ type: "track", event, ...(properties ? { properties } : {}) });
  }

  // identify needs a token minted by the customer's backend for exactly this user id.
  identify(userId: string, { token, traits }: { token: string; traits?: Record<string, Json> }) {
    this.sync();
    const info = inspectIdentityToken(token, this.now() / 1000);
    if (!info.sendable || info.sub !== userId) return this.error("identity_token_invalid");
    this.token = token;
    this.kv.set(KEYS.token, token);
    this.enqueue({ type: "identify", user_id: userId, ...(traits ? { traits } : {}) });
    this.emit("identify");
  }

  // identity is the signed-in user while its token is still sendable, else null.
  identity(): { userId: string; token: string } | null {
    this.sync();
    const sub = this.tokenSub();
    return sub && this.token ? { userId: sub, token: this.token } : null;
  }

  // listen follows SdkEvent; the returned function stops it.
  listen(listener: (event: SdkEvent) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  // Marketing consent can only be withdrawn here; granting it needs the secret-key path.
  setConsent({ analytics, marketing }: { analytics: boolean; marketing?: false }) {
    this.sync();
    this.consent = analytics ? "granted" : "denied";
    this.kv.set(KEYS.consent, this.consent);
    if (!analytics) {
      this.rotate();
      this.emit("consent");
      return;
    }
    this.queue.persist();
    this.enqueue({ type: "identify", consent: { analytics: "GRANTED", ...(marketing === false ? { marketing: "DENIED" } : {}) } });
    this.emit("consent");
    void this.flush();
  }

  reset() {
    this.sync();
    this.rotate();
    if (this.consent === "granted") this.queue.persist();
    this.emit("reset");
  }

  private rotate() {
    this.generation++;
    this.queue.clear(true);
    this.token = null;
    this.kv.remove(KEYS.token);
    this.anonymousId = this.newAnonymousId();
  }

  // A storage event may not have arrived before a sibling tab tries to send.
  // Rotating the id on withdrawal also invalidates rapid deny/grant cycles.
  private sync = () => {
    if (this.destroyed) return;
    const id = this.kv.get(KEYS.anonymousId);
    const raw = this.kv.get(KEYS.consent);
    const consent = raw === "granted" || raw === "denied" ? raw : "pending";
    const reset = id !== this.anonymousId;
    this.token = this.kv.get(KEYS.token);
    if (reset || this.consent !== consent) {
      this.generation++;
      if (reset || consent !== "granted") this.queue.clear(false);
      if (reset) this.anonymousId = id && ANON.test(id) ? id : this.newAnonymousId();
      this.consent = consent;
      if (consent === "granted") this.queue.persist();
      this.emit(reset ? "reset" : "consent");
    }
  };

  destroy() {
    this.generation++;
    this.destroyed = true;
    this.emit("destroy");
    clearInterval(this.timer);
    this.listeners.clear();
    if (typeof removeEventListener === "function") {
      removeEventListener("pagehide", this.onHide);
      removeEventListener("visibilitychange", this.onHide);
      removeEventListener("storage", this.sync);
    }
  }

  async flush(): Promise<void> {
    if (this.destroyed || this.previewOnly || this.inFlight) return;
    this.sync();
    if (this.consent !== "granted" || this.now() < this.retryAt) return;
    // A reset or consent withdrawal invalidates the snapshot, including a
    // late response that might otherwise remove a new identity token.
    const generation = this.generation;
    const token = this.token;
    this.inFlight = true;
    try {
      for (const batch of this.prepare()) {
        if (generation !== this.generation || token !== this.token) break;
        const result = await post(this.fetcher, this.url, batch.body, batch.items.length);
        if (this.destroyed) break;
        this.sync();
        if (generation !== this.generation) break;
        if (result.status >= 200 && result.status < 300) {
          this.attempt = 0;
          this.queue.remove(batch.items);
          this.rejected(result.rejected);
        } else if (result.status === 401 && result.code === "identity_token_invalid" && token) {
          if (token !== this.token) break;
          this.token = null;
          this.kv.remove(KEYS.token);
          this.queue.replace(batch.items, batch.items.map(strip));
          break;
        } else if (isRetryable(result.status, result.code)) {
          // A time-bound 429 is the only 4xx worth retrying: rate_limited carries Retry-After,
          // and a spent monthly quota (crm_quota_exceeded) keeps backing off until it renews.
          const delay = backoffDelay(this.attempt++, this.random(), result.retryAfterMs);
          this.retryAt = this.now() + delay;
          if (delay < 2 ** 31) setTimeout(() => void this.flush(), delay);
          break;
        } else {
          this.queue.remove(batch.items);
          this.error("batch_rejected", result.status);
        }
      }
    } finally {
      this.inFlight = false;
    }
  }

  // pagehide always fires on unload; visibilitychange only matters when the page is hidden,
  // which on mobile is often the last moment script runs at all.
  private onHide = (event: Event) => {
    this.sync();
    if (event.type === "pagehide" || document.visibilityState === "hidden") this.emit("hide");
    if (this.previewOnly || this.now() < this.retryAt || this.consent !== "granted" || (event.type === "visibilitychange" && document.visibilityState !== "hidden")) return;
    for (const batch of this.prepare()) {
      if (!beacon(this.url, batch.body)) break;
      // sendBeacon confirms enqueueing only. Keep the id until an HTTP receipt.
    }
  };

  private emit(event: SdkEvent) {
    for (const listener of this.listeners) listener(event);
  }

  // rejected reports per-item outcomes of an accepted batch. Nothing is retried: the items
  // already left the queue, and quiet codes are only logged, once per code, in debug mode.
  private rejected(codes: string[]) {
    for (const code of codes) {
      if (!QUIET_CODES.includes(code)) this.error("item_rejected", code);
      else if (this.debug && !this.warned.has(`#${code}`)) {
        this.warned.add(`#${code}`);
        console.debug(`msgmcp: the server dropped an event (${code}); later ones are not logged`);
      }
    }
  }

  // id returns a lowercase UUIDv4, the only event id the client route accepts; an injected
  // generator that returns anything else falls back to the built-in one.
  private id() {
    const id = this.uuid().toLowerCase();
    return ANON.test(id) ? id : uuidv4();
  }

  private newAnonymousId() {
    const id = this.id();
    this.kv.set(KEYS.anonymousId, id);
    return id;
  }

  private tokenSub(): string | null {
    const info = inspectIdentityToken(this.token, this.now() / 1000);
    return info.sendable ? info.sub : null;
  }

  private enqueue(partial: Item) {
    this.sync();
    if (this.previewOnly || this.consent === "denied") return;
    const sub = this.tokenSub();
    const item: Item = {
      ...partial,
      event_id: this.id(),
      anonymous_id: this.anonymousId,
      ...(sub && partial.type === "track" ? { user_id: sub } : {}),
      timestamp: new Date(this.now()).toISOString(),
      context: this.context,
    };
    const code = validateItem(item, true, sub !== null);
    if (code) return this.error(code, partial);
    for (const key of [item.event ?? "", ...Object.keys(item.properties ?? {})]) {
      if (piiHint(key) && !this.warned.has(key)) {
        this.warned.add(key);
        console.warn(`msgmcp: "${key}" looks like personal data; send it as a trait through identify instead`);
      }
    }
    this.queue.push(item);
    if (this.consent === "granted" && this.queued >= this.flushAt) void this.flush();
  }

  // prepare drops what the server could only refuse and cuts the rest into bodies.
  private prepare(): Outgoing[] {
    this.queue.reconcile();
    const now = this.now();
    const stale = this.queue.items.filter((item) => isStale(now, Date.parse(item.timestamp)));
    if (stale.length) this.queue.remove(stale);
    const items = this.queue.items;
    const sub = this.tokenSub();
    const outgoing = items.map((item) => (sub && (item.user_id ?? sub) === sub ? item : strip(item)));
    const envelope = { batch: [] as Item[], sent_at: new Date(now).toISOString(), ...(sub ? { identity_token: this.token } : {}) };
    const sizes = outgoing.map((item) => byteLength(JSON.stringify(item)));
    const { chunks, oversize } = splitBatch(sizes, MAX_ITEMS, MAX_BYTES, byteLength(JSON.stringify(envelope)));
    if (oversize.length) {
      this.queue.remove(oversize.map((index) => items[index]));
      this.error("item_too_large", oversize.length);
    }
    return chunks.map((chunk) => ({
      items: chunk.map((index) => items[index]),
      body: JSON.stringify({ ...envelope, batch: chunk.map((index) => outgoing[index]) }),
    }));
  }
}
