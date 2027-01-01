import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBusymateChat, IdentityError, type BusymateChat, type IdentityRequest, type LinkStatus } from "../src/index.js";
import { VERIFY_GRACE_MS } from "../src/identity.js";
import { cleanup, fakeFrame, flush } from "./fakeFrame.js";

let chat: BusymateChat | null = null;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ frameable: true }), { status: 200 })));
});

afterEach(() => {
  cleanup(chat);
  chat = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  history.replaceState(null, "", "/products/42");
});

function statuses(c: BusymateChat): LinkStatus[] {
  const list: LinkStatus[] = [];
  c.onLinkStatus((s) => list.push(s));
  return list;
}

const ask = { type: "busymate.ai.v1.identity_request", v: 1, reason: "launch" };

describe("answering the chat's identity ask", () => {
  it("mints through the provider with a fresh nonce and answers with the token", async () => {
    const getIdentity = vi.fn(async ({ nonce }: IdentityRequest) => ({ token: "jwt-1", nonce }));
    chat = createBusymateChat({ assistant: "acme", getIdentity });
    const seen = statuses(chat);
    chat.mount();
    const frame = fakeFrame();
    frame.say({ ...ask, deadlineAt: Date.now() + 2_000 });
    await vi.waitFor(() => expect(frame.sent("busymate.ai.v1.identity")).toHaveLength(1));
    const [request] = getIdentity.mock.calls[0]!;
    expect(request.reason).toBe("launch");
    expect(request.nonce).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(frame.sent("busymate.ai.v1.identity")[0]).toEqual({ type: "busymate.ai.v1.identity", token: "jwt-1", nonce: request.nonce, hc: "web-configure" });
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "identified", displayClaims: { name: "Ada" } });
    expect(seen.map((s) => `${s.state}:${s.reason}`)).toEqual(["unlinked:anonymous", "linking:identity_requested", "linking:identity_offered", "linked:identified"]);
    expect(chat.linkStatus.source).toBe("frame");
  });

  it("signed out (null) answers unavailable not_signed_in", async () => {
    chat = createBusymateChat({ assistant: "acme", getIdentity: async () => null });
    chat.mount();
    const frame = fakeFrame();
    frame.say(ask);
    await vi.waitFor(() => expect(frame.sent("busymate.identity.v1.unavailable")).toHaveLength(1));
    expect(frame.sent("busymate.identity.v1.unavailable")[0]).toMatchObject({ v: 1, reason: "not_signed_in" });
    expect(chat.linkStatus).toMatchObject({ state: "unlinked", reason: "not_signed_in" });
  });

  it("a failed mint answers mint_failed and keeps the chat working", async () => {
    chat = createBusymateChat({ assistant: "acme", getIdentity: async () => { throw new Error("HTTP 500"); } });
    chat.mount();
    const frame = fakeFrame();
    frame.say(ask);
    await vi.waitFor(() => expect(frame.sent("busymate.identity.v1.unavailable")).toHaveLength(1));
    expect(frame.sent("busymate.identity.v1.unavailable")[0]).toMatchObject({ reason: "mint_failed" });
    expect(chat.linkStatus).toMatchObject({ state: "failed", reason: "mint_failed", detail: "HTTP 500" });
  });

  it("a provider error code becomes the reason (nonce_mismatch)", async () => {
    chat = createBusymateChat({ assistant: "acme", getIdentity: async () => { throw new IdentityError("nonce_mismatch"); } });
    chat.mount();
    const frame = fakeFrame();
    frame.say(ask);
    await vi.waitFor(() => expect(chat!.linkStatus.reason).toBe("nonce_mismatch"));
    expect(chat.linkStatus.state).toBe("failed");
  });

  it("a malformed answer is invalid_identity", async () => {
    chat = createBusymateChat({ assistant: "acme", getIdentity: async () => ({ token: "" }) as never });
    chat.mount();
    const frame = fakeFrame();
    frame.say(ask);
    await vi.waitFor(() => expect(chat!.linkStatus.reason).toBe("invalid_identity"));
  });

  it("a slow provider: the chat continues (unsupported) and the late identity upgrades in place", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let resolve!: (v: { token: string; nonce: string }) => void;
    chat = createBusymateChat({ assistant: "acme", getIdentity: () => new Promise((r) => (resolve = r)) });
    chat.mount();
    const frame = fakeFrame();
    frame.say({ ...ask, deadlineAt: Date.now() + 2_000 });
    await flush();
    vi.advanceTimersByTime(1_500);
    expect(frame.sent("busymate.identity.v1.unavailable")[0]).toMatchObject({ reason: "unsupported" });
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "anonymous" });
    resolve({ token: "late-jwt", nonce: "n" });
    await flush(10);
    expect(frame.sent("busymate.ai.v1.identity")[0]).toMatchObject({ token: "late-jwt" });
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "identified" });
    expect(chat.linkStatus).toMatchObject({ state: "linked", reason: "identified" });
  });

  it("an ask before any provider is parked and answered once one is set", async () => {
    chat = createBusymateChat({ assistant: "acme" });
    chat.mount();
    const frame = fakeFrame();
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "anonymous" });
    frame.say(ask);
    expect(chat.linkStatus).toMatchObject({ state: "unlinked", reason: "no_provider" });
    // A guest page answers quickly instead of letting the chat wait out its deadline.
    await vi.waitFor(() => expect(frame.sent("busymate.identity.v1.unavailable")[0]).toMatchObject({ reason: "not_signed_in" }));
    chat.setIdentityProvider(async ({ nonce }) => ({ token: "jwt-2", nonce }));
    await vi.waitFor(() => expect(frame.sent("busymate.ai.v1.identity")).toHaveLength(1));
  });

  it("an offered identity that never verifies is reported not_verified", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    chat = createBusymateChat({ assistant: "acme", getIdentity: async ({ nonce }) => ({ token: "bad-claims", nonce }) });
    chat.mount();
    const frame = fakeFrame();
    frame.say(ask);
    await flush(10);
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "anonymous" });
    expect(chat.linkStatus.state).toBe("linking");
    vi.advanceTimersByTime(VERIFY_GRACE_MS + 1);
    expect(chat.linkStatus).toMatchObject({ state: "failed", reason: "not_verified" });
  });

  it("reason codes from the hosted chat's ack pass through as stable strings", () => {
    chat = createBusymateChat({ assistant: "acme" });
    chat.mount();
    const frame = fakeFrame();
    frame.say({ type: "busymate.identity.v1.ack", v: 1, outcome: "rejected:clock_skew" });
    expect(chat.linkStatus).toMatchObject({ state: "failed", reason: "clock_skew", source: "frame", detail: "rejected:clock_skew" });
    frame.say({ type: "busymate.identity.v1.ack", v: 1, outcome: "identified" });
    expect(chat.linkStatus).toMatchObject({ state: "linked", reason: "identified" });
  });
});

