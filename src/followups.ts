// Follow-ups (unread count, visitor token) as the hosted chat speaks them. These
// strings are the follow-ups contract, not the pinned v1 wire, so they live here
// and `src/wire.ts` stays byte-identical to the shipped versions.
import { safeGet, safeSet } from "./env.js";
import type { BusymateUnread } from "./features-types.js";

/** Frame → host: how many messages from the assistant wait unread. */
export const UNREAD_TYPE = "support.chat.v1.unread" as const;
/** Frame → host: the opaque visitor token `{ v }` (the host → frame sign-in offer of the same name carries no `v`). */
export const VISITOR_IDENTITY_TYPE = "support.chat.v1.identity" as const;
/** Host → frame: show the conversation at its newest assistant message. */
export const OPEN_TYPE = "support.chat.v1.open" as const;

const TOKEN = /^[A-Za-z0-9._~+/=:-]{16,2048}$/;
const MAX_PREVIEW = 80;
const MAX_ANSWER_BYTES = 4096;
const UNREAD_TIMEOUT_MS = 10_000;

export const NO_UNREAD: BusymateUnread = Object.freeze({ count: 0, preview: "", at: null });

/** An opaque visitor token: 16 to 2048 characters of `A-Z a-z 0-9 . _ ~ + / = : -`. */
export function isVisitorToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN.test(value);
}

/** The key the hosted loader uses, so a site moving from the snippet keeps the token. */
export function visitorTokenKey(assistant: string): string {
  return "bm_v:" + assistant;
}

function cleanPreview(text: string): string {
  // eslint-disable-next-line no-control-regex
  const flat = text.slice(0, 512).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
  return flat.length > MAX_PREVIEW ? flat.slice(0, MAX_PREVIEW) : flat;
}

export function unreadValue(count: number, preview = "", at: Date | null = null): BusymateUnread {
  const n = Math.max(0, Math.floor(count));
  return n === 0 ? NO_UNREAD : Object.freeze({ count: n, preview, at });
}

/** One checked `support.chat.v1.unread` body (or `/api/chat/unread` answer), or null. */
export function parseUnread(data: Record<string, unknown>): BusymateUnread | null {
  const n = data.n;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 1_000_000) return null;
  let preview = "";
  if (data.t !== undefined && data.t !== null) {
    if (typeof data.t !== "string") return null;
    preview = cleanPreview(data.t);
  }
  let at: Date | null = null;
  if (data.at !== undefined && data.at !== null) {
    if (typeof data.at !== "string" || data.at.length > 40) return null;
    const time = Date.parse(data.at);
    if (!isFinite(time)) return null;
    at = new Date(time);
  }
  return unreadValue(n, preview, at);
}

/** The badge text: the count, `99+` above 99, null for none. */
export function badgeText(count: number): string | null {
  return count <= 0 ? null : count > 99 ? "99+" : String(count);
}

/**
 * The visitor token the chat hands the page, kept first-party in localStorage
 * (`bm_v:<assistant>`). Held in memory while consent is pending.
 */
export class FollowupToken {
  private memory: string | null;
  private persisted: boolean;

  constructor(private readonly assistant: string) {
    const stored = safeGet(() => localStorage, visitorTokenKey(assistant));
    this.memory = isVisitorToken(stored) ? stored : null;
    this.persisted = this.memory !== null;
  }

  get value(): string | null {
    return this.memory;
  }

  set(token: string, persist: boolean): void {
    if (!isVisitorToken(token)) return;
    this.memory = token;
    if (persist) this.persist();
  }

  persist(): void {
    if (this.memory && !this.persisted) {
      this.persisted = true;
      safeSet(() => localStorage, visitorTokenKey(this.assistant), this.memory);
    }
  }

  clear(): void {
    this.memory = null;
    this.persisted = false;
    safeSet(() => localStorage, visitorTokenKey(this.assistant), null);
  }
}

/**
 * `POST {origin}/api/chat/unread` with the stored token: the badge when the chat
 * frame is not loaded. Never throws; null = no answer (keep what is known).
 * `text/plain` and no custom header keep it a simple cross-origin request.
 */
