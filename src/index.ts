import { Msgmcp, type MsgmcpOptions } from "./client";

export { Msgmcp, VERSION } from "./client";
export type { Consent, ErrorHandler, MsgmcpOptions, SdkEvent } from "./client";
export type { Json } from "./validate";

// init is the one-line entry point used by the snippet build and most pages.
export function init(options: MsgmcpOptions): Msgmcp {
  return new Msgmcp(options);
}

// Web push is the separate entry "@messagio/sdk-browser/push" (script tag: msgmcp-push.js); only
// its types are re-exported here so the CRM bundle stays within its size budget.
export type { ConsentChange, ConsentResult, PushOptions, SubscribeResult, SubscribeStatus } from "./push/index";
