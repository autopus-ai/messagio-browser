// localStorage can be absent, full, or throw on access (private windows, blocked site data,
// sandboxed iframes). Every read and write goes through this wrapper so a storage failure
// degrades to an in-memory session instead of breaking the host page.
export interface KeyValue {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(prefix: string, threshold?: number): string[];
}

export const KEYS = { anonymousId: "aid", queue: "q:", consent: "consent", token: "tok" };

export const storageScope = (sdk: { key: string; endpoint: string }) =>
  `msgmcp:${sdk.key}:${encodeURIComponent(sdk.endpoint)}:`;

// Non-enumerable adapters (only getItem/setItem/removeItem) can still share a
// queue in the same realm. Real Web Storage persists its own index across loads.
const adapters = new WeakMap<Storage, Set<string>>();

export function keyValue(storage: Storage | null | undefined, scope = ""): KeyValue {
  const memory = new Map<string, string | null>();
  let index: Set<string> | undefined;
  if (storage && !storage.key) {
    index = adapters.get(storage) ?? new Set();
    adapters.set(storage, index);
  }
  const attempt = <T>(action: () => T, fallback: () => T): T => {
    try {
      return storage ? action() : fallback();
    } catch {
      return fallback();
    }
  };
  return {
    get: (key) => memory.has(key) ? memory.get(key)! : attempt(() => storage!.getItem(scope + key), () => null),
    set: (key, value) => attempt(() => {
      storage!.setItem(scope + key, value);
      index?.add(scope + key);
      memory.delete(key);
    }, () => void memory.set(key, value)),
    remove: (key) => attempt(() => {
      storage!.removeItem(scope + key);
      index?.delete(scope + key);
      memory.delete(key);
    }, () => {
      if (!storage || key.startsWith(KEYS.queue)) memory.delete(key);
      else memory.set(key, null);
    }),
    keys: (prefix, threshold = 0) => attempt(() => (index?.size ?? storage!.length) <= threshold ? [] : [...(index ?? Object.keys(storage!))]
      .filter((key) => key.startsWith(scope + prefix)).map((key) => key.slice(scope.length)), () => []),
  };
}

export function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
