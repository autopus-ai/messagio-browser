// Builds the ESM module and the IIFE snippet build with esbuild alone, the bundler the
// workspace already locks through Vite, so the SDK adds no new toolchain.
import { mkdir, writeFile } from "node:fs/promises";
import { build } from "esbuild";

export const shared = {
  bundle: true,
  minify: true,
  target: "es2020",
  legalComments: "none",
  absWorkingDir: new URL(".", import.meta.url).pathname,
};

export const targets = [
  { ...shared, entryPoints: ["src/index.ts"], format: "esm", outfile: "dist/index.js" },
  { ...shared, entryPoints: ["src/iife.ts"], format: "iife", outfile: "dist/msgmcp.js" },
];

// The shared contract rules, built separately so the snippet size budget above stays about
// what a page loads.
export const core = { ...shared, entryPoints: ["src/core.ts"], format: "esm", outfile: "dist/core.js" };

// Web push ships as its own entries so pages without push keep the snippet budget: the ESM
// module and script-tag add-on (test/push-size.test.ts has their budget) and the service worker.
export const pushTargets = [
  { ...shared, entryPoints: ["src/push/index.ts"], format: "esm", outfile: "dist/push.js" },
  { ...shared, entryPoints: ["src/push/iife.ts"], format: "iife", outfile: "dist/msgmcp-push.js" },
];
// On-site messages ship as their own entries too (test/onsite-size.test.ts has their budget).
export const onsiteTargets = [
  { ...shared, entryPoints: ["src/onsite/index.ts"], format: "esm", outfile: "dist/onsite.js" },
  { ...shared, entryPoints: ["src/onsite/iife.ts"], format: "iife", outfile: "dist/msgmcp-onsite.js" },
];
export const analyticsTargets = [
  { ...shared, entryPoints: ["src/analytics/index.ts"], format: "esm", outfile: "dist/analytics.js" },
  { ...shared, entryPoints: ["src/analytics/index.ts"], format: "iife", globalName: "msgmcpAnalytics", outfile: "dist/msgmcp-analytics.js" },
];
export const inbox = { ...shared, entryPoints: ["src/inbox.ts"], format: "esm", outfile: "dist/inbox.js" };
export const serviceWorker = { ...shared, entryPoints: ["src/sw/msgmcp-sw.ts"], format: "iife", outfile: "dist/msgmcp-sw.js" };

// The line a customer adds to a service worker it already has, instead of registering ours.
export const importSnippet = `// 메시지오 웹 푸시: 기존 서비스 워커 맨 위에 추가하세요. 경로는 msgmcp-sw.js를 올린 위치입니다.
// Messagio web push: add this line to the top of your existing service worker.
importScripts("/msgmcp-sw.js");
`;

if (import.meta.url === `file://${process.argv[1]}`) {
  await Promise.all([...targets, core, inbox, ...pushTargets, ...onsiteTargets, ...analyticsTargets, serviceWorker].map((options) => build(options)));
  await mkdir(new URL("dist/", import.meta.url), { recursive: true });
  await writeFile(new URL("dist/msgmcp-sw-import.js", import.meta.url), importSnippet);
}
