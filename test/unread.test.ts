import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBusymateChat, type BusymateChat } from "../src/index.js";
import { parseUnread } from "../src/followups.js";
import { ORIGIN, cleanup, fakeFrame, flush } from "./fakeFrame.js";

const TOKEN = "bv1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBB";
let chat: BusymateChat | null = null;
let unreadAnswer: () => Response = () => new Response(null, { status: 204 });
const calls: Array<{ url: string; init?: RequestInit }> = [];

beforeEach(() => {
  calls.length = 0;
  unreadAnswer = () => new Response(null, { status: 204 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("/api/chat/unread")) return unreadAnswer();
      return new Response(JSON.stringify({ frameable: true }), { status: 200 });
    }),
  );
});

afterEach(() => {
  cleanup(chat);
  chat = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const unreadCalls = () => calls.filter((c) => c.url.includes("/api/chat/unread"));
const badge = () => document.querySelector("[data-bmai-badge]") as HTMLElement;

/** The follow-ups chunk is lazy: wait for it (and its first refresh) after mount. */
async function settle(): Promise<void> {
  await vi.dynamicImportSettled();
  await flush(30);
}

async function mounted(options: Parameters<typeof createBusymateChat>[0] = { assistant: "acme", unread: true }) {
  chat = createBusymateChat(options);
  chat.mount();
  const frame = fakeFrame();
  await settle();
  return frame;
}

describe("unread from the chat frame", () => {
  it("reads count, preview and time, drives the badge and the event, and clears on n:0", async () => {
    const frame = await mounted();
    const seen: number[] = [];
    chat!.onUnread((u) => seen.push(u.count));
    expect(chat!.unread.count).toBe(0);
    expect(badge().hidden).toBe(true);
    frame.say({ type: "support.chat.v1.unread", n: 3, t: "We have an update\nfor you", at: "2026-11-29T10:00:00.000Z" });
    expect(chat!.unread.count).toBe(3);
    expect(chat!.unread.preview).toBe("We have an update for you");
    expect(chat!.unread.at?.toISOString()).toBe("2026-11-29T10:00:00.000Z");
    expect(badge().hidden).toBe(false);
    expect(badge().textContent).toBe("3");
    expect(document.querySelector("[data-bmai-web] > button")!.getAttribute("aria-label")).toContain("3 unread");
    frame.say({ type: "support.chat.v1.unread", n: 150, t: "x", at: null });
    expect(badge().textContent).toBe("99+");
    frame.say({ type: "support.chat.v1.unread", n: 0 });
    expect(chat!.unread.count).toBe(0);
    expect(badge().hidden).toBe(true);
    expect(seen).toEqual([0, 3, 150, 0]);
  });

  it("drops malformed unread messages and ones from another window or origin", async () => {
    const frame = await mounted();
    for (const bad of [{ n: -1 }, { n: 1.5 }, { n: "3" }, { n: 2, t: 5 }, { n: 2, at: "not a date" }, { n: 2, at: "x".repeat(41) }, { n: 2000000 }]) {
      frame.say({ type: "support.chat.v1.unread", ...bad });
    }
    frame.say({ type: "support.chat.v1.unread", n: 4 }, { origin: "https://evil.example" });
    frame.say({ type: "support.chat.v1.unread", n: 4 }, { source: {} });
    expect(chat!.unread.count).toBe(0);
    expect(parseUnread({ n: 2, t: "a".repeat(200) })!.preview).toHaveLength(80);
  });

  it("keeps the visitor token first-party under bm_v:<assistant>, only a valid one", async () => {
    const frame = await mounted();
    frame.say({ type: "support.chat.v1.identity", v: "short" });
    frame.say({ type: "support.chat.v1.identity", token: "x", nonce: "y" });
    expect(localStorage.getItem("bm_v:acme")).toBeNull();
    frame.say({ type: "support.chat.v1.identity", v: TOKEN });
    expect(localStorage.getItem("bm_v:acme")).toBe(TOKEN);
  });

  it("holds the token in memory until consent is released", async () => {
    const frame = await mounted({ assistant: "acme", unread: true, consent: "wait" });
    frame.say({ type: "support.chat.v1.identity", v: TOKEN });
    expect(localStorage.getItem("bm_v:acme")).toBeNull();
    chat!.releaseConsent();
    expect(localStorage.getItem("bm_v:acme")).toBe(TOKEN);
  });
});

describe("off by default: nothing loads", () => {
  it("without `unread: true` or `openers` the unread chunk never loads, the badge never draws and frame messages are ignored", async () => {
    localStorage.setItem("bm_v:acme", TOKEN);
    const frame = await mounted({ assistant: "acme" });
    frame.say({ type: "support.chat.v1.unread", n: 3 });
    frame.say({ type: "support.chat.v1.identity", v: "bv1.CCCCCCCCCCCCCCCC.DDDDDDDDDDDDDDDD" });
    await settle();
    expect(unreadCalls()).toHaveLength(0);
    expect(chat!.unread.count).toBe(0);
    expect(document.querySelector("[data-bmai-badge]")).toBeNull();
    expect(localStorage.getItem("bm_v:acme")).toBe(TOKEN);
  });

  it("refreshUnread() still works on demand", async () => {
    localStorage.setItem("bm_v:acme", TOKEN);
    unreadAnswer = () => new Response(JSON.stringify({ n: 4 }), { status: 200 });
    await mounted({ assistant: "acme" });
    expect((await chat!.refreshUnread()).count).toBe(4);
  });
});

describe("refreshUnread", () => {
  it("does nothing without a token", async () => {
    await mounted();
    await flush();
    expect(unreadCalls()).toHaveLength(0);
    expect((await chat!.refreshUnread()).count).toBe(0);
  });

  it("asks POST /api/chat/unread at mount with the stored token: text/plain, no cookies, simple request", async () => {
    localStorage.setItem("bm_v:acme", TOKEN);
    unreadAnswer = () => new Response(JSON.stringify({ n: 2, t: "Hello again", at: "2026-11-29T10:00:00Z" }), { status: 200 });
    await mounted();
    await vi.waitFor(() => expect(chat!.unread.count).toBe(2));
    const call = unreadCalls()[0]!;
    expect(call.url).toBe(`${ORIGIN}/api/chat/unread`);
    expect(call.init?.method).toBe("POST");
    expect(call.init?.credentials).toBe("omit");
    expect(call.init?.redirect).toBe("error");
    expect(call.init?.headers).toEqual({ "Content-Type": "text/plain" });
    expect(JSON.parse(String(call.init?.body))).toEqual({ a: "acme", v: TOKEN });
    expect(badge().textContent).toBe("2");
  });

  it("204 means nothing unread; any other status or a network error keeps what is known", async () => {
    localStorage.setItem("bm_v:acme", TOKEN);
    const frame = await mounted({ assistant: "acme", unread: false, openers: true });
    frame.say({ type: "support.chat.v1.unread", n: 5 });
    unreadAnswer = () => new Response("nope", { status: 500 });
    expect((await chat!.refreshUnread()).count).toBe(5);
    unreadAnswer = () => {
      throw new Error("offline");
    };
    expect((await chat!.refreshUnread()).count).toBe(5);
    unreadAnswer = () => new Response("not json", { status: 200 });
    expect((await chat!.refreshUnread()).count).toBe(5);
    unreadAnswer = () => new Response(null, { status: 204 });
    expect((await chat!.refreshUnread()).count).toBe(0);
  });

  it("unread:false skips the automatic refresh", async () => {
    localStorage.setItem("bm_v:acme", TOKEN);
    await mounted({ assistant: "acme", unread: false, openers: true });
    await flush();
    expect(unreadCalls()).toHaveLength(0);
  });

  it("refreshes when the tab becomes visible", async () => {
    localStorage.setItem("bm_v:acme", TOKEN);
    await mounted();
    await flush();
    const before = unreadCalls().length;
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(unreadCalls().length).toBeGreaterThan(before);
  });
});

describe("opening with unread", () => {
  it("asks the frame to show the conversation (exact origin) and clears the badge", async () => {
    const frame = await mounted();
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "anonymous" });
    frame.say({ type: "support.chat.v1.unread", n: 2, t: "Hi" });
    chat!.open();
    const [message, target] = frame.posts.find(([m]) => m.type === "support.chat.v1.open")!;
    expect(message).toEqual({ type: "support.chat.v1.open" });
    expect(target).toBe(ORIGIN);
    expect(chat!.unread.count).toBe(0);
    expect(badge().hidden).toBe(true);
  });

  it("sends no open when nothing is unread", async () => {
    const frame = await mounted();
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "anonymous" });
    chat!.open();
    expect(frame.sent("support.chat.v1.open")).toHaveLength(0);
  });
});

describe("signedOut", () => {
  it("forgets the token and the count", async () => {
    const frame = await mounted();
    frame.say({ type: "support.chat.v1.identity", v: TOKEN });
    frame.say({ type: "support.chat.v1.unread", n: 2 });
    chat!.signedOut();
    expect(localStorage.getItem("bm_v:acme")).toBeNull();
    expect(chat!.unread.count).toBe(0);
    chat!.setUser(null);
  });
});
