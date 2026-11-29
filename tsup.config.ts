import { defineConfig } from "tsup";

// Openers (engine + UI) and follow-ups (unread) are lazy chunks. The ESM/CJS entry imports them
// from sibling files on demand; the script-tag build loads one extra file instead (src/lazy.ts).
const LAZY = ["./features.js"];

export default defineConfig([
  {
    // Bundlers and Node (SSR imports): ESM + CommonJS with types.
    entry: { index: "src/index.ts" },
    format: ["esm", "cjs"],
    dts: true,
    platform: "browser",
    target: "es2020",
    outDir: "dist",
    treeshake: true,
    define: { __IIFE__: "false" },
    esbuildOptions(options) {
      options.external = [...(options.external ?? []), ...LAZY];
    },
  },
  {
    // The lazy chunks, loaded on demand next to the entry.
    entry: { features: "src/features.ts" },
    // openers.js and openers-ui.js are imported by features.js and split into their own files
    splitting: true,
    format: ["esm"],
    platform: "browser",
    target: "es2020",
    outDir: "dist",
    minify: true,
    treeshake: true,
  },
  {
    // Script-tag users: one file that defines `window.BusymateAIWeb`. Openers and unread live in a
    // second file (below) that it loads next to itself, from the same origin, only when a feature is on.
    entry: { "busymate-ai-web": "src/index.ts" },
    format: ["iife"],
    globalName: "BusymateAIWeb",
    platform: "browser",
    target: "es2020",
    minify: true,
    outDir: "dist",
    outExtension: () => ({ js: ".iife.js" }),
    define: { __IIFE__: "true" },
  },
  {
    // The lazy chunks for the script-tag build: defines `window.BusymateAIWebLazy` only when loaded.
    entry: { "busymate-ai-web.openers": "src/lazy-entry.ts" },
    format: ["iife"],
    platform: "browser",
    target: "es2020",
    minify: true,
    outDir: "dist",
    outExtension: () => ({ js: ".iife.js" }),
  },
]);
