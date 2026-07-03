import { describe, expect, it } from "vitest";
import {
  isRetryableStatus,
  orderTargets,
  parseRoute,
  parseRouteTarget,
  retryBackoffMs,
  targetCostScore,
  targetToUpstreamConfig,
  type RouteTarget,
} from "../src/router/routing";

const T = (over: Partial<RouteTarget>): RouteTarget => ({ upstream: "openai", model: "gpt-4o", ...over });

describe("orderTargets", () => {
  it("failover keeps declared order", () => {
    const ts = [T({ model: "a" }), T({ model: "b" }), T({ model: "c" })];
    expect(orderTargets("failover", ts).map((t) => t.model)).toEqual(["a", "b", "c"]);
  });
  it("cost sorts cheapest first, unpriced last", () => {
    const ts = [T({ model: "gpt-4o" }), T({ model: "unknown-x" }), T({ model: "gpt-4o-mini" })];
    expect(orderTargets("cost", ts).map((t) => t.model)).toEqual(["gpt-4o-mini", "gpt-4o", "unknown-x"]);
  });
  it("round_robin picks the weighted primary then keeps the rest", () => {
    const ts = [T({ model: "a", weight: 1 }), T({ model: "b", weight: 3 })];
    // rng 0.5 * total(4) = 2 -> subtract 1 (a) -> 1 -> subtract 3 (b) -> <0 at b
    expect(orderTargets("round_robin", ts, () => 0.5).map((t) => t.model)).toEqual(["b", "a"]);
    expect(orderTargets("round_robin", ts, () => 0).map((t) => t.model)).toEqual(["a", "b"]);
  });
});

describe("targetCostScore", () => {
  it("blends catalog price and canonicalizes ids", () => {
    expect(targetCostScore("gpt-4o-mini")).toBeCloseTo(0.00075, 6);
    expect(targetCostScore("openai/gpt-4o-mini")).toBeCloseTo(0.00075, 6);
    expect(targetCostScore("nope")).toBeNull();
  });
});

describe("isRetryableStatus", () => {
  it("retries 408/425/429/5xx only", () => {
    for (const s of [408, 425, 429, 500, 503, 599]) expect(isRetryableStatus(s)).toBe(true);
    for (const s of [200, 400, 401, 403, 404]) expect(isRetryableStatus(s)).toBe(false);
  });
});

describe("retryBackoffMs", () => {
  it("grows from 200ms with jitter, capped at 1s", () => {
    expect(retryBackoffMs(0, () => 0)).toBe(200);
    expect(retryBackoffMs(1, () => 0)).toBe(400);
    expect(retryBackoffMs(1, () => 1)).toBe(500);
    expect(retryBackoffMs(6, () => 1)).toBe(1000);
  });
});

describe("parseRouteTarget", () => {
  it("requires baseUrl for custom and resource+deployment for azure", () => {
    expect("error" in parseRouteTarget({ upstream: "custom", model: "m" })).toBe(true);
    expect("error" in parseRouteTarget({ upstream: "azure", model: "m" })).toBe(true);
    expect("error" in parseRouteTarget({ upstream: "custom", model: "m", baseUrl: "http://x/v1" })).toBe(false);
  });
  it("rejects an unknown upstream and a bad weight", () => {
    expect("error" in parseRouteTarget({ upstream: "bogus", model: "m" })).toBe(true);
    expect("error" in parseRouteTarget({ upstream: "openai", model: "m", weight: 0 })).toBe(true);
  });
  it("preserves credentialName", () => {
    const t = parseRouteTarget({ upstream: "openai", model: "m", credentialName: "groq" });
    expect("error" in t).toBe(false);
    expect((t as RouteTarget).credentialName).toBe("groq");
  });
});

describe("parseRoute", () => {
  it("defaults enabled/retryCount and validates knobs", () => {
    const r = parseRoute({ alias: "axio/auto", strategy: "failover", targets: [{ upstream: "openai", model: "gpt-4o" }] });
    expect("error" in r).toBe(false);
    if (!("error" in r)) {
      expect(r.enabled).toBe(true);
      expect(r.retryCount).toBe(0);
      expect(r.cacheTtlSeconds).toBeNull();
    }
  });
  it("rejects a bad alias, empty targets, and out-of-range knobs", () => {
    expect("error" in parseRoute({ alias: "bad alias", strategy: "cost", targets: [{ upstream: "openai", model: "m" }] })).toBe(true);
    expect("error" in parseRoute({ alias: "x", strategy: "cost", targets: [] })).toBe(true);
    expect("error" in parseRoute({ alias: "x", strategy: "cost", targets: [{ upstream: "openai", model: "m" }], retryCount: 5 })).toBe(true);
    expect("error" in parseRoute({ alias: "x", strategy: "cost", targets: [{ upstream: "openai", model: "m" }], cacheTtlSeconds: 10 })).toBe(true);
  });
});

describe("targetToUpstreamConfig", () => {
  it("maps each kind and defaults the azure api version", () => {
    expect(targetToUpstreamConfig(T({ upstream: "openai" }))).toEqual({ kind: "openai" });
    const az = targetToUpstreamConfig(T({ upstream: "azure", azureResource: "r", azureDeployment: "d" }));
    expect(az).toMatchObject({ kind: "azure", azureResource: "r", azureDeployment: "d", azureApiVersion: "2024-10-21" });
  });
});
