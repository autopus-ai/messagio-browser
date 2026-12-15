import { init, Msgmcp, VERSION } from "./index";

// The script-tag build exposes one global, window.msgmcp, and nothing else.
(globalThis as unknown as { msgmcp: unknown }).msgmcp = { init, Msgmcp, VERSION };
