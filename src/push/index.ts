import type { Msgmcp } from "../client";
import { MsgmcpPush, type PushOptions } from "./client";

// @messagio/sdk-browser/push: web push for a Msgmcp client. It is a separate entry (dist/push.js
// and the script-tag build dist/msgmcp-push.js) so pages that do not use push keep the 6 KB
// CRM snippet budget.
export { MsgmcpPush } from "./client";
export type { PushOptions, SubscribeResult, SubscribeStatus } from "./client";
export type { ConsentChange, ConsentResult } from "./consent-ui";
export { DEFAULT_NIGHT_WORDING, DEFAULT_WORDING, effectiveWording, kstDate, noticeText, wordingHash } from "./consent";
export type { ConsentKind, ConsentValue } from "./consent";
export type { SoftPromptCopy } from "./permission";
export { receiptBatchCode, registrationCode, shouldRegister, webPermission } from "./wire";
export type { Permission, Receipt, ReceiptEvent, Registration } from "./wire";

export function initPush(sdk: Msgmcp, options: PushOptions): MsgmcpPush {
  return new MsgmcpPush(sdk, options);
}
