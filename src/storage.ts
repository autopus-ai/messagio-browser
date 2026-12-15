// localStorage can be absent, full, or throw on access (private windows, blocked site data,
// sandboxed iframes). Every read and write goes through this wrapper so a storage failure
// degrades to an in-memory session instead of breaking the host page.
export interface KeyValue {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export const KEYS = { anonymousId: "msgmcp:aid", queue: "msgmcp:q", consent: "msgmcp:consent", token: "msgmcp:tok" };

export function keyValue(storage: Storage | null | undefined): KeyValue {
  const memory = new Map<string, string>();
  const attempt = <T>(action: () => T, fallback: () => T): T => {
    try {
      return storage ? action() : fallback();
    } catch {
      return fallback();
    }
  };
  return {
    get: (key) => attempt(() => storage!.getItem(key), () => memory.get(key) ?? null),
    set: (key, value) => attempt(() => storage!.setItem(key, value), () => void memory.set(key, value)),
    remove: (key) => attempt(() => storage!.removeItem(key), () => void memory.delete(key)),
  };
}

export function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
