import { VERSION } from "../client";

// Consent wording, its proof hash and the processing-result notice (push-client.schema.json
// x-semantics.wording and result_notice; crm-vectors/push/consent-wording.json).
export type ConsentKind = "push_ad" | "push_night";
export type ConsentValue = "GRANTED" | "DENIED";

export const DEFAULT_WORDING = "광고성 정보 수신 동의 (앱 푸시)";
export const DEFAULT_NIGHT_WORDING = "야간 광고성 정보 수신 동의 (앱 푸시, 21시~08시)";

export interface Wording {
  effective: string;
  warning: boolean;
}

// effectiveWording keeps a customised wording only when it says 광고 (KISA: "혜택 알림 동의" is
// not advertising consent). Otherwise the default is shown and hashed, so such a wording is
// never recorded as consent.
export function effectiveWording(configured: string | null | undefined, fallback = DEFAULT_WORDING): Wording {
  if (configured === null || configured === undefined) return { effective: fallback, warning: false };
  return configured.includes("광고") ? { effective: configured, warning: false } : { effective: fallback, warning: true };
}

// wordingHash is the lowercase hex SHA-256 of the UTF-8 bytes of the wording shown.
export async function wordingHash(wording: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(wording));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// kstDate is the YYYY-MM-DD calendar day in Korea (fixed +09:00, no daylight saving).
export function kstDate(ms: number): string {
  return new Date(ms + 9 * 3600000).toISOString().slice(0, 10);
}

// noticeText is the processing-result notice of 시행령 제62조의2 for in-app changes.
export function noticeText(sender: string, date: string, kind: ConsentKind, value: ConsentValue): string {
  const subject = kind === "push_night" ? "앱 푸시 야간 광고 수신" : "앱 푸시 광고 수신";
  return `${sender} / ${date} / ${subject} ${value === "GRANTED" ? "동의" : "거부"} / 처리 완료`;
}

export interface ConsentItemInput {
  kind: ConsentKind;
  value: ConsentValue;
  deviceId: string;
  wordingHash: string;
  screenId: string;
  actionId?: "msgmcp_unsubscribe";
  eventId: string;
  anonymousId: string;
  userId?: string;
  nowMs: number;
}

// consentItem is the CIG04 identify item that carries one push consent change with its proof
// (context.push). With userId (under the batch's identity token) it also writes the profile.
export function consentItem(input: ConsentItemInput) {
  return {
    type: "identify",
    event_id: input.eventId,
    anonymous_id: input.anonymousId,
    ...(input.userId ? { user_id: input.userId } : {}),
    timestamp: new Date(input.nowMs).toISOString(),
    consent: { [input.kind]: input.value },
    context: {
      library: { name: "msgmcp-browser", version: VERSION },
      push: {
        device_id: input.deviceId,
        wording_hash: input.wordingHash,
        screen_id: input.screenId,
        ...(input.actionId ? { action_id: input.actionId } : {}),
      },
    },
  };
}
