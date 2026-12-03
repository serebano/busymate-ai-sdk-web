import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusymateChatWithFeatures as BusymateChat, BusymateOpener } from "../src/index.js";
import { make } from "./make.js";
import { visitorKey } from "../src/wire.js";
import { normalizeScreen, parseOpener } from "../src/openers.js";
import { ORIGIN, cleanup, fakeFrame, flush } from "./fakeFrame.js";

const TOKEN = "bv1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBB";
const PAYLOAD = {
  id: "op1",
  render: "r1",
  variant_id: "v1",
  messages: ["Hi there", "Need a hand?"],
  replies: ["Yes please", "No thanks"],
  trigger: { kind: "delay", value: 0 },
};

let chat: BusymateChat | null = null;
let opener: () => Response;
const calls: Array<{ url: URL; init?: RequestInit }> = [];
const getCalls = () => calls.filter((c) => c.url.pathname === "/api/openers/v1");
const eventBodies = () => calls.filter((c) => c.url.pathname === "/api/openers/v1/event").map((c) => JSON.parse(String(c.init?.body)) as Record<string, unknown>);

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, ...init });

beforeEach(() => {
  calls.length = 0;
  opener = () => json(PAYLOAD, { headers: { etag: '"e1"' } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(String(url));
      calls.push({ url: u, init });
      if (u.pathname === "/api/openers/v1") return opener();
      if (u.pathname === "/api/openers/v1/event") return new Response(null, { status: 204 });
      if (u.pathname === "/api/chat/unread") return new Response(null, { status: 204 });
      return json({ frameable: true });
    }),
  );
});

