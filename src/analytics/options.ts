import { isValidEventName, piiHint } from "../validate";

const fields = ["source", "medium", "campaign", "term", "content"] as const;
type UTM = (typeof fields)[number];
export type AnalyticsEvent = {
  name: string;
  properties: Readonly<Record<string, string | number>>;
};
export interface AnalyticsOptions {
  routes?: readonly { path: string; name: string }[];
  clicks?: readonly { key: string; name: string; byId?: boolean }[];
  maxEventsPerSession?: number;
  scroll?: boolean;
  engagement?: boolean;
  heatmap?: boolean;
  utm?: Partial<Record<UTM, readonly string[]>>;
  sessionStorage?: Storage | null;
  onEvent?: (event: AnalyticsEvent) => void;
  debugOnly?: boolean;
}

function requireRule(ok: boolean): asserts ok {
  if (!ok) throw new Error("msgmcp: invalid analytics configuration");
}
const safe = (key: unknown): key is string =>
  typeof key === "string" && /^[a-z][a-z0-9_.:-]{0,63}$/.test(key) && !/\d{6}/.test(key) && !piiHint(key);
// Keep click and route rules aligned with the public ingest boundary.
const serverOnly = /^(?:order\.(paid|shipped|delivered|cancelled|refunded|completed|accepted)|payment\.(succeeded|refunded|failed)|(?:purchase|refund)\.completed)$/;

function rules(list: AnalyticsOptions["routes"] | AnalyticsOptions["clicks"], path: boolean) {
  const result = new Map<string, { key: string; name: string; byId: boolean }>();
  if (list === undefined) return result;
  requireRule(Array.isArray(list) && list.length <= 50);
  for (const item of list) {
    const key = path ? item?.path : item?.key;
    const name = item?.name;
    requireRule(typeof key === "string" && !result.has(key));
    requireRule(
      isValidEventName(name) && !piiHint(name) && !serverOnly.test(name),
    );
    requireRule(
      path
        ? /^\/[a-zA-Z\uac00-\ud7a30-9_.~\/-]{0,199}$/.test(key) && !key.includes("//") && !/\/\.{1,2}(?:\/|$)/.test(key)
        : safe(key),
    );
    requireRule(item.byId === undefined || (!path && typeof item.byId === "boolean"));
    result.set(key, { key, name, byId: item.byId === true });
  }
  return result;
}

export function check(options: AnalyticsOptions) {
  for (const flag of [options.scroll, options.engagement, options.heatmap, options.debugOnly]) {
    requireRule(flag === undefined || typeof flag === "boolean");
  }
  const limit = options.maxEventsPerSession === undefined ? 100 : options.maxEventsPerSession;
  requireRule(Number.isInteger(limit) && limit >= 1 && limit <= 1000);
  const routes = rules(options.routes, true);
  const clicks = rules(options.clicks, false);
  const utm = new Map<string, Set<string>>();
  for (const field of fields) {
    const values = options.utm?.[field];
    if (values === undefined) continue;
    requireRule(Array.isArray(values) && values.length <= 50 && values.every(safe));
    utm.set("utm_" + field, new Set(values));
  }
  return { limit, routes, clicks, utm };
}
