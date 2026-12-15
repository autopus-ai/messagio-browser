// Service worker registration and the PushManager subscription, keyed by the push app's VAPID
// public key (design §2: we generate the key pair, the customer only pastes the public key).
export type ServiceWorkerSource = string | ServiceWorkerRegistration | (() => Promise<ServiceWorkerRegistration>);

export interface WebSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// vapidKey decodes the unpadded base64url public key into the 65-byte P-256 point.
export function vapidKey(base64url: string): Uint8Array {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error("msgmcp: vapidPublicKey must be the app's VAPID public key");
  return bytes;
}

function sameKey(current: ArrayBuffer | null | undefined, wanted: Uint8Array) {
  if (!current) return true;
  const bytes = new Uint8Array(current);
  return bytes.length === wanted.length && bytes.every((byte, index) => byte === wanted[index]);
}

const unpadded = (value: unknown) => (typeof value === "string" ? value.replace(/=+$/, "") : "");

export function subscriptionKeys(subscription: PushSubscription | null): WebSubscription | null {
  if (!subscription) return null;
  const json = subscription.toJSON();
  const keys = { p256dh: unpadded(json.keys?.p256dh), auth: unpadded(json.keys?.auth) };
  return json.endpoint && keys.p256dh && keys.auth ? { endpoint: json.endpoint, ...keys } : null;
}

// swUrl appends the publishable key and API base, which msgmcp-sw.js reads from its own URL
// to post receipts. A customer service worker that imports it receives them by message instead.
export function swUrl(path: string, key: string, endpoint: string) {
  const url = new URL(path, location.href);
  url.searchParams.set("k", key);
  url.searchParams.set("api", endpoint);
  return url.pathname + url.search;
}

// registration returns the service worker registration to subscribe on. register says whether
// it may install one; a page that has not subscribed yet only looks for an existing one.
export async function registration(source: ServiceWorkerSource, scope: string | undefined, key: string, endpoint: string,
  register: boolean): Promise<ServiceWorkerRegistration | null> {
  if (typeof source === "function") return register ? source() : (await navigator.serviceWorker.getRegistration(scope)) ?? null;
  if (typeof source !== "string") return source;
  if (!register) return (await navigator.serviceWorker.getRegistration(scope)) ?? null;
  await navigator.serviceWorker.register(swUrl(source, key, endpoint), scope ? { scope } : undefined);
  return navigator.serviceWorker.ready;
}

// subscription returns the current subscription, creating it when create is set. One made
// with another VAPID key is not ours: replace drops it (the app's key changed, or the person
// asked to subscribe), otherwise it is left alone and treated as absent.
export async function subscription(reg: ServiceWorkerRegistration, key: Uint8Array, create: boolean, replace: boolean) {
  let current = await reg.pushManager.getSubscription();
  if (current && !sameKey(current.options?.applicationServerKey, key)) {
    if (!replace) return null;
    await current.unsubscribe().catch(() => false);
    current = null;
  }
  if (current || !create) return current;
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
}