afterEach(() => {
  cleanup(chat);
  chat = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function settle(): Promise<void> {
  await vi.dynamicImportSettled();
  await flush(30);
  await vi.dynamicImportSettled();
  await flush(30);
}

/** A new page load: the DOM goes, this browser's storage stays. */
function reload(): void {
  chat?.unmount();
  document.body.innerHTML = "";
  chat = null;
}

async function start(options: Parameters<typeof make>[0] = { assistant: "acme", openers: true }, screen: string | null = "home") {
  chat = make(options);
  chat.mount();
  const frame = fakeFrame();
  if (screen !== null) chat.setScreen(screen);
  await settle();
  return frame;
}

const bubbles = () => [...document.querySelectorAll("[data-bmai-openers] .b")].map((e) => e.textContent);
const chips = () => [...document.querySelectorAll<HTMLButtonElement>("[data-bmai-openers] .c")];
const badge = () => document.querySelector("[data-bmai-badge]") as HTMLElement;

describe("on by default", () => {
  it("asks for the screen's opener with no options but the assistant", async () => {
    await start({ assistant: "acme" });
    expect(getCalls()).toHaveLength(1);
    expect(chat!.opener).not.toBeNull();
    expect(bubbles().length).toBeGreaterThan(0);
  });

  it("a workspace without a live opener (204) shows nothing and asks once per screen", async () => {
    opener = () => new Response(null, { status: 204 });
    await start({ assistant: "acme" });
    expect(getCalls()).toHaveLength(1);
    expect(chat!.opener).toBeNull();
    expect(document.querySelector("[data-bmai-openers]")).toBeNull();
  });
});

describe("opted out (openers: false)", () => {
  it("makes no request, no timer and no DOM work", async () => {
    const timers = vi.spyOn(globalThis, "setTimeout");
    chat = make({ assistant: "acme", openers: false });
    chat.mount();
    chat.setScreen("home");
    chat.setScreen("pricing");
    await settle();
    expect(calls).toHaveLength(0);
    expect(timers.mock.calls.filter(([, ms]) => ms === 0 || ms === 8000)).toHaveLength(0);
    expect(chat.opener).toBeNull();
    expect(document.querySelector("[data-bmai-openers]")).toBeNull();
    expect(chat.reportOpener("shown")).toBe(false);
  });

  it("openers:false and {enabled:false} are off too", async () => {
    await start({ assistant: "acme", openers: false });
    expect(calls).toHaveLength(0);
    cleanup(chat);
    await start({ assistant: "acme", openers: { enabled: false } });
    expect(calls).toHaveLength(0);
  });

  it("does nothing before mount (server rendering) even when enabled", async () => {
    chat = make({ assistant: "acme", openers: true });
    chat.setScreen("home");
    await settle();
    expect(calls).toHaveLength(0);
  });
});

describe("the request", () => {
  it("GETs /api/openers/v1 with the contract parameters, no cookies, redirects refused", async () => {
    await start({ assistant: "acme", locale: "de", openers: true }, " /products/42 ");
    const get = getCalls()[0]!;
    expect(get.url.origin).toBe(ORIGIN);
    expect(Object.fromEntries(get.url.searchParams)).toEqual({ a: "acme", p: "/products/42", l: "de", r: "0", s: "sdk_web", n: "1" });
    expect(get.init?.method).toBe("GET");
    expect(get.init?.credentials).toBe("omit");
    expect(get.init?.redirect).toBe("error");
    expect(get.init?.headers).toEqual({});
  });

  it("sends the visitor token and r=1 for a returning visitor", async () => {
    localStorage.setItem("bm_v:acme", TOKEN);
    localStorage.setItem("bm_support_visitor:acme", "A".repeat(32));
    await start();
    const params = getCalls()[0]!.url.searchParams;
    expect(params.get("v")).toBe(TOKEN);
    expect(params.get("r")).toBe("1");
  });

  it("holds the token back while consent is pending", async () => {
    localStorage.setItem("bm_v:acme", TOKEN);
    await start({ assistant: "acme", openers: true, consent: "wait" });
    expect(getCalls()[0]!.url.searchParams.has("v")).toBe(false);
  });

  it("normalises the screen key: trimmed, safe characters, 120 characters; else no request", async () => {
    expect(normalizeScreen("  a b/c:1.2_3-x ")).toBe("a b/c:1.2_3-x");
    expect(normalizeScreen("bad<script>")).toBe("");
    expect(normalizeScreen("x".repeat(121))).toBe("");
    expect(normalizeScreen(5)).toBe("");
    await start({ assistant: "acme", openers: true }, "bad<script>");
    expect(getCalls()).toHaveLength(0);
    expect(chat!.opener).toBeNull();
  });

  it("is a no-op when the screen is unchanged", async () => {
    await start();
    chat!.setScreen("home");
    chat!.setScreen(" home ");
    await settle();
    expect(getCalls()).toHaveLength(1);
  });

  it("uses the screen option as the first screen", async () => {
    await start({ assistant: "acme", openers: true, screen: "pricing" }, null);
    expect(getCalls()[0]!.url.searchParams.get("p")).toBe("screen:pricing");
  });
});

describe("validation: anything off means no opener, never a throw", () => {
  const bad: Array<[string, () => Response]> = [
    ["204", () => new Response(null, { status: 204 })],
    ["500", () => new Response("no", { status: 500 })],
    ["redirect refused (fetch throws)", () => {
      throw new TypeError("redirect");
    }],
    ["not json", () => new Response("<html>", { status: 200 })],
    ["bad id", () => json({ ...PAYLOAD, id: "bad id!" })],
    ["bad render", () => json({ ...PAYLOAD, render: "" })],
    ["bad variant", () => json({ ...PAYLOAD, variant_id: "no/slash" })],
    ["no messages", () => json({ ...PAYLOAD, messages: [] })],
    ["blank messages", () => json({ ...PAYLOAD, messages: ["  ", "\n"] })],
    ["four messages", () => json({ ...PAYLOAD, messages: ["a", "b", "c", "d"] })],
    ["message over 300", () => json({ ...PAYLOAD, messages: ["x".repeat(301)] })],
    ["five replies", () => json({ ...PAYLOAD, replies: ["a", "b", "c", "d", "e"] })],
    ["reply over 60", () => json({ ...PAYLOAD, replies: ["x".repeat(61)] })],
    ["bad trigger kind", () => json({ ...PAYLOAD, trigger: { kind: "now", value: 1 } })],
    ["no trigger", () => json({ ...PAYLOAD, trigger: undefined })],
    ["oversize body", () => json({ ...PAYLOAD, messages: ["ok"], pad: "x".repeat(9000) })],
    ["declared oversize", () => json(PAYLOAD, { headers: { "content-length": "9000" } })],
  ];
  it.each(bad)("%s", async (_name, answer) => {
    opener = answer;
    await start();
    expect(chat!.opener).toBeNull();
    expect(document.querySelector("[data-bmai-openers] .b")).toBeNull();
    expect(eventBodies()).toHaveLength(0);
  });

  it("strips control characters, drops empty replies and clamps the trigger", () => {
    const parsed = parseOpener({ ...PAYLOAD, messages: ["Hi\u0007\nthere", " "], replies: ["", "Ok"], trigger: { kind: "scroll", value: 99 } }, "home")!;
    expect(parsed.messages).toEqual(["Hi there"]);
    expect(parsed.quickReplies).toEqual(["Ok"]);
    expect(parsed.trigger).toEqual({ kind: "scroll", value: 60 });
    expect(parseOpener({ ...PAYLOAD, trigger: { kind: "delay", value: -4 } }, "home")!.trigger.value).toBe(0);
    expect(parseOpener({ ...PAYLOAD, variant_id: undefined, replies: undefined }, "home")).toMatchObject({ variantId: null, quickReplies: [] });
  });
});

describe("showing the opener", () => {
  it("draws bubbles, chips and the badge, and reports shown once with the variant", async () => {
    await start();
    expect(chat!.opener).toMatchObject({ id: "op1", render: "r1", variantId: "v1", screen: "home" });
    expect(bubbles()).toEqual(["Hi there", "Need a hand?"]);
    expect(chips().map((c) => c.textContent)).toEqual(["Yes please", "No thanks"]);
    expect(badge().textContent).toBe("2");
    expect(eventBodies()).toEqual([{ a: "acme", id: "op1", render: "r1", variant_id: "v1", s: "sdk_web", p: "screen:home", e: "shown" }]);
    const post = calls.find((c) => c.url.pathname === "/api/openers/v1/event")!;
    expect(post.init).toMatchObject({ method: "POST", credentials: "omit", redirect: "error", headers: { "Content-Type": "text/plain" } });
    expect(chat!.reportOpener("shown")).toBe(false);
    expect(eventBodies()).toHaveLength(1);
  });

  it("omits variant_id and v when there is none, and includes v when known", async () => {
    opener = () => json({ ...PAYLOAD, variant_id: undefined });
    await start();
    expect(eventBodies()[0]).not.toHaveProperty("variant_id");
    expect(eventBodies()[0]).not.toHaveProperty("v");
    cleanup(chat);
    calls.length = 0;
    localStorage.setItem("bm_v:acme", TOKEN);
    await start();
    expect(eventBodies()[0]).toMatchObject({ v: TOKEN });
  });

  it("renders text only (no markup injection)", async () => {
    opener = () => json({ ...PAYLOAD, messages: ["<img src=x onerror=alert(1)>"] });
    await start();
    expect(document.querySelector("[data-bmai-openers] img")).toBeNull();
    expect(bubbles()).toEqual(["<img src=x onerror=alert(1)>"]);
  });

  it("onOpener is called at once and on every change; the unsubscribe works", async () => {
    chat = make({ assistant: "acme", openers: true });
    const seen: Array<BusymateOpener | null> = [];
    const off = chat.onOpener((o) => seen.push(o));
    expect(seen).toEqual([null]);
    chat.mount();
    fakeFrame();
    chat.setScreen("home");
    await settle();
    expect(seen.map((o) => o?.id ?? null)).toEqual([null, "op1"]);
    off();
    chat.setScreen("other");
    await settle();
    expect(seen).toHaveLength(2);
  });

  it("delay: waits the seconds on that screen, and a screen change cancels it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    opener = () => json({ ...PAYLOAD, trigger: { kind: "delay", value: 5 } });
    await start();
    expect(chat!.opener).toBeNull();
    await vi.advanceTimersByTimeAsync(4900);
    expect(chat!.opener).toBeNull();
    chat!.setScreen("pricing");
    await settle();
    await vi.advanceTimersByTimeAsync(6000);
    // the second screen got its own 5 s timer and fired; the first never did
    expect(chat!.opener?.screen).toBe("pricing");
    expect(eventBodies().filter((b) => b.e === "shown").map((b) => b.p)).toEqual(["screen:pricing"]);
  });

  it("scroll: a passive listener, shows at the depth", async () => {
    const add = vi.spyOn(window, "addEventListener");
    opener = () => json({ ...PAYLOAD, trigger: { kind: "scroll", value: 50 } });
    Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: 3000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 1000 });
    Object.defineProperty(window, "scrollY", { configurable: true, writable: true, value: 0 });
    await start();
    expect(chat!.opener).toBeNull();
    expect(add.mock.calls.find(([name]) => name === "scroll")![2]).toEqual({ passive: true });
    (window as unknown as { scrollY: number }).scrollY = 500;
    window.dispatchEvent(new Event("scroll"));
    expect(chat!.opener).toBeNull();
    (window as unknown as { scrollY: number }).scrollY = 1000;
    window.dispatchEvent(new Event("scroll"));
    expect(chat!.opener?.id).toBe("op1");
    Reflect.deleteProperty(document.documentElement, "scrollHeight");
    Reflect.deleteProperty(window, "scrollY");
  });

  it("exit: shows when the pointer leaves through the top, not before", async () => {
    opener = () => json({ ...PAYLOAD, trigger: { kind: "exit", value: 0 } });
    await start();
    expect(chat!.opener).toBeNull();
    const side = new MouseEvent("mouseleave", { clientY: 300 });
    document.documentElement.dispatchEvent(side);
    expect(chat!.opener).toBeNull();
    document.documentElement.dispatchEvent(new MouseEvent("mouseleave", { clientY: -1 }));
    expect(chat!.opener?.id).toBe("op1");
  });

  it("hides an opener that was not opened when the screen changes", async () => {
    await start();
    expect(bubbles()).toHaveLength(2);
    opener = () => new Response(null, { status: 204 });
    chat!.setScreen("pricing");
    expect(chat!.opener).toBeNull();
    expect(bubbles()).toHaveLength(0);
    expect(badge().hidden).toBe(true);
  });

  it("an empty screen key means no opener", async () => {
    await start();
    chat!.setScreen("");
    expect(chat!.opener).toBeNull();
    chat!.setScreen(null);
    await settle();
    expect(getCalls()).toHaveLength(1);
  });
});

