// Openers engine. Loaded lazily by chat.ts, and only when `openers` is enabled,
// so pages that do not use Openers never download or run any of it.
import { safeGet, safeSet } from "./env.js";
import type { BusymateOpener, OpenerCaps, OpenerEventName, OpenerTrigger } from "./features-types.js";

export const OPENERS_SURFACE = "sdk_web" as const;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SCREEN = /^[A-Za-z0-9 _./:-]*$/;
const MAX_BODY = 8192;
const TIMEOUT_MS = 8000;
const DAY_MS = 86_400_000;

export const DEFAULT_CAPS: Required<OpenerCaps> = { perVisit: 1, perWeek: 3, quietDaysAfterDismiss: 7 };

/** A screen key: trimmed, `[A-Za-z0-9 _./:-]`, at most 120 characters; anything else is "" (no opener). */
export const pageKey = (screen: string): string => screen.startsWith("/") || screen.startsWith("screen:") ? screen : "screen:" + screen;

export function normalizeScreen(key: unknown): string {
  if (typeof key !== "string") return "";
  const trimmed = key.trim();
  return trimmed.length <= 120 && SCREEN.test(trimmed) ? trimmed : "";
}

function line(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
}

function strings(value: unknown, max: number, maxLen: number): string[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const text = line(item);
    if (text.length > maxLen) return null;
    if (text) out.push(text);
  }
  return out;
}

/** One checked server answer, or null (no opener). Strict: anything off means no opener. */
export function parseOpener(body: unknown, screen: string): BusymateOpener | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  if (typeof o.id !== "string" || !ID.test(o.id) || typeof o.render !== "string" || !ID.test(o.render)) return null;
  let variantId: string | null = null;
  if (o.variant_id !== undefined && o.variant_id !== null) {
    if (typeof o.variant_id !== "string" || !ID.test(o.variant_id)) return null;
    variantId = o.variant_id;
  }
  const messages = strings(o.messages, 3, 300);
  const quickReplies = o.replies === undefined ? [] : strings(o.replies, 4, 60);
  if (!messages || !messages.length || !quickReplies) return null;
  const t = o.trigger as Record<string, unknown> | null | undefined;
  if (!t || typeof t !== "object" || (t.kind !== "delay" && t.kind !== "scroll" && t.kind !== "exit")) return null;
  if (typeof t.value !== "number" || !isFinite(t.value)) return null;
  const trigger: OpenerTrigger = { kind: t.kind, value: Math.min(60, Math.max(0, t.value)) };
  const c = o.caps && typeof o.caps === "object" ? o.caps as Record<string, unknown> : {};
  return { id: o.id, render: o.render, variantId, messages, quickReplies, trigger, screen,
    ...(o.caps ? { caps: { perVisit: count(c.per_visit, 1), perWeek: count(c.per_week, 3), quietDaysAfterDismiss: count(c.quiet_days, 7) },
      followupsWin: c.followups_win !== false, smallScreenBadgeOnly: c.small_screen_badge_only === true, sound: c.sound === true } : {}),
    ...(o.test === true ? { test: true } : {}),
  };
}

interface Stored {
  shown: number[];
  dismissed: number;
}

export interface OpenersHost {
  readonly assistant: string;
  readonly origin: string;
  readonly sdkVersion: string;
  readonly caps: OpenerCaps | undefined;
  readonly testing?: boolean;
  locale(): string;
  returning(): boolean;
  token(): string | null;
  /** True while an unread follow-up or the open chat wins over an opener. */
  held(opener: BusymateOpener): boolean;
  /** The opener to show changed (null = hide). */
  changed(opener: BusymateOpener | null): void;
  /** The visitor tapped a bubble or a quick reply: open the chat seeded with this opener. */
  openChat(opener: BusymateOpener, replyIndex?: number): void;
  holdout?(opener: BusymateOpener): void;
}

export interface OpenersEngine {
  /** Any value: it is normalised here (see `normalizeScreen`). */
  setScreen(raw: unknown): void;
  report(event: OpenerEventName, replyIndex?: number): boolean;
  /** Hide without an event (the chat opened by another way, or a new screen). */
  consume(): void;
  identityChanged(): void;
  /** The hold (unread, open chat) may have ended: show a fetched opener whose trigger already fired. */
  recheck(): void;
  readonly current: BusymateOpener | null;
  dispose(): void;
}