describe("identity from your page", () => {
  it("identify() offers in place once the frame is ready; the same token twice is a no-op", () => {
    chat = createBusymateChat({ assistant: "acme" });
    chat.mount();
    const frame = fakeFrame();
    expect(chat.identify({ token: "t1", nonce: "n1" })).toBe(true);
    expect(chat.identify({ token: "t1", nonce: "n1" })).toBe(true);
    expect(chat.identify({ token: "", nonce: "" } as never)).toBe(false);
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "anonymous" });
    expect(frame.sent("busymate.ai.v1.identity")).toEqual([{ type: "busymate.ai.v1.identity", token: "t1", nonce: "n1", hc: "web-configure" }]);
  });

  it("identify() before mount launches the frame identified (fragment, never the query)", () => {
    chat = createBusymateChat({ assistant: "acme" });
    chat.setUser({ token: "pre-mount", nonce: "nn" });
    chat.mount();
    const src = new URL(document.querySelector("iframe")!.src);
    const fragment = new URLSearchParams(src.hash.slice(1));
    expect(fragment.get("bmai_token")).toBe("pre-mount");
    expect(fragment.get("bmai_nonce")).toBe("nn");
    expect(src.search).not.toContain("pre-mount");
    expect(chat.linkStatus).toMatchObject({ state: "linking", reason: "identity_offered" });
  });

  it("consumes the sign-in return fragment and cleans the page URL", () => {
    history.replaceState(null, "", "/account?tab=1#bmai_token=ret-jwt&bmai_nonce=ret-n&keep=1");
    chat = createBusymateChat({ assistant: "acme" });
    chat.mount();
    expect(location.hash).toBe("#keep=1");
    expect(location.search).toBe("?tab=1");
    const fragment = new URLSearchParams(new URL(document.querySelector("iframe")!.src).hash.slice(1));
    expect(fragment.get("bmai_token")).toBe("ret-jwt");
  });

  it("logout() withdraws the identity; setUser(null) is the same", () => {
    chat = createBusymateChat({ assistant: "acme" });
    chat.mount();
    const frame = fakeFrame();
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "identified" });
    chat.logout();
    chat.setUser(null);
    chat.logout("expired");
    expect(frame.sent("busymate.identity.v1.revoked")).toEqual([
      { type: "busymate.identity.v1.revoked", v: 1, reason: "signed_out" },
      { type: "busymate.identity.v1.revoked", v: 1, reason: "signed_out" },
      { type: "busymate.identity.v1.revoked", v: 1, reason: "expired" },
    ]);
    expect(chat.linkStatus).toMatchObject({ state: "unlinked", reason: "expired" });
  });

  it("switchAccount() withdraws first, then links the next person", async () => {
    chat = createBusymateChat({ assistant: "acme", getIdentity: async ({ nonce }) => ({ token: "next-person", nonce }) });
    chat.mount();
    const frame = fakeFrame();
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "identified" });
    await expect(chat.switchAccount()).resolves.toBe(true);
    const types = frame.posts.map(([m]) => m.type).filter((t) => String(t).startsWith("busymate.identity") || t === "busymate.ai.v1.identity");
    expect(types).toEqual(["busymate.identity.v1.revoked", "busymate.ai.v1.identity"]);
    expect(frame.sent("busymate.identity.v1.revoked")[0]).toMatchObject({ reason: "switched" });
  });

  it("identityChanged() re-asks the provider; null tells the chat not_signed_in", async () => {
    let signedIn = true;
    chat = createBusymateChat({ assistant: "acme", getIdentity: async ({ nonce }) => (signedIn ? { token: "rotated", nonce } : null) });
    chat.mount();
    const frame = fakeFrame();
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "anonymous" });
    await expect(chat.identityChanged()).resolves.toBe(true);
    expect(frame.sent("busymate.ai.v1.identity")[0]).toMatchObject({ token: "rotated" });
    signedIn = false;
    await expect(chat.identityChanged()).resolves.toBe(false);
    expect(frame.sent("busymate.identity.v1.unavailable")[0]).toMatchObject({ reason: "not_signed_in" });
  });

  it("an account() change between asks withdraws the previous person before answering", async () => {
    let account: string | null = "user-a";
    chat = createBusymateChat({ assistant: "acme", account: () => account, getIdentity: async ({ nonce }) => ({ token: "for-" + account, nonce }) });
    chat.mount();
    const frame = fakeFrame();
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "identified" });
    frame.say(ask);
    await vi.waitFor(() => expect(frame.sent("busymate.ai.v1.identity")).toHaveLength(1));
    account = "user-b";
    frame.say({ ...ask, reason: "resume" });
    await vi.waitFor(() => expect(frame.sent("busymate.ai.v1.identity")).toHaveLength(2));
    expect(frame.sent("busymate.identity.v1.revoked")[0]).toMatchObject({ reason: "switched" });
    account = null;
    frame.say({ ...ask, reason: "resume" });
    await vi.waitFor(() => expect(frame.sent("busymate.identity.v1.revoked")).toHaveLength(2));
    expect(frame.sent("busymate.identity.v1.revoked")[1]).toMatchObject({ reason: "signed_out" });
    expect(frame.sent("busymate.identity.v1.unavailable").at(-1)).toMatchObject({ reason: "not_signed_in" });
  });
});

