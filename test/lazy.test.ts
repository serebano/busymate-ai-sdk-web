import { afterEach, describe, expect, it, vi } from "vitest";
import { loadScript, resetScriptLoader } from "../src/lazy.js";

const lazyGlobal = () => (globalThis as Record<string, unknown>).BusymateAIWebLazy;

afterEach(() => {
  resetScriptLoader();
  Reflect.deleteProperty(globalThis, "BusymateAIWebLazy");
  document.head.innerHTML = "";
  vi.restoreAllMocks();
});

function capture(): HTMLScriptElement[] {
  const added: HTMLScriptElement[] = [];
  vi.spyOn(document.head, "appendChild").mockImplementation(<T extends Node>(node: T): T => {
    added.push(node as unknown as HTMLScriptElement);
    return node;
  });
  return added;
}

describe("the script-tag build loads its lazy file", () => {
  it("derives the URL from its own script, keeps the nonce, and resolves what the file registers", async () => {
    const added = capture();
    const chunks = { createFeatures: vi.fn() };
    const result = loadScript({ src: "https://cdn.example.com/v/busymate-ai-web-0.4.0.iife.js?x=1", nonce: "abc" });
    expect(added).toHaveLength(1);
    expect(added[0]!.src).toBe("https://cdn.example.com/v/busymate-ai-web-0.4.0.openers.iife.js?x=1");
    expect(added[0]!.nonce).toBe("abc");
    expect(added[0]!.async).toBe(true);
    (globalThis as Record<string, unknown>).BusymateAIWebLazy = chunks;
    added[0]!.onload!(new Event("load"));
    await expect(result).resolves.toBe(chunks);
  });

  it("asks once while a load is pending", () => {
    const added = capture();
    const own = { src: "https://cdn.example.com/busymate-ai-web.iife.js", nonce: "" };
    void loadScript(own).catch(() => undefined);
    void loadScript(own).catch(() => undefined);
    expect(added).toHaveLength(1);
  });

  it("rejects when the file fails to load, does not register, or the script was not a plain <script src>", async () => {
    const added = capture();
    const failed = loadScript({ src: "https://cdn.example.com/busymate-ai-web.iife.js", nonce: "" });
    added[0]!.onerror!(new Event("error"));
    await expect(failed).rejects.toThrow(/load failed/);
    const silent = loadScript({ src: "https://cdn.example.com/busymate-ai-web.iife.js", nonce: "" });
    added[1]!.onload!(new Event("load"));
    await expect(silent).rejects.toThrow(/register/);
    await expect(loadScript(null)).rejects.toThrow(/script src/);
    await expect(loadScript({ src: "https://cdn.example.com/app.js", nonce: "" })).rejects.toThrow(/script src/);
    expect(lazyGlobal()).toBeUndefined();
  });
});
