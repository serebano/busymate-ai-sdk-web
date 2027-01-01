import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBusymateChat, type BusymateChat, type BusymateIdentity } from "../src/index.js";
import { OPERATOR_TOKEN_MAX } from "../src/wire.js";
import { ORIGIN, cleanup, fakeFrame, flush, type FakeFrame } from "./fakeFrame.js";

const IDENTITY = "busymate.ai.v1.identity";
const ask = { type: "busymate.ai.v1.identity_request", v: 1, reason: "launch" };
const ready = (visitorKind: string) => ({ type: "busymate.ai.v1.ready", visitorKind });
const FP = "op-secret-7f3a9c";
const ada: BusymateIdentity = { token: "jwt-ada", nonce: "n-ada", fpToken: FP };
const adaPlain: BusymateIdentity = { token: "jwt-ada", nonce: "n-ada" };

let chat: BusymateChat | null = null;
/** Everything the SDK says out loud: events, link status and console lines. */
let said: unknown[] = [];

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ frameable: true }), { status: 200 })));
  said = [];
  for (const level of ["log", "info", "warn", "error", "debug", "trace"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String)));
  }
});

afterEach(() => {
  cleanup(chat);
  chat = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function watch(c: BusymateChat): void {
  for (const name of ["ready", "open", "close", "navigate", "signInRequest", "sessionEnded", "linkStatus", "message", "error"] as const) {
    c.on(name, (event) => said.push(event));
  }
  c.onLinkStatus((status) => said.push(status));
}

/** A chat that is listening, mounted after `before`. */
function start(before?: (c: BusymateChat) => void, options: Partial<Parameters<typeof createBusymateChat>[0]> = {}): FakeFrame {
  chat = createBusymateChat({ assistant: "acme", ...options });
  watch(chat);
  before?.(chat);
  chat.mount();
  return fakeFrame();
}

/** The token is nowhere but in posts to the exact chat origin. */
function expectConfined(frame: FakeFrame): void {
  for (const [message, targetOrigin] of frame.posts) {
    expect(targetOrigin).toBe(ORIGIN);
    if (message.type !== IDENTITY) expect(JSON.stringify(message)).not.toContain(FP);
  }
  expect(JSON.stringify(said)).not.toContain(FP);
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain(FP);
  expect([frame.iframe.src, frame.iframe.outerHTML, chat!.frameUrl(), location.href, document.cookie].join(" ")).not.toContain(FP);
}

describe("operator token (fpToken)", () => {
  it("identify() before mount keeps it off the URL and answers the chat's ask by message", async () => {
    const frame = start((c) => c.identify(ada));
    expect(frame.iframe.src).not.toContain("jwt-ada");
    expect(frame.sent(IDENTITY)).toHaveLength(0);
    frame.say(ask);
    await flush();
    expect(frame.sent(IDENTITY)).toEqual([{ type: IDENTITY, token: "jwt-ada", nonce: "n-ada", fpToken: FP, hc: "web-configure" }]);
    frame.say(ready("identified"));
    expect(chat!.linkStatus.state).toBe("linked");
    expect(frame.sent(IDENTITY)).toHaveLength(1);
    expectConfined(frame);
  });

  it("a held identity the chat never asks for is offered when it is ready", () => {
    const frame = start((c) => c.identify(ada));
    frame.say(ready("anonymous"));
    expect(frame.sent(IDENTITY)).toMatchObject([{ token: "jwt-ada", fpToken: FP }]);
    expectConfined(frame);
  });

  it("without fpToken the identity still rides the fragment at launch", () => {
    const frame = start((c) => c.identify(adaPlain));
    expect(frame.iframe.src).toContain("bmai_token=jwt-ada");
  });

  it("is never posted to, or taken from an ask by, another origin or window", async () => {
    const frame = start((c) => c.identify(ada));
    frame.say(ask, { origin: "https://evil.example.com" });
    frame.say(ready("anonymous"), { source: {} });
    await flush();
    expect(frame.sent(IDENTITY)).toHaveLength(0);
    expectConfined(frame);
  });

  it.each([
    ["too long", "x".repeat(OPERATOR_TOKEN_MAX + 1)],
    ["empty", ""],
    ["a number", 42],
    ["an object", { fp: FP }],
  ])("%s is dropped and the sign-in still works", async (_name, fpToken) => {
    const frame = start(undefined, { getIdentity: async ({ nonce }) => ({ token: "jwt-ada", nonce, fpToken: fpToken as string }) });
    frame.say(ask);
    await vi.waitFor(() => expect(frame.sent(IDENTITY)).toHaveLength(1));
    expect(frame.sent(IDENTITY)[0]).not.toHaveProperty("fpToken");
    frame.say(ready("identified"));
    expect(chat!.linkStatus.state).toBe("linked");
  });

  it("the longest allowed value is sent", () => {
    const frame = start();
    frame.say(ready("anonymous"));
    chat!.identify({ ...adaPlain, fpToken: "x".repeat(OPERATOR_TOKEN_MAX) });
    expect(String(frame.sent(IDENTITY)[0]!.fpToken)).toHaveLength(OPERATOR_TOKEN_MAX);
  });

  it("only token, nonce and fpToken are ever posted", () => {
    const frame = start();
    frame.say(ready("anonymous"));
    chat!.identify({ ...ada, extra: "leak" } as BusymateIdentity);
    expect(Object.keys(frame.sent(IDENTITY)[0]!).sort()).toEqual(["fpToken", "hc", "nonce", "token", "type"]);
  });

  it("a second identify() without it clears the first: before mount, before the ask and while queued", async () => {
    for (const when of ["beforeMount", "beforeAsk", "queued"] as const) {
      const frame = start((c) => {
        if (when !== "queued") c.identify(ada);
        if (when === "beforeMount") c.identify(adaPlain);
      });
      if (when === "beforeAsk") chat!.identify(adaPlain);
      if (when === "queued") {
        chat!.identify(ada);
        chat!.identify(adaPlain);
      }
      frame.say(ready("anonymous"));
      await flush();
      expect(JSON.stringify(frame.posts), when).not.toContain(FP);
      // Before mount, the plain identity went on the fragment instead of by message.
      expect(frame.sent(IDENTITY), when).toHaveLength(when === "beforeMount" ? 0 : 1);
      cleanup(chat);
    }
  });

  it("a queued identity carries the newest fpToken", () => {
    const frame = start();
    chat!.identify(ada);
    chat!.identify({ ...adaPlain, fpToken: "newer" });
    frame.say(ready("anonymous"));
    expect(frame.sent(IDENTITY)).toMatchObject([{ fpToken: "newer" }]);
    expect(frame.sent(IDENTITY)).toHaveLength(1);
  });

  it.each([
    ["signedOut()", (c: BusymateChat) => void c.signedOut()],
    ["setUser(null)", (c: BusymateChat) => void c.setUser(null)],
    ["switchAccount(null)", (c: BusymateChat) => void c.switchAccount(null)],
    ["switchAccount(next)", (c: BusymateChat) => void c.switchAccount({ token: "jwt-bob", nonce: "n-bob" })],
  ])("%s removes it, held or queued", async (_name, leave) => {
    for (const held of [true, false]) {
      const frame = start((c) => {
        if (held) c.identify(ada);
      });
      if (!held) chat!.identify(ada);
      leave(chat!);
      frame.say(ask);
      frame.say(ready("anonymous"));
      await flush();
      expect(JSON.stringify(frame.posts)).not.toContain(FP);
      cleanup(chat);
    }
  });

  it("a switch after it was delivered sends the next person without it", async () => {
    const frame = start((c) => c.identify(ada));
    frame.say(ask);
    await flush();
    frame.say(ready("identified"));
    await chat!.switchAccount({ token: "jwt-bob", nonce: "n-bob" });
    expect(frame.sent(IDENTITY)).toHaveLength(2);
    expect(frame.sent(IDENTITY)[1]).toEqual({ type: IDENTITY, token: "jwt-bob", nonce: "n-bob", hc: "web-configure" });
  });

  it("a failing provider that holds it leaks nothing", async () => {
    const frame = start(undefined, { getIdentity: async () => ({ fpToken: FP }) as never });
    frame.say(ask);
    await vi.waitFor(() => expect(chat!.linkStatus.reason).toBe("invalid_identity"));
    expect(frame.sent(IDENTITY)).toHaveLength(0);
    expectConfined(frame);
  });
});
