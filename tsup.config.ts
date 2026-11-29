import { defineConfig } from "tsup";

// The Openers engine and its ready-made UI are lazy chunks: the package entry
// imports them with `import("./openers.js")` / `import("./openers-ui.js")`, so
// pages that never turn Openers on never download them.
const LAZY = ["./openers.js", "./openers-ui.js"];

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
    esbuildOptions(options) {
      options.external = [...(options.external ?? []), ...LAZY];
    },
  },
  {
    // The lazy chunks, loaded on demand next to the entry.
    entry: { openers: "src/openers.ts", "openers-ui": "src/openers-ui.ts" },
    format: ["esm"],
    platform: "browser",
    target: "es2020",
    outDir: "dist",
    minify: true,
    treeshake: true,
  },
  {
    // Script-tag users: one self-contained file that defines `window.BusymateAIWeb`.
    // A single file cannot lazy-load a sibling, so it carries the Openers chunks inline.
    entry: { "busymate-ai-web": "src/index.ts" },
    format: ["iife"],
    globalName: "BusymateAIWeb",
    platform: "browser",
    target: "es2020",
    minify: true,
    outDir: "dist",
    outExtension: () => ({ js: ".iife.js" }),
  },
]);
