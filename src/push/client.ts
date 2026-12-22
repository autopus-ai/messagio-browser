import { backoffDelay, isRetryable } from "../batching";
import type { ErrorHandler, Msgmcp } from "../client";
import { defaultStorage, keyValue, storageScope } from "../storage";
import { post } from "../transport";
import { consentItem, DEFAULT_NIGHT_WORDING, effectiveWording, kstDate, noticeText, wordingHash } from "./consent";
import { showConsentSettings, type ConsentChange, type ConsentResult } from "./consent-ui";
import { currentPermission, iosMajor, isIOS, isStandalone, pushSupported, SOFT_PROMPT, softPrompt, showHomeScreenGuide,
  type SoftPromptCopy } from "./permission";
import { takeFragment } from "./fragment";
import { ReceiptQueue } from "./receipts";
import { deviceContext, planRegistration } from "./register";
import { PushStore } from "./storage";
import { registration, subscription, subscriptionKeys, vapidKey, type ServiceWorkerSource } from "./subscribe";
import { isTestEnrollment, SCREEN_ID, webPermission, type Permission } from "./wire";

export interface PushOptions {
  appId: string;
  vapidPublicKey: string;
  // The sender's 명칭, shown in the processing-result notice.
  sender: string;
  serviceWorker?: ServiceWorkerSource;
  serviceWorkerScope?: string;
  softPrompt?: Partial<SoftPromptCopy> | false;
  promptCooldownDays?: number;
  wording?: string;
  nightWording?: string;
  screenId?: string;
  appVersion?: string;
  // A console test-device enrollment token to present on the next registration. A page opened
  // from the console's link carries it as #msgmcp_push_test=<token>, which is read without this.
  testEnrollment?: string;
  onDeepLink?: (url: string) => void;
  onError?: ErrorHandler;
  fetch?: typeof fetch;
  storage?: Storage | null;
  now?: () => number;
  random?: () => number;
  uuid?: () => string;
}

export type SubscribeStatus = "subscribed" | "denied" | "dismissed" | "unsupported" | "add_to_home_screen" | "failed";
export interface SubscribeResult {
  status: SubscribeStatus;
  deviceId: string | null;
}

const DEEP_LINK_HASH = "#msgmcp_deep_link=";
const TEST_ENROLLMENT_HASH = "#msgmcp_push_test=";

// MsgmcpPush adds web push to a Msgmcp client: subscription and device registration (PCL01),
// push advertising consent with wording proof, and the receipts queue (PCL03). It shares the
// client's publishable key, anonymous id, identity token and batch timer.
export class MsgmcpPush {
  private readonly store: PushStore;
  private readonly receipts: ReceiptQueue;
  private readonly key: Uint8Array;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly uuid: () => string;
  private readonly error: ErrorHandler;
  private readonly wording: string;
  private readonly nightWording: string;
  private readonly unlisten: () => void;
  private syncing: Promise<void> | null = null;
  private enrollment: string | null = null;
  private retryAt = 0;
  private attempt = 0;

  constructor(private readonly sdk: Msgmcp, private readonly options: PushOptions) {
    if (sdk.previewOnly) throw new Error("msgmcp: push unavailable in preview");
    if (!/^pap_[0-9a-f]{32}$/.test(options.appId)) throw new Error("msgmcp: a push app id (pap_...) is required");
    this.key = vapidKey(options.vapidPublicKey);
    this.fetcher = options.fetch ?? ((...args) => fetch(...args));
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
    this.uuid = options.uuid ?? (() => crypto.randomUUID());
    this.error = options.onError ?? (() => {});
    this.store = new PushStore(keyValue(options.storage === undefined ? defaultStorage() : options.storage,
      storageScope(sdk) + options.appId + ":"));
    const ad = effectiveWording(options.wording);
    const night = effectiveWording(options.nightWording, DEFAULT_NIGHT_WORDING);
    if (ad.warning || night.warning) console.warn("msgmcp: a consent wording must contain 광고; the default wording is shown instead");
    this.wording = ad.effective;
    this.nightWording = night.effective;
    this.receipts = new ReceiptQueue({
      store: this.store, url: this.url("push/receipts"), fetcher: this.fetcher, now: this.now, random: this.random, error: this.error,
    });
    this.unlisten = sdk.listen((event) => {
      if (event === "consent" || event === "destroy") return;
      if (event === "hide") return this.receipts.beaconAll();
      if (event === "tick") void this.receipts.flush();
      void this.sync();
    });
    if (options.testEnrollment !== undefined) this.enrollTestDevice(options.testEnrollment, false);
    const enrollment = takeFragment(TEST_ENROLLMENT_HASH);
    if (enrollment !== null) this.enrollTestDevice(enrollment, false);
    const link = takeFragment(DEEP_LINK_HASH);
    if (link !== null) this.deepLink(link);
    if (pushSupported()) {
      navigator.serviceWorker.addEventListener("message", this.onMessage);
      void this.sync().then(() => this.tellWorker());
    }
  }

