// The browser never holds the identity secret. It only decodes the token its backend issued
// so that user_id rides along while the server would still accept the token, and every
// event carries anonymous_id so nothing is lost after expiry.
export interface TokenInfo {
  sendable: boolean;
  sub: string | null;
  exp: number | null;
}

// Hermes (React Native) has no TextDecoder; percent-decoding the bytes is the portable
// fallback, and it throws on invalid UTF-8, which decode treats as an unreadable segment.
function utf8(bytes: Uint8Array): string {
  if (typeof TextDecoder === "function") return new TextDecoder().decode(bytes);
  return decodeURIComponent(Array.from(bytes, (byte) => `%${byte.toString(16).padStart(2, "0")}`).join(""));
}

function decode(part: string): Record<string, any> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) return null;
  try {
    const binary = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const value = JSON.parse(utf8(Uint8Array.from(binary, (char) => char.charCodeAt(0))));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export function inspectIdentityToken(token: unknown, nowSeconds: number): TokenInfo {
  const parts = typeof token === "string" ? token.split(".") : [];
  const header = parts.length === 3 ? decode(parts[0]) : null;
  const claims = parts.length === 3 ? decode(parts[1]) : null;
  if (!header || !claims || header.alg !== "HS256" || !/^[A-Za-z0-9_-]{43}$/.test(parts[2]) ||
      typeof claims.sub !== "string" || !Number.isInteger(claims.exp)) {
    return { sendable: false, sub: null, exp: null };
  }
  return { sendable: claims.exp > nowSeconds + 30, sub: claims.sub, exp: claims.exp };
}
