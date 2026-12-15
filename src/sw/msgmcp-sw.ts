import { installMsgmcpSw, type SwScope } from "./handlers";

// msgmcp-sw.js: the 메시지오 web push service worker. Host it at the site root
// (register("/msgmcp-sw.js")), or add `importScripts("/msgmcp-sw.js");` to an existing worker.
installMsgmcpSw(self as unknown as SwScope);
