import { initPush, MsgmcpPush } from "./index";

// The push script-tag build loads after msgmcp.js and adds initPush to window.msgmcp.
const scope = globalThis as unknown as { msgmcp?: Record<string, unknown> };
scope.msgmcp = Object.assign(scope.msgmcp ?? {}, { initPush, MsgmcpPush });