  get permission(): Permission {
    return currentPermission();
  }

  get deviceId(): string | null {
    return this.store.state.ack?.device_id ?? null;
  }

  consent() {
    const { push_ad, push_night } = this.store.state.consent ?? {};
    return { ad: push_ad === "GRANTED", night: push_night === "GRANTED" };
  }

  // subscribe asks for permission (soft prompt first, the iOS home screen guide where needed),
  // subscribes with the app's VAPID key and registers the device. Call it from a click.
  async subscribe(): Promise<SubscribeResult> {
    const result = (status: SubscribeStatus): SubscribeResult => ({ status, deviceId: this.deviceId });
    if (isIOS() && !isStandalone()) {
      const major = iosMajor(navigator.userAgent);
      if (major !== null && major < 16.04) return result("unsupported");
      await showHomeScreenGuide();
      return result("add_to_home_screen");
    }
    if (!pushSupported()) return result("unsupported");
    let permission = this.permission;
    if (permission === "unknown") {
      const copy = this.options.softPrompt;
      if (copy === false) permission = webPermission(await Notification.requestPermission());
      else {
        const asked = await softPrompt({ ...SOFT_PROMPT, ...copy });
        if (asked === "dismissed") {
          this.store.update({ prompt_dismissed_at: this.now() });
          return result("dismissed");
        }
        permission = asked;
      }
    }
    if (permission !== "granted") {
      await this.sync();
      return result(this.permission === "denied" ? "denied" : "dismissed");
    }
    try {
      const reg = await this.registration(true);
      if (!reg || !(await subscription(reg, this.key, true, true))) return result("failed");
      this.tellWorker(reg);
      await this.sync(true);
      return result(this.store.state.ack?.subscribed ? "subscribed" : "failed");
    } catch (failure) {
      this.error("push_subscribe_failed", failure);
      return result("failed");
    }
  }

  // enrollTestDevice presents a console test-device enrollment token once, on the next
  // registration (which it forces), so this browser becomes one of the member's test devices.
  // The token is dropped once the server answers it, except on a retryable failure.
  enrollTestDevice(token: string, sync = true): Promise<void> {
    if (!isTestEnrollment(token)) {
      this.error("push_test_enrollment_invalid", "malformed");
      return Promise.resolve();
    }
    this.enrollment = token;
    return sync ? this.sync(true) : Promise.resolve();
  }

  // shouldPrompt is false while the soft prompt is in its cool-down after 나중에.
  shouldPrompt(): boolean {
    const at = this.store.state.prompt_dismissed_at ?? 0;
    return this.permission === "unknown" && this.now() - at >= (this.options.promptCooldownDays ?? 7) * 86400000;
  }

  // sync registers the device when x-sdk-guidance.register_when says so. It runs on the batch
  // timer, after identify and reset, and after subscribe (force skips the backoff).
  sync(force = false): Promise<void> {
    if (force) this.retryAt = 0;
    this.syncing ??= this.register().finally(() => (this.syncing = null));
    return this.syncing;
  }

  // setPushConsent records push advertising (ad) and night consent for this device, with the
  // hash of the wording shown, and for the signed-in profile too while an identity token is held.
  // It is sent at once (not through the analytics queue) and answers the processing-result notices.
  async setPushConsent(change: ConsentChange, options: { actionId?: "msgmcp_unsubscribe" } = {}): Promise<ConsentResult> {
    const ack = this.store.state.ack;
    const kinds = ([["push_ad", change.ad], ["push_night", change.night]] as const)
      .filter(([, value]) => value !== undefined)
      .map(([kind, value]) => [kind, value ? "GRANTED" : "DENIED"] as const);
    if (!ack || !kinds.length) return { ok: false, code: ack ? "consent_invalid" : "device_not_registered", notices: [] };
    const identity = this.sdk.identity();
    const items = [];
    for (const [kind, value] of kinds) {
      items.push(consentItem({
        kind, value, deviceId: ack.device_id, screenId: this.options.screenId ?? SCREEN_ID, actionId: options.actionId,
        wordingHash: await wordingHash(kind === "push_ad" ? this.wording : this.nightWording),
        eventId: this.uuid().toLowerCase(), anonymousId: this.sdk.anonymousId, userId: identity?.userId, nowMs: this.now(),
      }));
    }
    const body = { batch: items, sent_at: new Date(this.now()).toISOString(), ...(identity ? { identity_token: identity.token } : {}) };
    const answer = await post(this.fetcher, this.url("batch"), JSON.stringify(body), items.length);
    if (answer.status < 200 || answer.status >= 300 || answer.rejected.length) {
      return { ok: false, code: answer.rejected[0] ?? answer.code ?? String(answer.status), notices: [] };
    }
    const consent = { ...this.store.state.consent };
    for (const [kind, value] of kinds) consent[kind] = value;
    this.store.update({ consent });
    const date = kstDate(this.now());
    return { ok: true, notices: kinds.map(([kind, value]) => noticeText(this.options.sender, date, kind, value)) };
  }