describe("caps", () => {
  it("one opener per visit: a second screen's opener is not shown", async () => {
    await start();
    expect(chat!.opener?.id).toBe("op1");
    opener = () => json({ ...PAYLOAD, id: "op2" });
    chat!.setScreen("pricing");
    await settle();
    expect(chat!.opener).toBeNull();
    expect(eventBodies().filter((b) => b.e === "shown")).toHaveLength(1);
  });

  it("perVisit can be raised; perWeek stops the next one and survives a reload", async () => {
    await start({ assistant: "acme", openers: { caps: { perVisit: 9, perWeek: 2 } } }, null);
    for (const [i, screen] of ["a", "b", "c"].entries()) {
      opener = () => json({ ...PAYLOAD, id: "op" + i });
      chat!.setScreen(screen);
      await settle();
    }
    expect(eventBodies().filter((b) => b.e === "shown").map((b) => b.id)).toEqual(["op0", "op1"]);
    // a new page load: the week count is persisted, the per-visit count follows the tab session
    reload();
    localStorage.setItem("bm_openers:acme", JSON.stringify({ shown: [Date.now(), Date.now()], dismissed: 0 }));
    await start({ assistant: "acme", openers: { caps: { perVisit: 9, perWeek: 2 } } });
    expect(chat!.opener).toBeNull();
  });

  it("a dismiss starts a quiet period that survives a reload; quietDaysAfterDismiss 0 turns it off", async () => {
    await start();
    expect(chat!.reportOpener("dismissed")).toBe(true);
    reload();
    await start({ assistant: "acme", openers: { caps: { perVisit: 9 } } });
    expect(chat!.opener).toBeNull();
    reload();
    await start({ assistant: "acme", openers: { caps: { perVisit: 9, quietDaysAfterDismiss: 0 } } });
    expect(chat!.opener?.id).toBe("op1");
  });

  it("perVisit 0 never shows", async () => {
    await start({ assistant: "acme", openers: { caps: { perVisit: 0 } } });
    expect(chat!.opener).toBeNull();
  });
});

