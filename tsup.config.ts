import { defineConfig } from "tsup";
import { keepImportMarks } from "./scripts/import-marks.mjs";

// The base package (index) is exactly what it was: nothing of Openers or unread is in it.
// The optional features entry (`@busymate/ai-web/features`) is built on its own, so the base
// never imports a shared chunk from it.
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
  },
  {
    // Script-tag users: one self-contained file that defines `window.BusymateAIWeb`.
    entry: { "busymate-ai-web": "src/index.ts" },
    format: ["iife"],
    globalName: "BusymateAIWeb",
    platform: "browser",
    target: "es2020",
    minify: true,
    plugins: [keepImportMarks],
    outDir: "dist",
    outExtension: () => ({ js: ".iife.js" }),
  },
  {
    // Optional unread follow-ups and Openers. ESM splits the engine and the bubbles into lazy chunks.
    entry: { features: "src/features.ts" },
    format: ["esm", "cjs"],
    dts: true,
    platform: "browser",
    target: "es2020",
    outDir: "dist",
    treeshake: true,
    minify: true,
  },
  {
    // The same for script-tag users: `window.BusymateAIWebFeatures`, loaded by its own <script> tag.
    entry: { "busymate-ai-web.features": "src/features.ts" },
    format: ["iife"],
    globalName: "BusymateAIWebFeatures",
    platform: "browser",
    target: "es2020",
    minify: true,
    plugins: [keepImportMarks],
    outDir: "dist",
    outExtension: () => ({ js: ".iife.js" }),
  },
]);