  showConsentSettings(): Promise<void> {
    return showConsentSettings({
      sender: this.options.sender, wording: this.wording, nightWording: this.nightWording,
      state: () => this.consent(), setPushConsent: (change) => this.setPushConsent(change),
    });
  }

  flushReceipts() {
    return this.receipts.flush();
  }

  destroy() {
    this.unlisten();
    if (pushSupported()) navigator.serviceWorker.removeEventListener("message", this.onMessage);
  }

  private url(path: string) {
    return `${this.sdk.endpoint}/v1/client/${path}?k=${this.sdk.key}`;
  }

  private registration(register: boolean) {
    const { serviceWorker = "/msgmcp-sw.js", serviceWorkerScope } = this.options;
    return registration(serviceWorker, serviceWorkerScope, this.sdk.key, this.sdk.endpoint, register);
  }

  // tellWorker gives the service worker the key and API base (a customer worker that imports
  // msgmcp-sw.js has no query string) and takes back the receipts it could not post.
  private async tellWorker(reg?: ServiceWorkerRegistration | null) {
    reg ??= await this.registration(false).catch(() => null);
    const worker = reg?.active ?? reg?.waiting ?? reg?.installing;
    worker?.postMessage({ msgmcp: "config", key: this.sdk.key, api: this.sdk.endpoint });
    worker?.postMessage({ msgmcp: "drain", key: this.sdk.key, api: this.sdk.endpoint });
  }

  private onMessage = (event: MessageEvent) => {
    const data = event.data;
    if (data?.msgmcp === "receipts" && data.key === this.sdk.key && data.api === this.sdk.endpoint && Array.isArray(data.receipts)) {
      this.receipts.add(data.receipts);
    }
    if (data?.msgmcp === "deep_link" && typeof data.url === "string") this.deepLink(data.url);
  };

  private deepLink(url: string) {
    if (this.options.onDeepLink) this.options.onDeepLink(url);
    else location.assign(url);
  }

  private async register(): Promise<void> {
    const ack = this.store.state.ack ?? null;
    const permission = this.permission;
    if (!pushSupported() || this.now() < this.retryAt || (!ack && permission !== "granted")) return;
    const reg = await this.registration(false).catch(() => null);
    // Only a device this SDK registered before is resubscribed in the background, and a
    // subscription under another VAPID key (another push vendor) is never replaced here.
    const created = !!ack && permission === "granted";
    const keys = reg ? subscriptionKeys(await subscription(reg, this.key, created, false).catch(() => null)) : null;
    const token = keys?.endpoint ?? ack?.token;
    const webKeys = keys ? { p256dh: keys.p256dh, auth: keys.auth } : ack?.web_keys;
    if (!token || !webKeys) return;
    const plan = planRegistration({
      appId: this.options.appId, acknowledged: ack, token, webKeys, permission, anonymousId: this.sdk.anonymousId,
      identity: this.sdk.identity(), context: deviceContext(this.options.appVersion), nowMs: this.now(),
      testEnrollment: this.enrollment,
    });
    if (typeof plan === "string") return this.error("push_register_invalid", plan);
    if (!plan) return;
    const answer = await post(this.fetcher, this.url("push/devices"), JSON.stringify(plan.request));
    const retry = isRetryable(answer.status, answer.code);
    if (plan.request.test_enrollment === this.enrollment && !retry) this.enrollment = null;
    if (answer.status >= 200 && answer.status < 300 && typeof answer.answer?.device_id === "string") {
      this.attempt = 0;
      return this.store.update({ ack: { ...plan.next, device_id: answer.answer.device_id, subscribed: answer.answer.subscribed === true } });
    }
    // A refused test enrollment refuses only the enrollment: the rest of the request goes again.
    if (plan.request.test_enrollment && (answer.code === "test_enrollment_invalid" || answer.code === "test_device_limit")) {
      this.error("push_test_enrollment_rejected", answer.code);
      return this.register();
    }
    // A final refusal waits an hour so the timer does not resend the same request every tick.
    this.retryAt = this.now() + (retry ? backoffDelay(this.attempt++, this.random(), answer.retryAfterMs) : 3600000);
    if (!retry) this.error("push_register_rejected", answer.code ?? answer.status);
  }
}