describe("a follow-up wins", () => {
  it("holds the opener while something is unread, keeps it, and shows it when unread clears", async () => {
    chat = make({ assistant: "acme", openers: true });
    chat.mount();
    const frame = fakeFrame();
    await settle();
    frame.say({ type: "support.chat.v1.unread", n: 2, t: "Following up" });
    chat.setScreen("home");
    await settle();
    expect(getCalls()).toHaveLength(1);
    expect(chat.opener).toBeNull();
    expect(eventBodies()).toHaveLength(0);
    frame.say({ type: "support.chat.v1.unread", n: 0 });
    expect(chat.opener?.id).toBe("op1");
    await settle();
    expect(eventBodies().map((b) => b.e)).toEqual(["shown"]);
  });
});

describe("the badge", () => {
  it("is max(unread, opener messages); a dismiss removes the bubbles but keeps the badge until the chat opens", async () => {
    const frame = await start();
    expect(badge().textContent).toBe("2");
    expect(chat!.reportOpener("dismissed")).toBe(true);
    expect(bubbles()).toHaveLength(0);
    expect(badge().textContent).toBe("2");
    expect(eventBodies().map((b) => b.e)).toEqual(["shown", "dismissed"]);
    expect(chat!.reportOpener("dismissed")).toBe(false);
    frame.say({ type: "support.chat.v1.unread", n: 5 });
    expect(badge().textContent).toBe("5");
    chat!.open();
    expect(badge().hidden).toBe(true);
  });
});

