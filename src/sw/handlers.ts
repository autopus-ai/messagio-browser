import { acknowledged } from "../transport";
import { fitActions, renderWeb, type Rendered, type Target } from "./render";

// The service worker scope, typed down to what msgmcp-sw.js uses so the package keeps the DOM
// lib (and tests can pass a fake).
export interface SwClient {
  url: string;
  focus?(): Promise<unknown>;
  postMessage(message: unknown): void;
}
export interface SwScope {
  location: { href: string };
  registration: { scope: string; showNotification(title: string, options?: Record<string, unknown>): Promise<void> };
  clients: {
    matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<SwClient[]>;
    openWindow(url: string): Promise<SwClient | null>;
    claim?(): Promise<void>;
  };
  caches?: { open(name: string): Promise<Cache> };
  fetch: typeof fetch;
  skipWaiting?(): Promise<void>;
  addEventListener(type: string, listener: (event: any) => void): void;
}
interface Config {
  key: string;
  api: string;
}
interface Meta {
  owner: Config | null;
  rt: string | null;
  tap: Target;
  actions: Record<string, { opens: Target["kind"]; target: string | null; receipt: "opened" | null }>;
}
type ReceiptEvent = "delivered" | "opened" | "dismissed";
interface Receipt {
  receipt_token: string;
  event: ReceiptEvent;
  timestamp: string;
}

const KEY = /^pk_[0-9a-f]{32}$/;
const PENDING_LIMIT = 500;
const CACHE = "msgmcp-push";
const pending = (owner: Config) => `pending-${owner.key}-${encodeURIComponent(owner.api)}`;
export const DEEP_LINK_HASH = "#msgmcp_deep_link=";

