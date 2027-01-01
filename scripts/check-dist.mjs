// Checks the built package the way an integrator consumes it:
//  - zero runtime dependencies;
//  - the ESM and CommonJS builds import under plain Node (no DOM: the SSR case)
//    and expose the same API;
//  - the script-tag build defines `window.BusymateAIWeb` and nothing else global;
//  - every build reports the package version;
//  - every `import()` of a runtime URL carries the webpack, Turbopack and Vite marks.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { IMPORT_MARKS, VARIABLE_IMPORT } from "./import-marks.mjs";

const root = new URL("../", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const fail = (message) => {
  console.error("check-dist:", message);
  process.exit(1);
};

if (Object.keys(pkg.dependencies ?? {}).length) fail("runtime dependencies are not allowed");

// A lost mark breaks a consumer's Next.js build. The page-tools builds must hold a marked import.
const marked = [];
for (const file of readdirSync(new URL("dist/", root)).filter((f) => /\.c?js$/.test(f))) {
  for (const [, comments] of readFileSync(new URL(`dist/${file}`, root), "utf8").matchAll(VARIABLE_IMPORT)) {
    const lost = IMPORT_MARKS.filter((mark) => !comments.includes(mark));
    if (lost.length) fail(`dist/${file} has an import() of a runtime URL without ${lost.join(" ")}`);
    marked.push(file);
  }
}
for (const file of ["index.js", "index.cjs", "busymate-ai-web.iife.js"]) {
  if (!marked.includes(file)) fail(`dist/${file} has no marked import() of the page-tools runtime`);
}

const esm = await import(new URL("dist/index.js", root).href);
const cjs = createRequire(import.meta.url)("../dist/index.cjs");
for (const [name, mod] of [["esm", esm], ["cjs", cjs]]) {
  if (mod.SDK_VERSION !== pkg.version) fail(`${name} SDK_VERSION ${mod.SDK_VERSION} != ${pkg.version}`);
  if (typeof mod.createBusymateChat !== "function") fail(`${name} has no createBusymateChat`);
  const chat = mod.createBusymateChat({ assistant: "acme" });
  if (chat.mount() !== false) fail(`${name} mount() must be a no-op without a DOM`);
}
// The base package contains nothing of unread or Openers (they are the optional features entry).
for (const file of ["dist/index.js", "dist/index.cjs", "dist/busymate-ai-web.iife.js"]) {
  if (/api\/openers|createOpenersEngine|support\.chat\.v1\.unread/.test(readFileSync(new URL(file, root), "utf8"))) fail(`${file} must not contain Openers or unread`);
}
const esmKeys = Object.keys(esm).sort().join(",");
const cjsKeys = Object.keys(cjs).sort().join(",");
if (esmKeys !== cjsKeys) fail(`esm and cjs exports differ:\n${esmKeys}\n${cjsKeys}`);

const iife = readFileSync(new URL("dist/busymate-ai-web.iife.js", root), "utf8");
const sandbox = { console };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(iife, sandbox);
const globals = Object.keys(sandbox).filter((k) => !["console", "window"].includes(k));
if (globals.join(",") !== "BusymateAIWeb") fail(`the script-tag build defines unexpected globals: ${globals.join(",")}`);
if (sandbox.BusymateAIWeb.SDK_VERSION !== pkg.version) fail("iife version mismatch");
if (Object.keys(sandbox.BusymateAIWeb).sort().join(",") !== esmKeys) fail("iife exports differ from esm");
// The features entry imports under plain Node (SSR) in both module systems and in the script-tag build.
const featuresEsm = await import(new URL("dist/features.js", root).href);
const featuresCjs = createRequire(import.meta.url)("../dist/features.cjs");
for (const [name, mod] of [["esm", featuresEsm], ["cjs", featuresCjs]]) {
  if (typeof mod.attach !== "function") fail(`features ${name} has no attach`);
}
const featuresBox = { console };
featuresBox.window = featuresBox;
vm.createContext(featuresBox);
vm.runInContext(readFileSync(new URL("dist/busymate-ai-web.features.iife.js", root), "utf8"), featuresBox);
const featureGlobals = Object.keys(featuresBox).filter((k) => !["console", "window"].includes(k));
if (featureGlobals.join(",") !== "BusymateAIWebFeatures" || typeof featuresBox.BusymateAIWebFeatures.attach !== "function") fail(`the features script-tag build defines unexpected globals: ${featureGlobals.join(",")}`);
console.log(`check-dist: ${pkg.name} ${pkg.version} ok (esm, cjs, iife; ${Object.keys(esm).length} exports, 0 runtime deps)`);
