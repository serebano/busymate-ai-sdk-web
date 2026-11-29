// Lazy chunk: follow-ups (unread, badge) and Openers (engine + UI). ESM/CJS builds import
// it from a sibling file on demand (bundlers split it). The script-tag build cannot, so it
// loads ONE extra file next to itself, `<name>.openers.iife.js`, resolved against its own
// script URL (so always the origin it came from), and only when a feature is on.
import { hasDom } from "./env.js";
import type { Emitter } from "./emitter.js";
import type { attach } from "./features.js";
import type { BusymateChat, BusymateChatEvents, BusymateChatOptions } from "./types.js";

declare const __IIFE__: boolean;

export interface LazyChunks {
  attach: typeof attach;
}

export interface OwnScript {
  src: string;
  nonce: string;
}

const EXT = /\.iife\.js/;
const GLOBAL = "BusymateAIWebLazy";

/** The base script's own URL and nonce, captured while it runs (the only moment `currentScript` is set). */
const own: OwnScript | null = __IIFE__ && typeof document !== "undefined" ? (document.currentScript as HTMLScriptElement | null) : null;

/** Exported for tests. */
export function loadScript(self: OwnScript | null = own): Promise<LazyChunks> {
  return new Promise<LazyChunks>((resolve, reject) => {
    const loaded = (): LazyChunks | undefined => (globalThis as Record<string, unknown>)[GLOBAL] as LazyChunks | undefined;
    const fail = (): void => reject(new Error("openers file"));
    if (loaded()) return resolve(loaded()!);
    if (!self || !EXT.test(self.src)) return fail();
    const script = document.createElement("script");
    script.src = self.src.replace(EXT, ".openers.iife.js");
    script.nonce = self.nonce;
    script.onload = () => (loaded() ? resolve(loaded()!) : fail());
    script.onerror = fail;
    document.head.appendChild(script);
  });
}

/** A literal `import()` so bundlers split it; the IIFE build folds the branch to the script loader. */
export const loadFeatures = (): Promise<LazyChunks> => (__IIFE__ ? loadScript() : import("./features.js"));

/**
 * The only hook-up chat.ts has. Until the lazy chunk (if any) arrives, the Openers and unread
 * members are inert defaults; with `openers` and `unread` off nothing is ever loaded.
 */
export function withFeatures(chat: BusymateChat, options: BusymateChatOptions, emitter: Emitter<BusymateChatEvents>): BusymateChat {
  const state = { screen: options.screen ?? "" };
  /** `on()` plus an immediate call with the current value (the `onLinkStatus` shape). */
  const subscribe = (name: "unread" | "opener") => (listener: never): (() => void) => {
    const off = emitter.on(name, listener);
    (listener as (value: unknown) => void)(chat[name]);
    return off;
  };
  Object.assign(chat, {
    unread: { count: 0, preview: "", at: null },
    opener: null,
    setScreen: (key: string | null) => void (state.screen = key ?? ""),
    refreshUnread: () => Promise.resolve(chat.unread),
    reportOpener: () => false,
    onUnread: subscribe("unread"),
    onOpener: subscribe("opener"),
  });
  if ((options.openers || options.unread) && hasDom()) {
    loadFeatures().then(
      (module) => module.attach(chat, options, (name, value) => emitter.emit(name, value as never), state),
      (error) => emitter.emit("error", { code: "lazy_unavailable", message: String(error) }),
    );
  }
  return chat;
}