// installMsgmcpSw adds the 메시지오 push handlers. Pushes that are not ours are left to the
// customer's own handlers, so the file can be imported into an existing service worker.
export function installMsgmcpSw(sw: SwScope) {
  const marked = sw as SwScope & { msgmcpSw?: unknown };
  if (marked.msgmcpSw) return;
  marked.msgmcpSw = { isMsgmcpPush: (payload: unknown) => renderWeb(payload) !== null };
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  };
  const entry = (name: string) => new Request(new URL(`__msgmcp/${name}`, sw.registration.scope).href);
  const read = async <T>(name: string, fallback: T): Promise<T> => {
    try {
      const hit = await (await sw.caches?.open(CACHE))?.match(entry(name));
      return hit ? await hit.json() : fallback;
    } catch {
      return fallback;
    }
  };
  const write = async (name: string, value: unknown) => {
    try {
      await (await sw.caches?.open(CACHE))?.put(entry(name), new Response(JSON.stringify(value)));
    } catch {
      // Without Cache Storage a receipt that could not be posted is lost; delivery tolerates it.
    }
  };
  const config = async (): Promise<Config | null> => {
    const query = new URL(sw.location.href).searchParams;
    const key = query.get("k");
    if (key && KEY.test(key)) return { key, api: (query.get("api") ?? "https://api.messag.io").replace(/\/+$/, "") };
    const stored = await read<Config | null>("config", null);
    return stored && KEY.test(stored.key) ? stored : null;
  };

  // post sends receipts to PCL03 in bodies of 100 and returns those worth trying again.
  const post = async (target: Config, receipts: Receipt[]): Promise<Receipt[]> => {
    for (let start = 0; start < receipts.length; start += 100) {
      const chunk = receipts.slice(start, start + 100);
      let status = 0;
      try {
        const response = await sw.fetch(`${target.api}/v1/client/push/receipts?k=${target.key}`, {
          method: "POST", body: JSON.stringify({ receipts: chunk, sent_at: new Date().toISOString() }),
          headers: { "Content-Type": "text/plain;charset=UTF-8" }, credentials: "omit",
        });
        status = response.status;
        if (response.ok && !acknowledged(await response.json(), chunk.length)) return receipts.slice(start);
      } catch {
        status = 0;
      }
      if (status === 0 || status === 429 || status >= 500) return receipts.slice(start);
    }
    return [];
  };
  // Never associate a legacy, unscoped receipt with whichever page configured us last.
  const receipt = (owner: Config | null, rt: string | null, event: ReceiptEvent) => serial(async () => {
    if (!rt || !owner || !KEY.test(owner.key) || typeof owner.api !== "string") return;
    const name = pending(owner);
    const all = await read<Receipt[]>(name, []);
    all.push({ receipt_token: rt, event, timestamp: new Date().toISOString() });
    await write(name, await post(owner, all.slice(-PENDING_LIMIT)));
  });

  const windows = () => sw.clients.matchAll({ type: "window", includeUncontrolled: true });
  const open = async (target: Target) => {
    const pages = await windows();
    if (target.kind === "link" && target.target) {
      const same = pages.find((page) => page.url === target.target);
      if (same?.focus) return void (await same.focus());
      return void (await sw.clients.openWindow(target.target));
    }
    if (target.kind === "deep_link" && target.target) {
      if (pages[0]) {
        pages[0].postMessage({ msgmcp: "deep_link", url: target.target });
        return void (await pages[0].focus?.());
      }
      return void (await sw.clients.openWindow(sw.registration.scope + DEEP_LINK_HASH + encodeURIComponent(target.target)));
    }
    if (pages[0]?.focus) return void (await pages[0].focus());
    await sw.clients.openWindow(sw.registration.scope);
  };

  sw.addEventListener("push", (event) => {
    let payload: unknown = null;
    try {
      payload = event.data?.json();
    } catch {
      return;
    }
    const view = renderWeb(payload);
    if (!view) return;
    event.waitUntil(serial(config).then(async (owner) => {
      await show(sw, view, owner);
      await receipt(owner, view.receipt_token, "delivered");
    }));
  });

  sw.addEventListener("notificationclick", (event) => {
    const meta: Meta | undefined = event.notification?.data?.msgmcp;
    if (!meta) return;
    event.notification.close();
    const action = event.action ? meta.actions[event.action] : { opens: meta.tap.kind, target: meta.tap.target, receipt: "opened" };
    if (!action) return;
    event.waitUntil(Promise.all([
      open({ kind: action.opens, target: action.target }),
      action.receipt ? receipt(meta.owner, meta.rt, "opened") : Promise.resolve(),
    ]));
  });

  sw.addEventListener("notificationclose", (event) => {
    const meta: Meta | undefined = event.notification?.data?.msgmcp;
    if (meta) event.waitUntil(receipt(meta.owner, meta.rt, "dismissed"));
  });

  // The page SDK sends the key and API base (an importing worker has no query string) and
  // drains receipts left pending here into its own queue, which retries on the CRM batch timer.
  sw.addEventListener("message", (event) => {
    const data = event.data;
    if (data?.msgmcp === "config" && typeof data.key === "string" && KEY.test(data.key) && typeof data.api === "string") {
      event.waitUntil?.(serial(() => write("config", { key: data.key, api: data.api.replace(/\/+$/, "") })));
    }
    if (data?.msgmcp === "drain" && event.source) {
      event.waitUntil?.(serial(async () => {
        const owner = await config();
        if (!owner || owner.key !== data.key || owner.api !== data.api) return;
        const name = pending(owner);
        const receipts = await read<Receipt[]>(name, []);
        if (!receipts.length) return;
        event.source.postMessage({ msgmcp: "receipts", ...owner, receipts });
        await write(name, []);
      }));
    }
  });

  // Only the standalone msgmcp-sw.js takes control at once; an importing worker keeps its own lifecycle.
  if (/\/msgmcp-sw\.js$/.test(new URL(sw.location.href).pathname)) {
    sw.addEventListener("install", () => void sw.skipWaiting?.());
    sw.addEventListener("activate", (event) => event.waitUntil?.(sw.clients.claim?.()));
  }
}

function maxActions(): number {
  const limit = (globalThis as { Notification?: { maxActions?: number } }).Notification?.maxActions;
  return typeof limit === "number" ? limit : 3;
}

function show(sw: SwScope, view: Rendered, owner: Config | null) {
  const actions = fitActions(view.actions, maxActions());
  const meta: Meta = {
    owner,
    rt: view.receipt_token,
    tap: view.tap,
    actions: Object.fromEntries(view.actions.map(({ id, opens, target, receipt }) => [id, { opens, target, receipt }])),
  };
  return sw.registration.showNotification(view.title, {
    body: view.body,
    ...(view.icon ? { icon: view.icon } : {}),
    ...(view.image ? { image: view.image } : {}),
    ...(view.tag ? { tag: view.tag } : {}),
    requireInteraction: view.require_interaction,
    actions: actions.map(({ id, label }) => ({ action: id, title: label })),
    data: { msgmcp: meta, data: view.data },
  });
}
