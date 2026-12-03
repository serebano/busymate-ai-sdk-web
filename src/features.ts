// Everything optional that the hosted chat's follow-ups and Openers need, in one lazy
// chunk: the unread count and launcher badge, the Openers engine and its ready-made UI.
// chat.ts loads it only when `unread: true` or `openers` is on; it never loads otherwise.
import { createFollowups, type Followups } from "./followups.js";
import { LOCALE_TAG, VISITOR_TOKEN, visitorKey } from "./wire.js";
import { safeGet } from "./env.js";
import { SDK_VERSION } from "./version.js";
import type { OpenersEngine } from "./openers.js";
import type { OpenerUi } from "./openers-ui.js";
import { Emitter } from "./emitter.js";
import type { BusymateChat, BusymateChatOptions, ChatMode } from "./types.js";
import type { BusymateChatWithFeatures, BusymateOpener, BusymateUnread, FeaturesOptions, OpenerEventName, OpenersOptions } from "./features-types.js";

export interface FeaturesHost {
  readonly assistant: string;
  readonly origin: string;
  readonly scope: string;
  readonly nonce: string | undefined;
  readonly ariaLabel: string;
  readonly mode: ChatMode;
  /** The `openers` option when Openers is on; undefined = off (the engine is never loaded). */
  readonly openers: boolean | OpenersOptions | undefined;
  button(): HTMLButtonElement | null;
  layer(): HTMLElement | null;
  consentPending(): boolean;
  panelOpen(): boolean;
  /** A page-level pinned or configured locale, if any. */
  locale(): string | undefined;
  returning(): boolean;
  /** Ask `/api/chat/unread` at start and whenever the tab becomes visible (the `unread: false` opt-out). */
  readonly autoRefresh: boolean;
  /** Host → frame command (queued until the frame listens). */
  post(message: { type: string }): void;
  /** `unread`, `opener` and `error` events. */
  emit(name: "unread" | "opener" | "error", value: unknown): void;
  /** Open the chat, adding these launch parameters to a frame URL that has not loaded yet. */
  openWith(opener: BusymateOpener, reply?: number): void;
  holdout?(opener: BusymateOpener): void;
}

export interface Features extends Pick<Followups, "frame" | "refresh" | "attach" | "persistToken" | "dispose"> {
  readonly unread: BusymateUnread;
  readonly opener: BusymateOpener | null;
  setScreen(raw: unknown): void;
  report(event: OpenerEventName, replyIndex?: number): boolean;
  /** The chat closed: ask again, and let a held opener show. */
  closed(): void;
  /** The visitor signed out or switched: forget the token, the count and any opener. */
  signedOut(): void;
  /** The panel opened: drop the opener (it is consumed) and clear the badge. */
  opened(): void;
  /** The embed widget arrived on the page: an opener that is showing steps aside, without an event. */
  yielded(): void;
}

/**
 * The hosted embed widget's launcher layer (`/embed/v1.js`). A page that runs it already gets that
 * widget's own opener and follow-up teaser in the same corner, so the SDK never shows a second one.
 */
const embedOnPage = (): boolean => !!document.querySelector("[data-support-chat]");
/** That widget's page API (`window.BusymateAI`; its loader queues calls until the widget is ready). */
const embedCall = (name: "open" | "toggle" | "ask", args: unknown[]): boolean => {
  const api = (window as unknown as { BusymateAI?: Record<string, unknown> }).BusymateAI;
  if (!embedOnPage() || typeof api?.[name] !== "function") return false;
  void (api[name] as (...a: unknown[]) => unknown)(...args);
  return true;
};