describe("a late provider result never outlives a logout or a switch (ECO-01)", () => {
  function deferredProvider() {
    const pending: Array<{ nonce: string; resolve: (v: { token: string; nonce: string } | null) => void }> = [];
    const getIdentity = vi.fn(
      ({ nonce }: IdentityRequest) =>
        new Promise<{ token: string; nonce: string } | null>((resolve) => {
          pending.push({ nonce, resolve });
        }),
    );
    return { getIdentity, pending };
  }

  it("logout during an ask's fetch: the late identity is dropped", async () => {
    const { getIdentity, pending } = deferredProvider();
    chat = createBusymateChat({ assistant: "acme", getIdentity });
    chat.mount();
    const frame = fakeFrame();
    frame.say({ ...ask, deadlineAt: Date.now() + 2_000 });
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    chat.logout();
    pending[0]!.resolve({ token: "user-a-jwt", nonce: pending[0]!.nonce });
    await flush();
    await vi.waitFor(() => expect(frame.sent("busymate.identity.v1.unavailable")).toHaveLength(1));
    expect(frame.sent("busymate.ai.v1.identity")).toHaveLength(0);
    expect(frame.sent("busymate.identity.v1.unavailable")[0]).toMatchObject({ reason: "unsupported" });
    expect(chat.linkStatus).toMatchObject({ state: "unlinked", reason: "signed_out" });
  });

  it("logout during identityChanged(): the late identity is dropped", async () => {
    const { getIdentity, pending } = deferredProvider();
    chat = createBusymateChat({ assistant: "acme", getIdentity });
    chat.mount();
    const frame = fakeFrame();
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "anonymous" });
    const result = chat.identityChanged();
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    chat.logout();
    pending[0]!.resolve({ token: "user-a-jwt", nonce: pending[0]!.nonce });
    await expect(result).resolves.toBe(false);
    await flush();
    expect(frame.sent("busymate.ai.v1.identity")).toHaveLength(0);
    expect(chat.linkStatus).toMatchObject({ state: "unlinked", reason: "signed_out" });
  });

  it("switch during a fetch: only the new person's identity reaches the chat", async () => {
    const { getIdentity, pending } = deferredProvider();
    chat = createBusymateChat({ assistant: "acme", getIdentity });
    chat.mount();
    const frame = fakeFrame();
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "identified" });
    const first = chat.identityChanged();
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    const second = chat.switchAccount();
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    // The new person's token lands first, then the old one arrives late.
    pending[1]!.resolve({ token: "user-b-jwt", nonce: pending[1]!.nonce });
    await expect(second).resolves.toBe(true);
    pending[0]!.resolve({ token: "user-a-jwt", nonce: pending[0]!.nonce });
    await expect(first).resolves.toBe(false);
    await flush();
    expect(frame.sent("busymate.ai.v1.identity").map((m) => m.token)).toEqual(["user-b-jwt"]);
  });

  it("setProvider(B) or setProvider(null) during provider A's fetch: A's late identity is dropped", async () => {
    for (const next of ["B", null] as const) {
      const { getIdentity, pending } = deferredProvider();
      const b = vi.fn(async ({ nonce }: IdentityRequest) => ({ token: "from-b", nonce }));
      chat = createBusymateChat({ assistant: "acme", getIdentity });
      chat.mount();
      const frame = fakeFrame();
      frame.say({ ...ask, deadlineAt: Date.now() + 2_000 });
      await vi.waitFor(() => expect(pending).toHaveLength(1));
      chat.setIdentityProvider(next === "B" ? b : null);
      pending[0]!.resolve({ token: "from-a", nonce: pending[0]!.nonce });
      await flush();
      await vi.waitFor(() => expect(frame.sent("busymate.identity.v1.unavailable").length).toBeGreaterThan(0));
      expect(frame.sent("busymate.ai.v1.identity").map((m) => m.token)).not.toContain("from-a");
      cleanup(chat);
      chat = null;
    }
  });

  it("switchAccount(next) during an ask's fetch: the old person's late identity is dropped", async () => {
    const { getIdentity, pending } = deferredProvider();
    chat = createBusymateChat({ assistant: "acme", getIdentity });
    chat.mount();
    const frame = fakeFrame();
    frame.say({ type: "busymate.ai.v1.ready", visitorKind: "identified" });
    frame.say({ ...ask, reason: "resume" });
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    await expect(chat.switchAccount({ token: "user-b-jwt", nonce: "n-b" })).resolves.toBe(true);
    pending[0]!.resolve({ token: "user-a-jwt", nonce: pending[0]!.nonce });
    await flush();
    await flush();
    expect(frame.sent("busymate.ai.v1.identity").map((m) => m.token)).toEqual(["user-b-jwt"]);
  });
});

