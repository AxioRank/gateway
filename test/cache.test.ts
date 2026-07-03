import { describe, expect, it } from "vitest";
import { cacheKey, ExactCache } from "../src/cache/exact-cache";

describe("cacheKey", () => {
  it("is stable across body key order and strips transport knobs", () => {
    const a = cacheKey({ model: "m", messages: [{ role: "user", content: "hi" }], temperature: 0 }, "alias");
    const b = cacheKey({ temperature: 0, messages: [{ role: "user", content: "hi" }], model: "m" }, "alias");
    const streamed = cacheKey({ model: "m", messages: [{ role: "user", content: "hi" }], temperature: 0, stream: true, stream_options: { include_usage: true } }, "alias");
    expect(a).toBe(b);
    expect(a).toBe(streamed);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
  it("differs by temperature and by target fingerprint", () => {
    const base = { model: "m", messages: [] };
    expect(cacheKey({ ...base, temperature: 0 }, "a")).not.toBe(cacheKey({ ...base, temperature: 1 }, "a"));
    expect(cacheKey(base, "a")).not.toBe(cacheKey(base, "b"));
  });
});

describe("ExactCache", () => {
  it("returns a stored entry within its TTL", () => {
    let t = 1000;
    const cache = new ExactCache(10, () => t);
    cache.set("k", { id: "c1" }, 5);
    expect(cache.get("k")).toEqual({ id: "c1" });
    t += 6000;
    expect(cache.get("k")).toBeNull();
  });
  it("evicts the least-recently-used entry past maxEntries", () => {
    const cache = new ExactCache(2);
    cache.set("a", { id: "a" }, 60);
    cache.set("b", { id: "b" }, 60);
    cache.get("a"); // touch a so b is now LRU
    cache.set("c", { id: "c" }, 60);
    expect(cache.get("b")).toBeNull();
    expect(cache.get("a")).toEqual({ id: "a" });
    expect(cache.get("c")).toEqual({ id: "c" });
  });
});