export async function fetchUnread(origin: string, assistant: string, token: string): Promise<BusymateUnread | null> {
  if (typeof fetch !== "function") return null;
  const control = typeof AbortController === "function" ? new AbortController() : null;
  const timer = control ? setTimeout(() => control.abort(), UNREAD_TIMEOUT_MS) : null;
  try {
    const response = await fetch(origin + "/api/chat/unread", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ a: assistant, v: token }),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: control?.signal,
    });
    if (response.status === 204) return NO_UNREAD;
    if (response.status !== 200) return null;
    const text = await response.text();
    if (text.length > MAX_ANSWER_BYTES) return null;
    const body = JSON.parse(text) as unknown;
    return body && typeof body === "object" ? parseUnread(body as Record<string, unknown>) : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const BADGE_CSS = (scope: string): string => {
  const b = `[data-bmai-web="${scope}"]>button [data-bmai-badge]`;
  return `${b}{position:absolute;top:-6px;right:-4px;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;background:#dc2626;color:#fff;font:700 12px/20px ui-sans-serif,system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px #fff}${b}[hidden]{display:none}`;
};

export interface FollowupsHost {
  readonly assistant: string;
  readonly origin: string;
  readonly scope: string;
  readonly nonce: string | undefined;
  readonly ariaLabel: string;
  /** The launcher button, when there is one. */
  button(): HTMLButtonElement | null;
  consentPending(): boolean;
  /** Is a floating panel open right now? */
  panelOpen(): boolean;
  /** Ask the frame to show the conversation (host → frame). */
  postOpen(): void;
  /** The unread value changed. */
  changed(value: BusymateUnread): void;
}

export interface Followups {
  readonly value: BusymateUnread;
  readonly token: string | null;
  /** A `support.chat.v1.*` message from the frame (already origin/window checked). */
  frame(type: string, data: Record<string, unknown>): void;
  refresh(): Promise<BusymateUnread>;
  /** The launcher button exists (or was replaced): draw the badge on it. */
  attach(): void;
  /** Extra badge count while an opener is up. */
  setOpenerBadge(n: number): void;
  /** The panel opened: ask the frame to show the newest message, clear the count and the badge. */
  opened(): void;
  persistToken(): void;
  /** Sign-out: forget the token and the count. */
  reset(): void;
  dispose(): void;
}

export function createFollowups(host: FollowupsHost): Followups {
  const store = new FollowupToken(host.assistant);
  let value: BusymateUnread = NO_UNREAD;
  let openerBadge = 0;
  let badge: HTMLSpanElement | null = null;
  let style: HTMLStyleElement | null = null;
  let alive = true;

  function render(): void {
    const button = host.button();
    if (!button) return;
    if (!badge || badge.parentNode !== button) {
      badge = document.createElement("span");
      badge.setAttribute("data-bmai-badge", "");
      badge.setAttribute("aria-hidden", "true");
      button.appendChild(badge);
      if (!style) {
        style = document.createElement("style");
        if (host.nonce) style.nonce = host.nonce;
        style.textContent = BADGE_CSS(host.scope);
        document.head.appendChild(style);
      }
    }
    const n = Math.max(value.count, openerBadge);
    const text = badgeText(n);
    badge.hidden = text === null;
    badge.textContent = text ?? "";
    button.setAttribute("aria-label", n > 0 ? `${host.ariaLabel}, ${n} unread` : host.ariaLabel);
  }

  function apply(next: BusymateUnread): void {
    if (next.count === value.count && next.preview === value.preview && next.at?.getTime() === value.at?.getTime()) return;
    value = next;
    render();
    host.changed(next);
  }

  return {
    get value() {
      return value;
    },
    get token() {
      return store.value;
    },
    frame(type, data) {
      if (type === UNREAD_TYPE) {
        const next = parseUnread(data);
        if (next) apply(next);
      } else if (type === VISITOR_IDENTITY_TYPE && isVisitorToken(data.v)) {
        // The host → frame sign-in offer of the same name carries no `v`: not ours.
        store.set(String(data.v), !host.consentPending());
      }
    },
    async refresh() {
      const token = store.value;
      if (!token) return value;
      const answer = await fetchUnread(host.origin, host.assistant, token);
      // An open panel marks everything seen: a count that raced it is stale.
      if (answer && alive && !(host.panelOpen() && answer.count > 0)) apply(answer);
      return value;
    },
    attach: render,
    setOpenerBadge(n) {
      openerBadge = n;
      render();
    },
    opened() {
      if (value.count > 0) host.postOpen();
      openerBadge = 0;
      apply(NO_UNREAD);
      render();
    },
    persistToken: () => store.persist(),
    reset() {
      store.clear();
      openerBadge = 0;
      apply(NO_UNREAD);
      render();
    },
    dispose() {
      alive = false;
      badge?.remove();
      style?.remove();
    },
  };
}
