// An `import()` of a runtime URL (the page-tools runtime) must tell bundlers to leave it to the
// browser, or a consumer's build fails (Turbopack) or the load fails at run time (webpack).
// Shared by tsup.config.ts (which restores the marks minification drops) and check-dist.mjs.
export const IMPORT_MARKS = ["/* webpackIgnore: true */", "/* turbopackIgnore: true */", "/* @vite-ignore */"];

// `import(` whose argument is not a string literal; group 1 holds the comments in front of it.
export const VARIABLE_IMPORT = /\bimport\(((?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/)*)(?=[^\s/'")])/g;

/** tsup plugin: esbuild's minifier removes the comments inside `import()`, so put the marks back. */
export const keepImportMarks = {
  name: "keep-import-marks",
  renderChunk(code) {
    return { code: code.replace(VARIABLE_IMPORT, () => `import(${IMPORT_MARKS.join(" ")} `) };
  },
};