function count(value: unknown, fallback: number): number {
  return typeof value === "number" && isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

export function createOpenersEngine(host: OpenersHost): OpenersEngine {
  const caps: Required<OpenerCaps> = {
    perVisit: count(host.caps?.perVisit, DEFAULT_CAPS.perVisit),
    perWeek: count(host.caps?.perWeek, DEFAULT_CAPS.perWeek),
    quietDaysAfterDismiss: count(host.caps?.quietDaysAfterDismiss, DEFAULT_CAPS.quietDaysAfterDismiss),
  };
  const storeKey = "bm_openers:" + host.assistant;
  const visitKey = "bm_openers_visit:" + host.assistant;
  let stored: Stored | null = null;
  let visitShown = 0;
  let screen = "";
  let screenVisits = 1;
  let generation = 0;
  let abort: AbortController | null = null;
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let untrigger: (() => void) | null = null;
  let pending: BusymateOpener | null = null;
  let fired = false;
  let current: BusymateOpener | null = null;
  let reported = new Set<string>();
  const cache = new Map<string, { etag: string; opener: BusymateOpener | null; cacheable?: boolean }>();

  function load(): Stored {
    if (stored) return stored;
    stored = { shown: [], dismissed: 0 };
    try {
      const raw = safeGet(() => localStorage, storeKey);
      const parsed = raw ? (JSON.parse(raw) as Partial<Stored>) : null;
      if (parsed) {
        if (Array.isArray(parsed.shown)) stored.shown = parsed.shown.filter((n) => typeof n === "number" && isFinite(n)).slice(-20);
        if (typeof parsed.dismissed === "number" && isFinite(parsed.dismissed)) stored.dismissed = parsed.dismissed;
      }
    } catch {
      // a corrupt record is ignored
    }
    visitShown = Number(safeGet(() => sessionStorage, visitKey)) || 0;
    return stored;
  }

  function save(): void {
    safeSet(() => localStorage, storeKey, JSON.stringify(stored));
    safeSet(() => sessionStorage, visitKey, String(visitShown));
  }

  function capsAllow(opener: BusymateOpener): boolean {
    const s = load();
    const now = Date.now();
    const { perVisit, perWeek, quietDaysAfterDismiss } = { ...caps, ...opener.caps };
    if (visitShown >= perVisit) return false;
    if (s.shown.filter((t) => now - t < 7 * DAY_MS).length >= perWeek) return false;
    return !(s.dismissed && now - s.dismissed < quietDaysAfterDismiss * DAY_MS);
  }

  function post(opener: BusymateOpener, event: OpenerEventName | "held", replyIndex?: number): void {
    if (typeof fetch !== "function") return;
    const body: Record<string, unknown> = { a: host.assistant, id: opener.id, render: opener.render };
    if (event === "held") delete body.render;
    if (opener.variantId) body.variant_id = opener.variantId;
    const v = host.token();
    if (v) body.v = v;
    body.s = OPENERS_SURFACE;
    body.p = pageKey(opener.screen);
    body.e = event === "replied" ? "tapped" : event;
    if (event === "replied" || event === "tapped") body.i = replyIndex ?? -1;
    if (opener.test) body.x = 1;
    try {
      // Fire and forget: no retry, no cookies, the answer is ignored.
      fetch(host.origin + "/api/openers/v1/event", {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify(body),
        credentials: "omit",
        redirect: "error",
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // never throws into the page
    }
  }

  function disarm(): void {
    if (timeout) clearTimeout(timeout);
    timeout = null;
    untrigger?.();
    untrigger = null;
  }

  function cancel(): void {
    generation++;
    abort?.abort();
    abort = null;
    disarm();
    pending = null;
    fired = false;
  }

  function hide(): void {
    if (!current) return;
    current = null;
    reported = new Set();
    host.changed(null);
  }

  function tryPresent(): void {
    if (!pending || current || !fired || host.held(pending)) return;
    if (!capsAllow(pending)) {
      pending = null;
      return;
    }
    current = pending;
    pending = null;
    reported = new Set();
    host.changed(current);
  }

  function fire(): void {
    disarm();
    fired = true;
    tryPresent();
  }

  function arm(opener: BusymateOpener): void {
    const { kind, value } = opener.trigger;
    if (kind === "delay") {
      timeout = setTimeout(fire, value * 1000);
    } else if (kind === "scroll") {
      const check = (): void => {
        const root = document.documentElement;
        const room = root.scrollHeight - window.innerHeight;
        const percent = room > 0 ? (window.scrollY / room) * 100 : 0;
        if (percent >= value && (room > 0 || value === 0)) fire();
      };
      window.addEventListener("scroll", check, { passive: true });
      untrigger = () => window.removeEventListener("scroll", check);
      check();
    } else {
      const leave = (event: MouseEvent): void => {
        if (event.clientY <= 0) fire();
      };
      document.documentElement.addEventListener("mouseleave", leave);
      untrigger = () => document.documentElement.removeEventListener("mouseleave", leave);
    }
  }

  async function request(key: string, locale: string, cached: { etag: string; opener: BusymateOpener | null; cacheable?: boolean } | undefined, signal: AbortSignal | undefined): Promise<{ etag: string; opener: BusymateOpener | null; cacheable?: boolean } | null> {
    const url = new URL("/api/openers/v1", host.origin);
    url.searchParams.set("a", host.assistant);
    url.searchParams.set("p", pageKey(key));
    url.searchParams.set("l", locale);
    url.searchParams.set("r", host.returning() ? "1" : "0");
    url.searchParams.set("s", OPENERS_SURFACE);
    url.searchParams.set("n", String(screenVisits));
    if (host.testing) url.searchParams.set("x", "1");
    const v = host.token();
    if (v) url.searchParams.set("v", v);
    const headers: Record<string, string> = {};
    if (cached?.etag) headers["If-None-Match"] = cached.etag;
    const response = await fetch(url.href, { method: "GET", headers, credentials: "omit", cache: "no-store", redirect: "error", signal });
    const headersCacheable = !/(?:^|,)\s*(?:private|no-store)(?:\s|,|=|$)/i.test(response.headers.get("cache-control") ?? "");
    if (response.status === 304) return headersCacheable ? cached ?? null : { etag: "", opener: null, cacheable: false };
    if (response.status === 204) {
      const held = response.headers.get("x-opener-holdout")?.match(/^([a-f0-9-]{36})\.([a-f0-9-]{36})$/i);
      if (held && !signal?.aborted && key === screen && v === host.token()) {
        const control: BusymateOpener = { id: held[1]!, variantId: held[2]!, render: "", messages: [], quickReplies: [], screen: key, trigger: { kind: "delay", value: 0 }, ...(host.testing ? { test: true } : {}) };
        post(control, "held"); host.holdout?.(control);
      }
      return { etag: "", opener: null };
    }
    if (response.status !== 200) return null;
    const declared = Number(response.headers.get("content-length"));
    if (declared > MAX_BODY) return null;
    const text = await response.text();
    if ((typeof TextEncoder === "function" ? new TextEncoder().encode(text).length : text.length) > MAX_BODY) return null;
    const body = JSON.parse(text);
    const cacheable = body?.private !== true && headersCacheable;
    return { etag: cacheable ? response.headers.get("etag") ?? "" : "", opener: parseOpener(body, key), cacheable };
  }

  async function start(key: string): Promise<void> {
    if (typeof fetch !== "function") return;
    const mine = generation;
    const locale = host.locale();
    const identity = host.token();
    const cacheKey = JSON.stringify([key, locale, screenVisits, identity]);
    const cached = cache.get(cacheKey);
    const control = typeof AbortController === "function" ? new AbortController() : null;
    abort = control;
    const timer = control ? setTimeout(() => control.abort(), TIMEOUT_MS) : null;
    let answer: { etag: string; opener: BusymateOpener | null; cacheable?: boolean } | null;
    try {
      answer = await request(key, locale, cached, control?.signal);
    } catch {
      answer = null;
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (mine !== generation || identity !== host.token() || !answer) return;
    if (cache.size >= 32) cache.clear();
    if (answer.opener && answer.cacheable !== false) cache.set(cacheKey, answer);
    else cache.delete(cacheKey);
    if (!answer.opener) return;
    pending = answer.opener;
    arm(answer.opener);
  }

  return {
    setScreen(raw) {
      const key = normalizeScreen(raw);
      if (key === screen) return;
      screen = key;
      if (key) {
        const counterKey = "bm_opener_screen:" + host.assistant + ":" + pageKey(key);
        screenVisits = Math.min(1000000, Math.max(0, Number(safeGet(() => sessionStorage, counterKey)) || 0) + 1);
        safeSet(() => sessionStorage, counterKey, String(screenVisits));
      }
      cancel();
      hide();
      if (key) void start(key);
    },
    report(event, replyIndex) {
      const opener = current;
      if (!opener) return false;
      const once = event === "replied" || event === "tapped" ? "action" : event;
      if (reported.has(once)) return false;
      if ((event === "replied" || (event === "tapped" && replyIndex !== undefined)) && !(Number.isInteger(replyIndex) && replyIndex! >= 0 && replyIndex! < opener.quickReplies.length)) return false;
      if (event === "shown" && reported.size) return false;
      reported.add(once);
      const s = load();
      if (event === "shown") {
        visitShown++;
        s.shown = [...s.shown, Date.now()].slice(-20);
        save();
      } else if (event === "dismissed") {
        s.dismissed = Date.now();
        save();
      }
      post(opener, event, replyIndex);
      if (event === "dismissed") hide();
      else if (event === "tapped" || event === "replied") {
        current = null;
        host.changed(null);
        host.openChat(opener, Number.isInteger(replyIndex) && replyIndex! >= 0 && replyIndex! < opener.quickReplies.length ? replyIndex : undefined);
      }
      return true;
    },
    identityChanged() {
      cancel(); hide(); cache.clear(); screen = "";
    },
    consume() {
      hide();
      pending = null;
      disarm();
    },
    recheck: tryPresent,
    get current() {
      return current;
    },
    dispose() {
      cancel();
      screen = "";
      current = null;
      cache.clear();
    },
  };
}
