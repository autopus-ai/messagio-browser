import { onNavigation } from "../navigation";
import type { Msgmcp } from "../client";
import { show, type Shown } from "./dom";
import { mountForm } from "./form";
import { Frequencies, matchesPage, safeStore } from "./rules";
import type { Eligible, OnsiteMessage } from "./types";

export interface OnsiteOptions {
  fetch?: typeof fetch;
  now?: () => number;
  // localStorage and sessionStorage stand-ins; null keeps frequency in memory only.
  storage?: Storage | null;
  sessionStorage?: Storage | null;
  onError?: (code: string, detail?: unknown) => void;
}

const MIN_REFRESH_SECONDS = 60;

// MsgmcpOnsite fetches the on-site messages eligible for this visitor (COP01) and shows them
// when their page rules, trigger and frequency allow, one at a time. Impressions, clicks,
// dismissals and form submissions go through the client's own track queue.
export class MsgmcpOnsite {
  private messages: OnsiteMessage[] = [];
  private current: { id: string; shown: Shown } | null = null;
  private readonly queue: OnsiteMessage[] = [];
  private readonly armed = new Map<string, () => void>();
  private readonly fetcher: typeof fetch;
  private readonly frequencies: Frequencies;
  private readonly error: (code: string, detail?: unknown) => void;
  private readonly unlisten: () => void;
  private readonly stopNavigation: () => void;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private generation = 0;
  private destroyed = false;
  private started = false;

  constructor(
    private readonly sdk: Msgmcp,
    options: OnsiteOptions = {},
  ) {
    if (sdk.previewOnly) throw new Error("msgmcp: on-site messages unavailable in preview");
    this.fetcher = options.fetch ?? ((...args) => fetch(...args));
    const now = options.now ?? Date.now;
    this.error = options.onError ?? (() => {});
    this.frequencies = new Frequencies(
      safeStore(() => (options.storage === undefined ? globalThis.localStorage : options.storage)),
      safeStore(() => (options.sessionStorage === undefined ? globalThis.sessionStorage : options.sessionStorage)),
      now,
    );
    this.unlisten = sdk.listen((event) => {
      if (event === "destroy") return this.destroy();
      if (event === "reset" || (event === "consent" && sdk.consent !== "granted")) this.clear();
      // A grant after init starts the first read on the next batch tick.
      if (event === "identify" || event === "reset" || (event === "tick" && !this.started)) void this.refresh();
    });
    this.stopNavigation = onNavigation(() => this.evaluate());
    void this.refresh();
  }

  // refresh asks COP01 again. Nothing is fetched until analytics consent is granted, exactly as
  // the client sends no event before it.
  async refresh(): Promise<void> {
    if (this.destroyed) return;
    clearTimeout(this.refreshTimer);
    const generation = ++this.generation;
    const identity = this.sdk.identity();
    if (generation !== this.generation || this.sdk.consent !== "granted") return;
    this.started = true;
    const body = JSON.stringify({ anonymous_id: this.sdk.anonymousId, ...(identity ? { identity_token: identity.token } : {}) });
    let refreshAfter = 300;
    try {
      const answer = await this.fetcher(`${this.sdk.endpoint}/v1/client/onsite?k=${this.sdk.key}`, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body,
        credentials: "omit",
      });
      if (!answer.ok) {
        this.error("onsite_fetch_failed", answer.status);
      } else {
        const eligible = (await answer.json()) as Eligible;
        if (generation !== this.generation || this.destroyed) return;
        this.messages = Array.isArray(eligible.messages) ? eligible.messages : [];
        refreshAfter = eligible.refresh_after_seconds;
        this.evaluate();
      }
    } catch (error) {
      this.error("onsite_fetch_failed", error);
    }
    if (!this.destroyed && generation === this.generation) {
      this.refreshTimer = setTimeout(() => void this.refresh(), Math.max(MIN_REFRESH_SECONDS, refreshAfter || 0) * 1000);
    }
  }

  destroy() {
    this.destroyed = true;
    this.clear();
    this.unlisten();
    this.stopNavigation();
  }

  private clear() {
    this.generation++;
    this.started = false;
    this.messages = [];
    clearTimeout(this.refreshTimer);
    this.disarmAll();
    this.queue.length = 0;
    this.current?.shown.close();
    this.current = null;
  }

  // evaluate arms the trigger of every message eligible on the current page and disarms the rest.
  private evaluate() {
    if (this.destroyed) return;
    this.disarmAll();
    const path = location.pathname + location.search;
    for (const message of this.messages) {
      if (this.current?.id === message.id || !matchesPage(message.pages ?? [], path)) continue;
      if (!this.frequencies.allowed(message.id, message.frequency)) continue;
      this.arm(message);
    }
  }

  private disarmAll() {
    for (const stop of this.armed.values()) stop();
    this.armed.clear();
  }

  private arm(message: OnsiteMessage) {
    const fire = () => {
      this.armed.get(message.id)?.();
      this.armed.delete(message.id);
      this.enqueue(message);
    };
    const trigger = message.trigger;
    if (trigger.kind === "AFTER_SECONDS") {
      const timer = setTimeout(fire, (trigger.seconds ?? 0) * 1000);
      this.armed.set(message.id, () => clearTimeout(timer));
    } else if (trigger.kind === "SCROLL_PERCENT") {
      const onScroll = () => {
        const doc = document.documentElement;
        const room = doc.scrollHeight - innerHeight;
        const percent = room <= 0 ? 100 : (scrollY / room) * 100;
        if (percent >= (trigger.percent ?? 0)) fire();
      };
      addEventListener("scroll", onScroll, { passive: true });
      this.armed.set(message.id, () => removeEventListener("scroll", onScroll));
      onScroll();
    } else if (trigger.kind === "EXIT_INTENT") {
      // Exit intent exists only for a fine pointer (a desktop mouse); touch devices never fire.
      if (typeof matchMedia !== "function" || !matchMedia("(pointer: fine)").matches) return;
      const onOut = (event: MouseEvent) => {
        if (!event.relatedTarget && event.clientY <= 0) fire();
      };
      document.addEventListener("mouseout", onOut);
      this.armed.set(message.id, () => document.removeEventListener("mouseout", onOut));
    } else {
      this.armed.set(message.id, () => {});
      fire();
    }
  }

  private enqueue(message: OnsiteMessage) {
    if (this.current) {
      if (this.current.id !== message.id && !this.queue.some((queued) => queued.id === message.id)) this.queue.push(message);
      return;
    }
    this.display(message);
  }

  private display(message: OnsiteMessage) {
    if (!this.frequencies.allowed(message.id, message.frequency)) return this.next();
    const properties = { message_id: message.id };
    const shown = show(message, {
      dismiss: (forever) => {
        if (forever) this.frequencies.hideForever(message.id);
        this.sdk.track("onsite.dismiss", properties);
        this.done(message.id);
      },
      click: () => {
        this.sdk.track("onsite.click", properties);
        this.done(message.id);
      },
    });
    this.current = { id: message.id, shown };
    this.frequencies.shown(message.id);
    this.sdk.track("onsite.impression", properties);
    if (message.form) {
      void mountForm(shown.body, this.sdk.endpoint, message.form, this.fetcher, () => this.sdk.track("onsite.form_submit", properties));
    }
  }

  private done(id: string) {
    if (this.current?.id === id) this.current = null;
    this.next();
  }

  private next() {
    const following = this.queue.shift();
    if (following) this.display(following);
  }
}
