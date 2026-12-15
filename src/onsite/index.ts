import type { Msgmcp } from "../client";
import { MsgmcpOnsite, type OnsiteOptions } from "./client";

// @messagio/sdk-browser/onsite: on-site popups, bottom sheets and banners for a Msgmcp client. It
// is a separate entry (dist/onsite.js and the script-tag build dist/msgmcp-onsite.js) so pages
// that do not show on-site messages keep the 6 KB CRM snippet budget.
export { MsgmcpOnsite } from "./client";
export type { OnsiteOptions } from "./client";
export { matchesPage } from "./rules";
export type { Eligible, Frequency, OnsiteButton, OnsiteMessage, PageRule, Placement, Trigger } from "./types";

export function initOnsite(sdk: Msgmcp, options?: OnsiteOptions): MsgmcpOnsite {
  return new MsgmcpOnsite(sdk, options);
}
