// Both paths send text/plain JSON: it is a CORS simple request, so neither fetch nor
// sendBeacon needs a preflight, and the server accepts it on the client route only.
export interface SendResult {
  status: number;
  retryAfterMs: number;
  code: string | null;
  // Per-item rejection codes of a 2xx answer; those items are gone either way.
  rejected: string[];
  // The parsed JSON answer, or null.
  answer: any;
}

const TYPE = "text/plain;charset=UTF-8";

// CIG04 and PCL03 share the receipt contract. A 2xx alone could be an HTML fallback.
export function acknowledged(answer: any, count: number) {
  const { accepted, duplicate, rejected } = answer ?? {};
  const indexes = new Set();
  return Number.isInteger(accepted) && accepted >= 0 && Number.isInteger(duplicate) && duplicate >= 0 &&
    Array.isArray(rejected) && accepted + duplicate + rejected.length === count &&
    rejected.every((item) => Number.isInteger(item?.index) && item.index >= 0 && item.index < count &&
      typeof item.code === "string" && item.code.trim() && !indexes.has(item.index) && indexes.add(item.index));
}

export async function post(fetcher: typeof fetch, url: string, body: string, count?: number): Promise<SendResult> {
  let response: Response;
  try {
    response = await fetcher(url, { method: "POST", body, headers: { "Content-Type": TYPE }, credentials: "omit", keepalive: false });
  } catch {
    return { status: 0, retryAfterMs: 0, code: null, rejected: [], answer: null };
  }
  const retryAfter = Number(response.headers.get("Retry-After"));
  const retryAfterMs = Number.isSafeInteger(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0;
  // Error answers are read too: a 429's code decides whether waiting can ever help.
  let answer: any = null;
  try {
    answer = await response.json();
  } catch {
    answer = null;
  }
  if (count !== undefined && response.ok && !acknowledged(answer, count)) {
    return { status: 0, retryAfterMs, code: "invalid_receipt", rejected: [], answer: null };
  }
  const rejected = Array.isArray(answer?.rejected) ? answer.rejected.map((entry: any) => String(entry?.code)) : [];
  return { status: response.status, retryAfterMs, code: answer?.error?.code ?? null, rejected, answer };
}

export function beacon(url: string, body: string): boolean {
  try {
    return typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function" &&
      navigator.sendBeacon(url, new Blob([body], { type: TYPE }));
  } catch {
    return false;
  }
}