describe("the limit on an offered identity", () => {
  const ready = { type: "busymate.ai.v1.ready", visitorKind: "anonymous" };
  const ack = (outcome: string) => ({ type: "busymate.identity.v1.ack", v: 1, outcome });
  const notVerified = { state: "failed", reason: "not_verified" };

  /** A mounted chat whose provider mints `t1`, `t2`, ... and whose frame has asked once. */
  async function offered() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let n = 0;
    chat = createBusymateChat({ assistant: "acme", getIdentity: async ({ nonce }) => ({ token: `t${++n}`, nonce }) });
    chat.mount();
    const frame = fakeFrame();
    frame.say(ask);
    await flush(10);
    return { chat, frame };
  }

  it("applies to a second bad offer the chat says nothing about", async () => {
    const { chat, frame } = await offered();
    frame.say(ready);
    frame.say(ack("rejected:malformed_token"));
    expect(chat.linkStatus).toMatchObject({ state: "failed", reason: "malformed_token" });
    await chat.identityChanged();
    expect(frame.sent("busymate.ai.v1.identity")).toHaveLength(2);
    vi.advanceTimersByTime(VERIFY_GRACE_MS - 1);
    expect(chat.linkStatus).toMatchObject({ state: "linking", reason: "identity_offered" });
    vi.advanceTimersByTime(1);
    expect(chat.linkStatus).toMatchObject(notVerified);
  });

  it("is not final: a slow but good offer still reaches linked", async () => {
    const { chat, frame } = await offered();
    vi.advanceTimersByTime(VERIFY_GRACE_MS);
    expect(chat.linkStatus).toMatchObject(notVerified);
    frame.say({ ...ready, visitorKind: "identified" });
    expect(chat.linkStatus).toMatchObject({ state: "linked", reason: "identified" });
  });

  it("starts when a queued offer is posted, not while it waits for the frame", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    chat = createBusymateChat({ assistant: "acme" });
    chat.mount();
    const frame = fakeFrame();
    chat.identify({ token: "queued", nonce: "n" });
    vi.advanceTimersByTime(VERIFY_GRACE_MS * 10);
    expect(frame.sent("busymate.ai.v1.identity")).toHaveLength(0);
    expect(chat.linkStatus).toMatchObject({ state: "linking", reason: "identity_offered" });
    frame.say({ type: "busymate.ai.v1.resizable_request" });
    expect(frame.sent("busymate.ai.v1.identity")).toHaveLength(1);
    vi.advanceTimersByTime(VERIFY_GRACE_MS);
    expect(chat.linkStatus).toMatchObject(notVerified);
  });

  it("starts again with a newer offer", async () => {
    const { chat, frame } = await offered();
    frame.say(ready);
    vi.advanceTimersByTime(VERIFY_GRACE_MS - 1);
    await chat.identityChanged();
    vi.advanceTimersByTime(VERIFY_GRACE_MS - 1);
    expect(chat.linkStatus.state).toBe("linking");
    vi.advanceTimersByTime(1);
    expect(chat.linkStatus).toMatchObject(notVerified);
  });

  it.each<[string, (c: BusymateChat, say: (data: Record<string, unknown>) => void) => unknown]>([
    ["ack", (_c, say) => say(ack("anonymous"))],
    ["ready", (_c, say) => say({ ...ready, visitorKind: "identified" })],
    ["sign-out", (c) => c.signedOut()],
    ["unmount", (c) => c.unmount()],
  ])("is cleared by %s", async (_name, clear) => {
    const { chat, frame } = await offered();
    const seen = statuses(chat);
    clear(chat, frame.say);
    vi.advanceTimersByTime(VERIFY_GRACE_MS * 2);
    expect(seen.map((s) => s.reason)).not.toContain("not_verified");
    expect(vi.getTimerCount()).toBe(0);
  });

  /** A token shaped like a JWT (base64url, no padding); `n` makes each mint new. */
  const jwt = (sub: string, n = 0) =>
    `h.${btoa(JSON.stringify({ iss: "https://acme.example", sub, n })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}.s`;
  const linked = { state: "linked", reason: "identified" };

  /** A chat that verified `person-a`; `become` changes who the provider mints for (`null` = an opaque token). */
  async function verified() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let who: string | null = "person-a?>";
    let n = 0;
    chat = createBusymateChat({
      assistant: "acme",
      getIdentity: async ({ nonce }) => ({ token: who === null ? `opaque-${++n}` : jwt(who, ++n), nonce }),
    });
    chat.mount();
    const frame = fakeFrame();
    frame.say(ask);
    await flush(10);
    frame.say({ ...ready, visitorKind: "identified" });
    const become = (next: string | null) => {
      who = next;
    };
    return { chat, frame, become };
  }

  it("the same person, unanswered refresh: stays linked and says only what is known", async () => {
    const { chat } = await verified();
    const seen = statuses(chat);
    await chat.identityChanged();
    vi.advanceTimersByTime(VERIFY_GRACE_MS);
    expect(chat.linkStatus).toMatchObject({ ...linked, source: "sdk", detail: "no answer to the refresh; last verified identity" });
    expect(seen.map((s) => s.reason)).not.toContain("not_verified");
  });

  it.each(["identify", "identityChanged"])("another person through %s, chat silent: never linked, never named", async (how) => {
    const { chat, become } = await verified();
    const seen = statuses(chat);
    become("person-b");
    if (how === "identify") chat.identify({ token: jwt("person-b"), nonce: "n" });
    else await chat.identityChanged();
    vi.advanceTimersByTime(VERIFY_GRACE_MS);
    expect(chat.linkStatus).toMatchObject(notVerified);
    // The first entry is the current status, replayed on subscribe: person-a, linked.
    expect(seen.slice(1).map((s) => s.state)).not.toContain("linked");
    expect(JSON.stringify(seen)).not.toMatch(/person-|acme\.example/);
  });

  it("another person who is only slow is linked by the later ready", async () => {
    const { chat, frame, become } = await verified();
    become("person-b");
    await chat.identityChanged();
    vi.advanceTimersByTime(VERIFY_GRACE_MS);
    frame.say({ ...ready, visitorKind: "identified" });
    expect(chat.linkStatus).toMatchObject(linked);
    // ... and is now the person a silent refresh keeps.
    await chat.identityChanged();
    vi.advanceTimersByTime(VERIFY_GRACE_MS);
    expect(chat.linkStatus).toMatchObject(linked);
  });

  it("an unreadable token is nobody: not_verified on silence", async () => {
    const { chat, become } = await verified();
    become(null);
    await chat.identityChanged();
    vi.advanceTimersByTime(VERIFY_GRACE_MS);
    expect(chat.linkStatus).toMatchObject(notVerified);
  });

  it("another person queued behind the launch is not covered by its ready", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    chat = createBusymateChat({ assistant: "acme", getIdentity: async ({ nonce }) => ({ token: jwt("person-a"), nonce }) });
    chat.mount();
    const frame = fakeFrame();
    frame.say(ask);
    await flush(10);
    chat.identify({ token: jwt("person-b"), nonce: "n" });
    frame.say({ ...ready, visitorKind: "identified" });
    expect(frame.sent("busymate.ai.v1.identity")).toHaveLength(2);
    expect(chat.linkStatus).toMatchObject({ state: "linking", reason: "identity_offered" });
    vi.advanceTimersByTime(VERIFY_GRACE_MS);
    expect(chat.linkStatus).toMatchObject(notVerified);
  });

  it.each<[string, (c: BusymateChat) => unknown]>([
    ["sign-out", (c) => c.signedOut()],
    ["switch", (c) => c.switchAccount(null)],
    ["remount", (c) => (c.unmount(), c.mount())],
  ])("who was verified is forgotten on %s", async (_name, forget) => {
    const { chat } = await verified();
    await forget(chat);
    chat.identify({ token: jwt("person-a?>", 99), nonce: "n" });
    fakeFrame().say({ type: "busymate.ai.v1.resizable_request" });
    vi.advanceTimersByTime(VERIFY_GRACE_MS);
    expect(chat.linkStatus).toMatchObject(notVerified);
  });
});