describe("opening the chat from the opener", () => {
  it("a bubble tap reports tapped and sends the seed without reloading the frame", async () => {
    const frame = await start();
    (document.querySelector("[data-bmai-openers] .b") as HTMLElement).click();
    expect(eventBodies().map((b) => b.e)).toEqual(["shown", "tapped"]);
    expect(chat!.isOpen()).toBe(true);
    const src = new URL(document.querySelector("iframe")!.src);
    expect(src.searchParams.has("opener")).toBe(false);
    expect(frame.sent("busymate.ai.v1.opener")[0]).toMatchObject({ id: "op1", variant: "v1", render: "r1", reply: -1, p: "screen:home" });
    expect(src.searchParams.get("channel")).toBe("embed");
    expect(chat!.opener).toBeNull();
    expect(bubbles()).toHaveLength(0);
    // consumed once: the next frame URL is plain
    chat!.unmount();
    chat!.mount();
    expect(chat!.frameUrl()).not.toContain("opener=");
  });

  it("a quick reply reports a tap and seeds the selected index for server-side reply recording", async () => {
    const frame = await start();
    chips()[1]!.click();
    expect(eventBodies().map((b) => b.e)).toEqual(["shown", "tapped"]);
    const src = new URL(document.querySelector("iframe")!.src);
    expect(src.searchParams.has("opener")).toBe(false);
    expect(frame.sent("busymate.ai.v1.opener")[0]).toMatchObject({ reply: 1 });
    expect(eventBodies()[1]).toMatchObject({ e: "tapped", i: 1 });
    expect(chat!.isOpen()).toBe(true);
  });

  it("opening the launcher seeds the visible opener and records a tap", async () => {
    const frame = await start();
    (document.querySelector("[data-bmai-web] > button") as HTMLElement).click();
    expect(chat!.opener).toBeNull();
    expect(eventBodies().map((b) => b.e)).toEqual(["shown", "tapped"]);
    expect(frame.sent("busymate.ai.v1.opener")).toContainEqual(expect.objectContaining({ id: "op1", reply: -1 }));
    expect(badge().hidden).toBe(true);
  });

  it("a conversation that is already live is not reloaded", async () => {
    const frame = await start();
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "anonymous" });
    const before = document.querySelector("iframe")!.src;
    chips()[0]!.click();
    expect(document.querySelector("iframe")!.src).toBe(before);
    expect(frame.sent("busymate.ai.v1.opener")[0]).toMatchObject({ reply: 0 });
    frame.say({ type: "busymate.ai.v1.ready" });
    expect(frame.sent("busymate.ai.v1.opener")).toHaveLength(2);
    expect(eventBodies().map((b) => b.e)).toEqual(["shown", "tapped"]);
  });
});

describe("your own UI", () => {
  it("ui:false draws nothing; you report shown, and a reply index must exist", async () => {
    const frame = await start({ assistant: "acme", openers: { ui: false } });
    expect(chat!.opener?.id).toBe("op1");
    expect(document.querySelector("[data-bmai-openers]")).toBeNull();
    expect(eventBodies()).toHaveLength(0);
    expect(chat!.reportOpener("shown")).toBe(true);
    expect(chat!.reportOpener("replied", 9)).toBe(false);
    expect(chat!.reportOpener("replied")).toBe(false);
    expect(chat!.reportOpener("replied", 0)).toBe(true);
    expect(eventBodies().map((b) => b.e)).toEqual(["shown", "tapped"]);
    expect(frame.sent("busymate.ai.v1.opener")[0]).toMatchObject({ reply: 0 });
  });

  it("panel mode keeps the engine but draws no launcher UI", async () => {
    await start({ assistant: "acme", mode: "panel", openers: true });
    expect(chat!.opener?.id).toBe("op1");
    expect(document.querySelector("[data-bmai-openers]")).toBeNull();
  });
});

describe("etag cache", () => {
  it("does not reuse a prior visit etag when targeting count changes", async () => {
    await start({ assistant: "acme", openers: { caps: { perVisit: 9 } } });
    expect(chat!.opener?.id).toBe("op1");
    opener = () => new Response(null, { status: 204 });
    chat!.setScreen("pricing");
    await settle();
    opener = () => new Response(null, { status: 304 });
    chat!.setScreen("home");
    await settle();
    const revisit = getCalls()[2]!;
    expect(revisit.url.searchParams.get("p")).toBe("screen:home");
    expect(revisit.init?.headers).toEqual({});
    expect(chat!.opener).toBeNull();
  });
});

describe("cleanup", () => {
  it("unmount removes the UI and stops a pending timer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    opener = () => json({ ...PAYLOAD, trigger: { kind: "delay", value: 5 } });
    await start();
    chat!.unmount();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(chat!.opener).toBeNull();
    expect(document.querySelector("[data-bmai-openers]")).toBeNull();
    expect(eventBodies()).toHaveLength(0);
  });
});

 describe("Console settings", () => {
  it("honours server caps rather than the SDK defaults", async () => {
    opener = () => json({ ...PAYLOAD, caps: { per_visit: 0, per_week: 3, quiet_days: 7 } });
    await start();
    expect(chat!.opener).toBeNull();
    expect(eventBodies()).toEqual([]);
  });
  it("propagates testing mode to the request, analytics and seed", async () => {
    opener = () => json({ ...PAYLOAD, test: true });
    const frame = await start({ assistant: "acme", openers: { testing: true } });
    expect(getCalls()[0]!.url.searchParams.get("x")).toBe("1");
    chips()[0]!.click();
    expect(eventBodies().every((body) => body.x === 1)).toBe(true);
    expect(frame.sent("busymate.ai.v1.opener")[0]).toMatchObject({ x: 1 });
    expect(frame.posts.filter(([m]) => m.type === "busymate.ai.v1.opener").every(([, origin]) => origin === ORIGIN)).toBe(true);
  });
});


describe("repeat screen targeting", () => {
  it("counts actual screen transitions without counting refresh or duplicate setters", async () => {
    opener = () => new Response(null, { status: 204 });
    await start(undefined, "Plans");
    expect(getCalls().at(-1)!.url.searchParams.get("n")).toBe("1");
    chat!.setScreen("Plans");
    await chat!.refreshUnread(); await settle();
    expect(getCalls()).toHaveLength(1);
    chat!.setScreen("Home"); await settle();
    chat!.setScreen("Plans"); await settle();
    expect(getCalls().at(-1)!.url.searchParams.get("n")).toBe("2");
  });
});


