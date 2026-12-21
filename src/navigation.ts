// Add-ons can be bundled separately and removed in any order. Share a hook
// on the wrapped function and never restore over a host application's router.
const navigation = Symbol.for("messagio.navigation");
type Method = History["pushState"];
type Hook = Method & { [navigation]?: { original: Method; callbacks: Set<() => void> } };

function observe(method: "pushState" | "replaceState", listener: () => void) {
  const prior: Hook = history[method];
  const entry = prior[navigation] ?? { original: prior, callbacks: new Set<() => void>() };
  if (!prior[navigation]) {
    const wrapped: Hook = function (this: History, ...args: Parameters<Method>) {
      prior.apply(this, args);
      for (const callback of entry.callbacks) callback();
    };
    wrapped[navigation] = entry;
    history[method] = wrapped;
  }
  entry.callbacks.add(listener);
  return () => {
    entry.callbacks.delete(listener);
    if (!entry.callbacks.size && (history[method] as Hook)[navigation] === entry) history[method] = entry.original;
  };
}

export function onNavigation(listener: () => void) {
  const push = observe("pushState", listener);
  const replace = observe("replaceState", listener);
  addEventListener("popstate", listener);
  return () => {
    push();
    replace();
    removeEventListener("popstate", listener);
  };
}
