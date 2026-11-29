// Lazy chunk: follow-ups (unread, badge) and Openers (engine + UI). ESM/CJS builds import
// it from a sibling file on demand (bundlers split it). The script-tag build cannot, so it
// loads ONE extra file next to itself, `<name>.openers.iife.js`, resolved against its own
// script URL (so always the origin it came from), and only when a feature is on.
import type { Features, FeaturesHost } from "./features.js";

declare const __IIFE__: boolean;

export interface LazyChunks {
  createFeatures(host: FeaturesHost): Features;
}

export interface OwnScript {
  src: string;
  nonce: string;
}

const EXT = /\.iife\.js/;
const GLOBAL = "BusymateAIWebLazy";

/** The base script's own URL and nonce, captured while it runs (the only moment `currentScript` is set). */
const own: OwnScript | null = __IIFE__ && typeof document !== "undefined" ? (document.currentScript as HTMLScriptElement | null) : null;

let pending: Promise<LazyChunks> | null = null;

/** Exported for tests. */
export function resetScriptLoader(): void {
  pending = null;
}

/** Exported for tests. */
export function loadScript(self: OwnScript | null = own): Promise<LazyChunks> {
  return (pending ??= new Promise<LazyChunks>((resolve, reject) => {
    const fail = (why: string): void => {
      pending = null;
      reject(new Error(why));
    };
    if (!self || !EXT.test(self.src)) return fail("needs <script src>");
    const script = document.createElement("script");
    script.src = self.src.replace(EXT, ".openers.iife.js");
    script.async = true;
    if (self.nonce) script.nonce = self.nonce;
    script.onload = () => {
      script.remove();
      const chunks = (globalThis as Record<string, unknown>)[GLOBAL] as LazyChunks | undefined;
      if (chunks) resolve(chunks);
      else fail("no register");
    };
    script.onerror = () => {
      script.remove();
      fail("load failed");
    };
    document.head.appendChild(script);
  }));
}

/** A literal `import()` so bundlers split it; the IIFE build folds the branch to the script loader. */
export const loadFeatures = (): Promise<LazyChunks> => (__IIFE__ ? loadScript() : import("./features.js"));