describe("holdout attribution", () => {
  it("records held without showing and retries control attribution on ready", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const variant = "22222222-2222-4222-8222-222222222222";
    opener = () => new Response(null, { status: 204, headers: { "x-opener-holdout": id + "." + variant } });
    const frame = await start();
    expect(bubbles()).toEqual([]);
    expect(chat!.opener).toBeNull();
    expect(eventBodies()).toEqual([expect.objectContaining({ e: "held", id, variant_id: variant })]);
    expect(eventBodies()[0]).not.toHaveProperty("render");
    expect(frame.sent("busymate.ai.v1.opener")).toContainEqual(expect.objectContaining({ type: "busymate.ai.v1.opener", id, variant, held: 1 }));
  });
});


describe("private visitor boundary", () => {
  it("clears visible and delayed personal text when identity changes", async () => {
    opener = () => json({ ...PAYLOAD, private: true }, { headers: { "cache-control": "private, no-store", etag: '"personal"' } });
    const frame = await start({ assistant: "acme", openers: { caps: { perVisit: 9 } } });
    expect(chat!.opener?.id).toBe("op1");
    frame.say({ type: "support.chat.v1.identity", v: TOKEN });
    await settle();
    expect(chat!.opener).toBeNull();
    chat!.setScreen("home");
    await settle();
    expect(getCalls().at(-1)?.init?.headers).toEqual({});
  });

  it.each(["body", "header"])("does not revalidate private %s answers", async (mode) => {
    opener = () => json({ ...PAYLOAD, private: mode === "body" }, { headers: { etag: '"personal"', ...(mode === "header" ? { "cache-control": "private, no-store" } : {}) } });
    await start({ assistant: "acme", openers: { caps: { perVisit: 9 } } });
    chat!.setScreen("elsewhere");
    await settle();
    // Hold the targeting count equal to exercise cache reuse independently of visits.
    sessionStorage.setItem("bm_opener_screen:acme:screen:home", "0");
    opener = () => new Response(null, { status: 304 });
    chat!.setScreen("home");
    await settle();
    expect(getCalls().at(-1)?.init?.headers).toEqual({});
    expect(chat!.opener).toBeNull();
  });

  it("sign-out cancels a private request even when fetch ignores abort", async () => {
    const { createOpenersEngine } = await import("../src/openers.js");
    let resolve!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(r => { resolve = r; })));
    let token: string | null = TOKEN;
    const changed = vi.fn();
    const engine = createOpenersEngine({ assistant: "acme", origin: ORIGIN, sdkVersion: "0.4.0", caps: undefined, locale: () => "en", returning: () => true, token: () => token, held: () => false, changed, openChat: () => {} });
    engine.setScreen("Plans");
    token = null;
    engine.identityChanged();
    resolve(json({ ...PAYLOAD, private: true }));
    await flush(30);
    expect(engine.current).toBeNull();
    expect(changed.mock.calls.every(([value]) => value === null)).toBe(true);
    engine.dispose();
  });
});


it("accepts the Console boundary of three300-character messages and four60-character replies", () => {
  const answer = parseOpener({ ...PAYLOAD, messages: Array(3).fill("x".repeat(300)), replies: Array(4).fill("r".repeat(60)) }, "Plans");
  expect(answer?.messages).toHaveLength(3);
  expect(answer?.quickReplies).toHaveLength(4);
});


it("custom UI tapped reply index seeds the selected reply and never reports replied", async () => {
  const frame = await start({ assistant: "acme", openers: { ui: false } });
  chat!.reportOpener("shown");
  expect(chat!.reportOpener("tapped", 99)).toBe(false);
  chat!.reportOpener("tapped", 1);
  frame.say({ type: "busymate.ai.v1.ready" });
  await settle();
  expect(eventBodies().some(event => event.e === "replied")).toBe(false);
  expect(eventBodies().find(event => event.e === "tapped")?.i).toBe(1);
  expect(frame.sent("busymate.ai.v1.opener").at(-1)?.reply).toBe(1);
});


it("clears private text immediately when the host announces an account change", async () => {
  opener = () => json({ ...PAYLOAD, private: true });
  await start();
  expect(chat!.opener?.id).toBe("op1");
  void chat!.identityChanged();
  expect(chat!.opener).toBeNull();
  await settle();
  expect(bubbles()).toEqual([]);
});


