// takeFragment reads a #<prefix><value> URL fragment once: it answers the decoded value and
// strips the fragment from the address bar (and history), or answers null when the page was not
// opened with one. Fragments never reach a server, so tokens travel in them.
export function takeFragment(prefix: string): string | null {
  if (typeof location === "undefined" || !location.hash.startsWith(prefix)) return null;
  const raw = location.hash.slice(prefix.length);
  history.replaceState(null, "", location.pathname + location.search);
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}
