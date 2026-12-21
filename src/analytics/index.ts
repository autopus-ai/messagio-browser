import type { Msgmcp } from "../client";
import { onNavigation } from "../navigation";
import { check, type AnalyticsOptions } from "./options";
import { sessions } from "./session";

export type { AnalyticsOptions, AnalyticsEvent } from "./options";
export interface Analytics {
  destroy(): void;
}
const installed = new WeakMap<Msgmcp, Analytics>();
const depths = [25, 50, 75, 100];
const excluded = "input,textarea,select,option,[contenteditable],[data-messagio-ignore]";

function attribution(utm: Map<string, Set<string>>) {
  const props: Record<string, string> = {};
  if (utm.size) {
    const params = new URLSearchParams(location.search);
    for (const [key, values] of utm) {
      const list = params.getAll(key);
      if (list.length === 1 && values.has(list[0])) props[key] = list[0];
    }
  }
  return props;
}

// Configuration is copied at installation. Browser strings are used for
// exact matches only; page paths, text, URLs and form values are not sent.
export function installAnalytics(sdk: Msgmcp, options: AnalyticsOptions = {}): Analytics {
  const existing = installed.get(sdk);
  if (existing) return existing;
  const { routes, clicks, limit, utm } = check(options);
  const sessionsForTab = sessions(sdk, options);
  const { onEvent, debugOnly, scroll, engagement, heatmap } = options;
  let route: string | undefined;
  let pageEvent = "page.viewed";
  let depth = 0;
  let remaining = 0;
  let visibleSince: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let detach: (() => void) | undefined;

  const active = () => detach !== undefined && sdk.consent === "granted";
  function track(name: string, props: Record<string, string | number> = {}) {
    if (!active()) return;
    const session = sessionsForTab.touch(limit);
    const observe = (event: string, properties: Record<string, string | number>) => {
      if (!active()) return;
      if (!sdk.previewOnly && !debugOnly) sdk.track(event, properties);
      try {
        onEvent?.({ name: event, properties: { ...properties } });
      } catch {
        /* A diagnostic callback must not break tracking or the host page. */
      }
    };
    if (session.started) observe("session.started", { session_id: session.id, ...attribution(utm) });
    if (session.emit) observe(name, { session_id: session.id, ...props });
  }

  function pause() {
    clearTimeout(timer);
    if (visibleSince !== undefined) remaining -= Math.max(0, Date.now() - visibleSince);
    visibleSince = undefined;
  }

  function visibility() {
    if (document.visibilityState !== "visible") return pause();
    if (remaining <= 0 || visibleSince !== undefined || !active()) return;
    visibleSince = Date.now();
    timer = setTimeout(() => {
      visibleSince = undefined;
      remaining = 0;
      if (document.visibilityState === "visible") track("page.engaged", { seconds: 10 });
    }, remaining);
  }

  function page() {
    if (!active() || route === location.pathname) return;
    pause();
    route = location.pathname;
    depth = 0;
    let path = route;
    try {
      path = decodeURI(path);
    } catch {
      /* An invalid escape cannot match a rule. */
    }
    pageEvent = routes.get(path)?.name ?? "page.viewed";
    track(pageEvent);
    if (engagement) {
      remaining = 10000;
      visibility();
    }
  }

  function click(event: Event) {
    // The document target can be a web component hosting a password input.
    const path = event.composedPath().filter((node): node is Element => node instanceof Element);
    if (path.some((node) => node.matches(excluded))) return;
    // Ignore unrelated ids and never interpolate an identifier into a selector.
    // The closest matching ancestor wins, preferring its explicit data marker.
    for (const node of path) {
      const marker = clicks.get(node.getAttribute("data-messagio") ?? "");
      const id = clicks.get(node.id);
      const rule = marker && !marker.byId ? marker : id?.byId ? id : undefined;
      if (!rule) continue;
      if (
        heatmap &&
        event instanceof MouseEvent &&
        event.detail > 0 &&
        event.clientX >= 0 &&
        event.clientX < innerWidth &&
        event.clientY >= 0 &&
        event.clientY < innerHeight
      ) {
        const column = Math.floor((event.clientX / innerWidth) * 6);
        const row = Math.floor((event.clientY / innerHeight) * 4);
        return track(rule.name, { element_key: rule.key, click_cell: row * 6 + column, page_event: pageEvent });
      }
      return track(rule.name, { element_key: rule.key });
    }
  }

  function scrolled() {
    const height = document.documentElement.scrollHeight;
    if (height <= innerHeight || document.visibilityState !== "visible") return;
    const reached = ((scrollY + innerHeight) * 100) / height;
    while (depth < depths.length && reached >= depths[depth]) track("scroll.depth", { percent: depths[depth++] });
  }

  function start() {
    if (detach || sdk.consent !== "granted") return;
    detach = onNavigation(page);
    if (clicks.size) document.addEventListener("click", click, true);
    if (scroll) window.addEventListener("scroll", scrolled, { passive: true });
    if (engagement) document.addEventListener("visibilitychange", visibility);
    page();
  }
  function stop() {
    pause();
    detach?.();
    detach = undefined;
    route = undefined;
    document.removeEventListener("click", click, true);
    window.removeEventListener("scroll", scrolled);
    document.removeEventListener("visibilitychange", visibility);
  }

  const unlisten = sdk.listen((event) => {
    if (event === "destroy") analytics.destroy();
    if (event === "consent" && sdk.consent === "granted") start();
    if (event === "reset" || (event === "consent" && sdk.consent !== "granted")) {
      stop();
      sessionsForTab.clear();
    }
  });
  const analytics = {
    destroy() {
      stop();
      unlisten();
      if (installed.get(sdk) === analytics) installed.delete(sdk);
    },
  };
  installed.set(sdk, analytics);
  start();
  return analytics;
}