it("retries a pending reply when the lazy opener listener becomes ready after generic frame ready", async () => {
  const frame = await start();
  frame.say({ type: "busymate.ai.v1.ready" });
  chips()[0]!.click();
  const before = frame.sent("busymate.ai.v1.opener").length;
  const originalUrl = frame.iframe.src;
  frame.say({ type: "busymate.ai.v1.opener.ready" }, { origin: "https://other.example" });
  frame.say({ type: "busymate.ai.v1.opener.ready" }, { source: window });
  expect(frame.sent("busymate.ai.v1.opener")).toHaveLength(before);
  frame.say({ type: "busymate.ai.v1.opener.ready" });
  expect(frame.sent("busymate.ai.v1.opener")).toHaveLength(before + 1);
  expect(frame.sent("busymate.ai.v1.opener").at(-1)).toMatchObject({ id: "op1", variant: "v1", reply: 0, p: "screen:home" });
  expect(frame.iframe.src).toBe(originalUrl);
  expect(eventBodies().map(event => event.e)).toEqual(["shown", "tapped"]);
  void chat!.identityChanged();
  await settle();
  frame.say({ type: "busymate.ai.v1.opener.ready" });
  expect(frame.sent("busymate.ai.v1.opener")).toHaveLength(before + 1);
});


it("does not replay a pending seed after the frame rotates an existing visitor token", async () => {
  localStorage.setItem(visitorKey("acme"), TOKEN);
  const frame = await start();
  chips()[0]!.click();
  const sent = frame.sent("busymate.ai.v1.opener").length;
  frame.say({ type: "support.chat.v1.identity", v: "bv1.CCCCCCCCCCCCCCCC.DDDDDDDDDDDDDDDD" });
  await settle();
  frame.say({ type: "busymate.ai.v1.opener.ready" });
  expect(frame.sent("busymate.ai.v1.opener")).toHaveLength(sent);
});


it("keeps a first-visit seed while the frame issues its initial visitor token", async () => {
  const frame = await start();
  chips()[0]!.click();
  const sent = frame.sent("busymate.ai.v1.opener").length;
  frame.say({ type: "support.chat.v1.identity", v: TOKEN });
  await settle();
  frame.say({ type: "busymate.ai.v1.opener.ready" });
  expect(frame.sent("busymate.ai.v1.opener")).toHaveLength(sent + 1);
  expect(frame.sent("busymate.ai.v1.opener").at(-1)?.reply).toBe(0);
  frame.say({ type: "support.chat.v1.identity", v: "bv1.CCCCCCCCCCCCCCCC.DDDDDDDDDDDDDDDD" });
  await settle();
  frame.say({ type: "busymate.ai.v1.opener.ready" });
  expect(frame.sent("busymate.ai.v1.opener")).toHaveLength(sent + 1);
});

