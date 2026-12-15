import type { Frequency, PageRule } from "./types";

// matchesPage reports whether a path (pathname + search) satisfies the rules; no rule matches
// every page, otherwise any one rule is enough.
export function matchesPage(rules: PageRule[], path: string): boolean {
  if (rules.length === 0) return true;
  return rules.some((rule) =>
    rule.match === "EQUALS" ? path === rule.value : rule.match === "STARTS_WITH" ? path.startsWith(rule.value) : path.includes(rule.value),
  );
}

interface Store {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

// safeStore wraps a Web Storage that may be missing or throw (private mode, blocked cookies)
// and falls back to memory, so frequency still holds for the page's lifetime.
export function safeStore(pick: () => Storage | null | undefined): Store {
  const memory = new Map<string, string>();
  let storage: Storage | null | undefined;
  try {
    storage = pick();
  } catch {
    storage = null;
  }
  return {
    get(key) {
      try {
        if (storage) return storage.getItem(key);
      } catch {
        /* fall through to memory */
      }
      return memory.get(key) ?? null;
    },
    set(key, value) {
      memory.set(key, value);
      try {
        storage?.setItem(key, value);
      } catch {
        /* memory keeps it */
      }
    },
  };
}

const DAY = 86_400_000;
const shownKey = (id: string) => `msgmcp:os:${id}`;
const hiddenKey = (id: string) => `msgmcp:os:x:${id}`;

// Frequencies remembers when each message was last shown (visitor and day counts in local
// storage, sessions in session storage) and the 다시 보지 않기 choice.
export class Frequencies {
  constructor(
    private readonly local: Store,
    private readonly session: Store,
    private readonly now: () => number,
  ) {}

  allowed(id: string, frequency: Frequency): boolean {
    if (this.local.get(hiddenKey(id))) return false;
    if (frequency.kind === "ONCE_PER_SESSION") return !this.session.get(shownKey(id));
    const stored = this.local.get(shownKey(id));
    if (stored === null) return true;
    if (frequency.kind === "ONCE_PER_VISITOR") return false;
    return this.now() - Number(stored) >= (frequency.days ?? 1) * DAY;
  }

  shown(id: string) {
    const at = String(this.now());
    this.local.set(shownKey(id), at);
    this.session.set(shownKey(id), at);
  }

  hideForever(id: string) {
    this.local.set(hiddenKey(id), "1");
  }
}