export function createFeatures(host: FeaturesHost): Features {
  let engine: OpenersEngine | null = null;
  let ui: OpenerUi | null = null;
  let current: BusymateOpener | null = null;
  let keepBadge = false;
  let raw: unknown = "";
  let alive = true;
  const fu = createFollowups({
    assistant: host.assistant,
    origin: host.origin,
    scope: host.scope,
    nonce: host.nonce,
    ariaLabel: host.ariaLabel,
    button: host.button,
    consentPending: host.consentPending,
    panelOpen: host.panelOpen,
    postOpen: () => host.post({ type: "support.chat.v1.open" }),
    changed(value) {
      host.emit("unread", value);
      if (value.count === 0) engine?.recheck();
    },
  });

  const failed = (what: string, error: unknown): void =>
    host.emit("error", { code: "lazy_unavailable", message: `${what} could not be loaded: ${error instanceof Error ? error.message : String(error)}` });
  const visible = (): void => {
    if (document.visibilityState === "visible" && !host.panelOpen()) void fu.refresh();
  };
  if (host.autoRefresh) {
    document.addEventListener("visibilitychange", visible);
    void fu.refresh();
  }
  const config: OpenersOptions | null = host.openers ? (host.openers === true ? {} : host.openers) : null;
  const builtIn = !!config && config.ui !== false && host.mode === "launcher";

  function sound(): void {
    if (!navigator.userActivation?.hasBeenActive || typeof AudioContext === "undefined") return;
    try {
      const audio = new AudioContext();
      if (audio.state !== "running") { void audio.close().catch(() => {}); return; }
      const tone = audio.createOscillator(), gain = audio.createGain();
      tone.frequency.value = 660; gain.gain.value = 0.035;
      tone.connect(gain); gain.connect(audio.destination);
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.08);
      tone.onended = () => { void audio.close().catch(() => {}); };
      tone.start(); tone.stop(audio.currentTime + 0.08);
    } catch { /* Sound stays optional; browser policies win. */ }
  }

  function changed(opener: BusymateOpener | null): void {
    current = opener;
    if (opener) { fu.setOpenerBadge(opener.messages.length); if (opener.sound && builtIn) sound(); }
    else if (keepBadge) keepBadge = false;
    else fu.setOpenerBadge(0);
    host.emit("opener", opener);
    if (!opener) {
      ui?.hide();
      return;
    }
    const layer = host.layer();
    if (!builtIn || !layer) return;
    if (opener.smallScreenBadgeOnly && window.innerWidth < 600) { ui?.hide(); void api.report("shown"); return; }
    import("./openers-ui.js").then(
      (module) => {
        const target = host.layer();
        if (!alive || !target || current !== opener) return;
        ui ??= module.mountOpenerUi(target, host.scope, config?.dismissLabel || "Dismiss", host.nonce, {
          tap: () => void api.report("tapped"),
          reply: (index) => void api.report("tapped", index),
          dismiss: () => void api.report("dismissed"),
          drawn: () => void api.report("shown"),
        });
        ui.show(opener);
      },
      (error) => failed("The opener UI", error),
    );
  }

  // With the embed widget already on the page there is no request at all.
  if (config && !embedOnPage()) {
    import("./openers.js").then(
      (module) => {
        if (!alive) return;
        engine = module.createOpenersEngine({
          assistant: host.assistant,
          origin: host.origin,
          sdkVersion: SDK_VERSION,
          caps: config.caps,
          testing: config.testing,
          locale() {
            const tag = host.locale() ?? (typeof navigator !== "undefined" ? navigator.language : "");
            return LOCALE_TAG.test(tag) ? tag : "en";
          },
          returning: host.returning,
          token: () => (host.consentPending() ? null : fu.token),
          held: (opener) => (opener.followupsWin !== false && fu.value.count > 0) || host.panelOpen() || host.mode === "inline" || host.consentPending() || embedOnPage(),
          changed,
          openChat: host.openWith,
          holdout: host.holdout,
        });
        engine.setScreen(raw);
      },
      (error) => failed("Openers", error),
    );
  }

  const api: Features = {
    frame(type, data) {
      const previous = fu.token;
      fu.frame(type, data);
      if (previous !== fu.token) engine?.identityChanged();
    },
    refresh: fu.refresh,
    attach: fu.attach,
    persistToken: fu.persistToken,
    get unread() {
      return fu.value;
    },
    get opener() {
      return current;
    },
    setScreen(next) {
      raw = next;
      engine?.setScreen(next);
    },
    report(event, replyIndex) {
      if (!engine) return false;
      if (event === "dismissed") keepBadge = true;
      const ok = engine.report(event, replyIndex);
      if (!ok) keepBadge = false;
      return ok;
    },
    closed() {
      void fu.refresh();
      engine?.recheck();
    },
    signedOut() {
      fu.reset();
      engine?.identityChanged();
    },
    opened() {
      engine?.consume();
      fu.opened();
    },
    yielded() {
      engine?.consume();
    },
    dispose() {
      alive = false;
      document.removeEventListener("visibilitychange", visible);
      engine?.dispose();
      ui?.destroy();
      fu.dispose();
    },
  };
  return api;
}