describe("one opener per page (busymate-ai-src#7676)", () => {
  /** What the hosted embed loader (`/embed/v1.js`) adds to the page: its launcher layer. */
  function embedWidget(): HTMLElement {
    const layer = document.createElement("div");
    layer.setAttribute("data-support-chat", "acme");
    layer.appendChild(document.createElement("button"));
    return document.body.appendChild(layer);
  }

  it("with the embed widget already on the page: no request, no bubbles, no badge, no event", async () => {
    embedWidget();
    await start();
    expect(getCalls()).toHaveLength(0);
    expect(chat!.opener).toBeNull();
    expect(document.querySelector("[data-bmai-openers]")).toBeNull();
    expect(badge().hidden).toBe(true);
    expect(eventBodies()).toHaveLength(0);
  });

  it("the embed widget arrives before the trigger fires: the opener is held, never counted", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    opener = () => json({ ...PAYLOAD, trigger: { kind: "delay", value: 5 } });
    await start();
    embedWidget();
    await vi.advanceTimersByTimeAsync(6_000);
    await settle();
    expect(chat!.opener).toBeNull();
    expect(document.querySelector("[data-bmai-openers] .b")).toBeNull();
    expect(eventBodies()).toHaveLength(0);
  });

  it("the embed widget arrives while the opener shows: the SDK's stack steps aside without an event", async () => {
    await start();
    expect(bubbles()).toHaveLength(2);
    embedWidget();
    await flush(5);
    expect(chat!.opener).toBeNull();
    expect(bubbles()).toHaveLength(0);
    expect(document.querySelectorAll("[data-bmai-openers] button")).toHaveLength(0);
    expect(badge().hidden).toBe(true);
    expect(eventBodies().map((b) => b.e)).toEqual(["shown"]);
  });

  const launcher = () => document.querySelector("[data-bmai-web] > button") as HTMLButtonElement;

  it("one launcher: the SDK's own is not drawn while the embed widget is on the page, even with openers off", async () => {
    embedWidget();
    await start({ assistant: "acme", openers: false });
    expect(launcher().hidden).toBe(true);
    expect(getCalls()).toHaveLength(0);
  });

  it("the launcher yields when the widget arrives later and comes back when it goes", async () => {
    await start({ assistant: "acme", openers: false });
    expect(launcher().hidden).toBe(false);
    const widget = embedWidget();
    await flush(5);
    expect(launcher().hidden).toBe(true);
    widget.remove();
    await flush(5);
    expect(launcher().hidden).toBe(false);
  });

  it("open() and toggle() open the embed widget's chat; without its API the SDK's own panel opens", async () => {
    embedWidget();
    await start();
    const api = { open: vi.fn(), toggle: vi.fn() };
    vi.stubGlobal("BusymateAI", api);
    chat!.open();
    chat!.toggle();
    expect(api.open).toHaveBeenCalledTimes(1);
    expect(api.toggle).toHaveBeenCalledTimes(1);
    expect(chat!.isOpen()).toBe(false);
    vi.stubGlobal("BusymateAI", undefined);
    chat!.open();
    expect(chat!.isOpen()).toBe(true);
  });

  it("ask() goes to the embed widget's chat with the same text and options; without its API the SDK's own panel asks", async () => {
    embedWidget();
    await start();
    const api = { ask: vi.fn() };
    vi.stubGlobal("BusymateAI", api);
    expect(chat!.ask("Where is my order?")).toBe(true);
    expect(chat!.ask("Draft only", { submit: false })).toBe(true);
    expect(api.ask.mock.calls).toEqual([["Where is my order?"], ["Draft only", { submit: false }]]);
    expect(chat!.isOpen()).toBe(false);
    // Empty text is refused as ever, and never reaches the widget.
    expect(chat!.ask("  ")).toBe(false);
    expect(api.ask).toHaveBeenCalledTimes(2);
    vi.stubGlobal("BusymateAI", {});
    expect(chat!.ask("Where is my order?")).toBe(true);
    expect(chat!.isOpen()).toBe(true);
  });

  it("without the embed widget ask() is the SDK's own", async () => {
    await start({ assistant: "acme", openers: false });
    const api = { ask: vi.fn() };
    vi.stubGlobal("BusymateAI", api);
    expect(chat!.ask("Hello")).toBe(true);
    expect(api.ask).not.toHaveBeenCalled();
    expect(chat!.isOpen()).toBe(true);
  });

  it("without the embed widget open() is the SDK's own, whatever window.BusymateAI is", async () => {
    await start({ assistant: "acme", openers: false });
    const api = { open: vi.fn() };
    vi.stubGlobal("BusymateAI", api);
    chat!.open();
    expect(api.open).not.toHaveBeenCalled();
    expect(chat!.isOpen()).toBe(true);
  });

  it("draws one stack in the embed's order: one dismiss, the bubbles, then the chips; never a second box", async () => {
    await start();
    const boxes = document.querySelectorAll("[data-bmai-openers]");
    expect(boxes).toHaveLength(1);
    // A span: the chat stylesheet sizes every div child of the layer as the panel.
    expect(boxes[0]!.tagName).toBe("SPAN");
    expect([...boxes[0]!.children].map((e) => e.className)).toEqual(["x", "b", "b", "r"]);
    expect(document.querySelectorAll("[data-bmai-openers] .x")).toHaveLength(1);
    chat!.setScreen("pricing");
    await settle();
    expect(document.querySelectorAll("[data-bmai-openers]")).toHaveLength(1);
  });

  it("the dismiss, the bubbles and the stacked chips share the launcher's edge (right; left for a left launcher)", async () => {
    const { openerStyles } = await import("../src/openers-ui.js");
    const css = openerStyles("s1");
    // The box sits 20px past the layer's edge with 20px of padding: its content edge is the launcher's edge.
    expect(css).toContain("right:-20px;display:flex;flex-direction:column;align-items:flex-end");
    // The padding is the shadows' full reach (20px blur, 6px down), and the bubbles still end 12px over the launcher.
    expect(css).toContain("bottom:calc(100% - 14px)");
    expect(css).toContain("padding:14px 20px 26px");
    // Owner 2026-12-03: one elevation (ring + contact + ambient), the hosted embed's value, on every bubble and chip.
    expect(css).toContain("background:#fff;box-shadow:0 0 0 1px #0002,0 1px 2px #0002,0 6px 20px #0002;");
    expect(css).toContain('[data-side=left] [data-bmai-openers]{right:auto;left:-20px;align-items:flex-start}');
    // The box takes no clicks from the page, and every button takes its own back after `all:unset` (which inherits none).
    expect(css).toMatch(/\[data-bmai-openers\]\{[^}]*pointer-events:none/);
    expect(css).toMatch(/\[data-bmai-openers\] button\{all:unset;pointer-events:auto;/);
    // One chip per line, on the same edge as the box's other children.
    expect(css).toContain(".r{display:flex;flex-direction:column;align-items:inherit;gap:6px}");
  });

  it("a phone shows the first bubble only (the badge still counts them all)", async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { value: 430, configurable: true });
    try {
      await start();
      expect(bubbles()).toEqual(["Hi there"]);
      expect(chips()).toHaveLength(2);
      expect(badge().textContent).toBe("2");
    } finally {
      Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
    }
  });
});
