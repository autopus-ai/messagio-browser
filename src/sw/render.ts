// Rendering the decrypted web push JSON (push-client.schema.json $defs.payload_web, built by
// apps/api/internal/pushpayload web.go). The server already inserted (광고), the sender name
// and the unsubscribe footer, so title and body are drawn verbatim.
export type Opens = "link" | "deep_link" | "app";

export interface Target {
  kind: Opens;
  target: string | null;
}

export interface RenderedAction {
  id: string;
  label: string;
  opens: Opens;
  target: string | null;
  receipt: "opened" | null;
}

export interface Rendered {
  receipt_token: string | null;
  title: string;
  body: string;
  image: string | null;
  ad: boolean;
  tap: Target;
  actions: RenderedAction[];
  data: Record<string, string>;
  icon: string | null;
  tag: string | null;
  require_interaction: boolean;
}

export const UNSUBSCRIBE = "msgmcp_unsubscribe";
const BUTTON = /^msgmcp_btn_[12]$/;
const RECEIPT_TOKEN = /^[A-Za-z0-9._~-]{1,512}$/;
const HTTP = /^https?:\/\//i;
const HTTPS = /^https:\/\//;

const isObject = (value: unknown): value is Record<string, any> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" && value ? value : null);

// opens classifies a URL: http(s) opens as a page, anything else is a deep link handed to the
// app's callback, and nothing at all opens the site.
export function opens(url: unknown): Target {
  const value = text(url);
  if (!value) return { kind: "app", target: null };
  return { kind: HTTP.test(value) ? "link" : "deep_link", target: value };
}

// renderWeb returns null for a payload that is not a 메시지오 push, which is left to any other
// push handler of the same service worker.
export function renderWeb(payload: unknown): Rendered | null {
  if (!isObject(payload) || payload.v !== 1 || typeof payload.title !== "string" || typeof payload.body !== "string") return null;
  const ad = payload.ad === true;
  const listed = Array.isArray(payload.actions) ? payload.actions.filter(isObject) : [];
  const actions: RenderedAction[] = listed
    .filter((entry) => typeof entry.action === "string" && BUTTON.test(entry.action) && text(entry.title))
    .slice(0, 2)
    .map((entry) => ({ id: entry.action, label: entry.title, ...opensAction(entry.url), receipt: "opened" }));
  if (ad) {
    // The 수신거부 action always closes the list and opens the hosted page with no receipt.
    const listedUrl = listed.find((entry) => entry.action === UNSUBSCRIBE)?.url;
    const target = text(payload.unsubscribe_url) ?? text(listedUrl);
    actions.push({ id: UNSUBSCRIBE, label: "수신거부", opens: target ? "link" : "app", target, receipt: null });
  }
  const data = isObject(payload.data)
    ? Object.fromEntries(Object.entries(payload.data).filter(([, value]) => typeof value === "string"))
    : {};
  const https = (value: unknown) => (typeof value === "string" && HTTPS.test(value) ? value : null);
  return {
    receipt_token: typeof payload.msgmcp_rt === "string" && RECEIPT_TOKEN.test(payload.msgmcp_rt) ? payload.msgmcp_rt : null,
    title: payload.title,
    body: payload.body,
    image: https(payload.image),
    ad,
    tap: opens(payload.url),
    actions,
    data,
    icon: https(payload.icon),
    tag: text(payload.tag),
    require_interaction: payload.require_interaction === true,
  };
}

function opensAction(url: unknown) {
  const { kind, target } = opens(url);
  return { opens: kind, target };
}

// fitActions trims customer buttons from the end when the browser shows fewer actions than the
// push carries (Notification.maxActions is 2 on many desktops), so 수신거부 always stays visible.
export function fitActions(actions: RenderedAction[], max: number): RenderedAction[] {
  if (actions.length <= max) return actions;
  const unsubscribe = actions.filter((action) => action.id === UNSUBSCRIBE);
  const buttons = actions.filter((action) => action.id !== UNSUBSCRIBE);
  return [...buttons.slice(0, Math.max(0, max - unsubscribe.length)), ...unsubscribe].slice(0, Math.max(max, unsubscribe.length));
}