const NONE: BusymateUnread = { count: 0, preview: "", at: null };

/**
 * Hooks the lazy features onto a chat handle from outside, through its public surface only:
 * its events (`open`, `close`), its methods (wrapped) and its own DOM (found by its frame URL).
 */
export function attach(chat: BusymateChat, options: BusymateChatOptions & FeaturesOptions): BusymateChatWithFeatures {
  const state = { screen: options.screen ?? "" };
  const events = new Emitter<{ unread: BusymateUnread; opener: BusymateOpener | null }>();
  const emit = (name: "unread" | "opener" | "error", value: unknown): void => {
    // A lazy-load failure of the engine or the UI is not reported: the feature just stays off.
    if (name !== "error") events.emit(name, value as never);
  };
  const openersOn = options.openers !== false && (options.openers as OpenersOptions | undefined)?.enabled !== false;
  const returning = VISITOR_TOKEN.test(safeGet(() => localStorage, visitorKey(chat.assistant)) ?? "");
  let consent = options.consent === "wait";
  let locale: string | undefined = options.locale;
  let cur: Features | null = null;
  let iframe: HTMLIFrameElement | null = null;
  let seed: Record<string, unknown> | null = null;
  let seedVisitor: string | null = null;
  const sendSeed = (): void => { if (seed) iframe?.contentWindow?.postMessage(seed, chat.origin); };
  const handle = chat as unknown as Record<string, unknown>;

  function onMessage(event: MessageEvent): void {
    const data = event.data as Record<string, unknown> | null;
    if (!cur || !iframe || event.source !== iframe.contentWindow || event.origin !== chat.origin || !data || typeof data.type !== "string") return;
    if (data.type === "support.chat.v1.identity" && typeof data.v === "string" && VISITOR_TOKEN.test(data.v)) {
      if (seedVisitor && VISITOR_TOKEN.test(seedVisitor) && data.v !== seedVisitor) seed = null;
      seedVisitor = data.v;
    }
    if (data.type === "busymate.ai.v1.ready" || data.type === "busymate.ai.v1.opener.ready") sendSeed();
    if (data.type === "support.chat.v1.unread" || data.type === "support.chat.v1.identity") cur.frame(data.type, data);
  }

  let watch: MutationObserver | null = null;
  const ownFrame = (): HTMLIFrameElement | undefined => {
    const url = chat.frameUrl();
    return url ? [...document.querySelectorAll<HTMLIFrameElement>("iframe")].find((f) => f.src.split("#")[0] === url) : undefined;
  };
  // One chat entry per page: while the embed widget's launcher layer is on the page, the SDK's own
  // launcher is not drawn and an opener that is showing steps aside. `open()` then opens that widget.
  function yieldToEmbed(): void {
    const on = embedOnPage();
    const button = ownFrame()?.closest("[data-bmai-web]")?.querySelector<HTMLButtonElement>(":scope > button");
    if (button && button.hidden !== on) button.hidden = on;
    if (on) cur?.yielded();
  }

  function start(): void {
    if (!chat.mounted) return;
    if (!watch && typeof MutationObserver === "function") {
      // The widget's loader adds its layer to <body>: a child-list observer, never the subtree.
      watch = new MutationObserver(yieldToEmbed);
      watch.observe(document.body, { childList: true });
    }
    yieldToEmbed();
    const frame = ownFrame();
    if (cur || !frame || !(openersOn || options.unread === true)) return;
    iframe = frame;
    seed = null;
    const layer = frame.closest<HTMLElement>("[data-bmai-web]");
    const button = layer?.querySelector<HTMLButtonElement>(":scope > button") ?? null;
    window.addEventListener("message", onMessage);
    cur = createFeatures({
      assistant: chat.assistant,
      origin: chat.origin,
      scope: layer?.getAttribute("data-bmai-web") ?? "",
      nonce: options.nonce,
      ariaLabel: button?.getAttribute("aria-label") ?? "",
      mode: chat.mode,
      openers: openersOn ? options.openers ?? true : undefined,
      button: () => button,
      layer: () => layer,
      consentPending: () => consent,
      panelOpen: () => chat.mode !== "inline" && chat.isOpen(),
      locale: () => locale,
      returning: () => returning,
      autoRefresh: options.unread !== false,
      post: (message) => iframe?.contentWindow?.postMessage(message, chat.origin),
      emit,
      holdout(opener) {
        seedVisitor = safeGet(() => localStorage, visitorKey(chat.assistant));
        seed = { type: "busymate.ai.v1.opener", a: chat.assistant, id: opener.id, variant: opener.variantId, held: 1, p: opener.screen.startsWith("/") || opener.screen.startsWith("screen:") ? opener.screen : "screen:" + opener.screen, s: "sdk_web", ...(opener.test ? { x: 1 } : {}) };
        sendSeed();
      },
      openWith(opener, reply) {
        seedVisitor = safeGet(() => localStorage, visitorKey(chat.assistant));
        // The frame installs its listener before ready. Retry on ready without reloading a warm conversation.
        seed = { type: "busymate.ai.v1.opener", a: chat.assistant, id: opener.id,
          variant: opener.variantId, render: opener.render, reply: reply ?? -1, p: opener.screen.startsWith("/") || opener.screen.startsWith("screen:") ? opener.screen : "screen:" + opener.screen, s: "sdk_web",
          ...(opener.test ? { x: 1 } : {}) };
        if (chat.mode !== "inline") chat.open();
        sendSeed();
      },
    });
    cur.attach();
    if (openersOn) cur.setScreen(state.screen);
  }

  function stop(): void {
    watch?.disconnect();
    watch = null;
    window.removeEventListener("message", onMessage);
    cur?.dispose();
    cur = null;
    iframe = null;
    seed = null;
  }

  const wrap = (name: string, around: (original: (...args: unknown[]) => unknown, args: unknown[]) => unknown): void => {
    const original = (handle[name] as (...args: unknown[]) => unknown).bind(chat);
    handle[name] = (...args: unknown[]) => around(original, args);
  };
  wrap("mount", (original, args) => {
    const result = original(...args);
    start();
    return result;
  });
  wrap("unmount", (original, args) => {
    stop();
    return original(...args);
  });
  for (const name of ["signedOut", "logout", "switchAccount", "identityChanged", "refreshIdentity", "identify", "setIdentityProvider"]) {
    wrap(name, (original, args) => {
      seed = null;
      cur?.signedOut();
      return original(...args);
    });
  }
  wrap("setUser", (original, args) => {
    if (args[0] === null) { seed = null; cur?.signedOut(); }
    return original(...args);
  });
  wrap("releaseConsent", (original, args) => {
    consent = false;
    cur?.persistToken();
    cur?.closed();
    return original(...args);
  });
  // With the embed widget on the page its chat is the one that opens; without its API, the SDK's own panel.
  for (const name of ["open", "toggle"] as const) wrap(name, (original, args) => (embedCall(name, []) ? undefined : original(...args)));
  // `ask(text, { submit? })` is the same call on the widget: it opens its chat and sends (or only fills) the text.
  wrap("ask", (original, args) => (typeof args[0] === "string" && args[0].trim() && embedCall("ask", args)) || original(...args));
  wrap("setLocale", (original, args) => {
    const ok = original(...args);
    if (ok) locale = (args[0] as string | null) ?? undefined;
    return ok;
  });
  chat.on("open", () => { if (cur?.opener) cur.report("tapped"); cur?.opened(); });
  chat.on("close", () => cur?.closed());

  const api = chat as BusymateChatWithFeatures;
  Object.defineProperties(chat, {
    unread: { get: () => cur?.unread ?? NONE, configurable: true, enumerable: true },
    opener: { get: () => cur?.opener ?? null, configurable: true, enumerable: true },
  });
  const subscribe = <K extends "unread" | "opener">(name: K) => (listener: (value: never) => void): (() => void) => {
    const off = events.on(name, listener as never);
    listener(api[name] as never);
    return off;
  };
  Object.assign(chat, {
    refreshUnread: () => (cur ? cur.refresh() : Promise.resolve(NONE)),
    reportOpener: (event: OpenerEventName, index?: number) => cur?.report(event, index) ?? false,
    onUnread: subscribe("unread"),
    onOpener: subscribe("opener"),
    setScreen: (key: string | null) => {
      state.screen = key ?? "";
      if (openersOn) cur?.setScreen(state.screen);
    },
  });
  start();
  return api;
}
