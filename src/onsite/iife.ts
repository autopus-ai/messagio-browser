import { initOnsite, MsgmcpOnsite } from "./index";

// The on-site script-tag build loads after msgmcp.js and adds initOnsite to window.msgmcp.
const scope = globalThis as unknown as { msgmcp?: Record<string, unknown> };
scope.msgmcp = Object.assign(scope.msgmcp ?? {}, { initOnsite, MsgmcpOnsite });
