// Follow-ups (unread count, visitor token) as the hosted chat speaks them. These
// strings are the follow-ups contract, not the pinned v1 wire, so they live here
// and `src/wire.ts` stays byte-identical to the shipped versions.
import { safeGet, safeSet } from "./env.js";
import type { BusymateUnread } from "./types.js";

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
