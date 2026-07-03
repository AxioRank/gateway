import { canonicalModelId, MODEL_PRICES } from "./prices";
import type { UpstreamConfig, UpstreamKind } from "./upstream";
import { DEFAULT_AZURE_API_VERSION } from "./upstream";

/**
 * Multimodel / multiprovider routing: a named `alias` (the value a caller sends
 * as `model`) fans out to an ordered list of concrete provider+model TARGETS,
 * with strategy-based primary selection and failover.
 *
 * KEEP IN LOCKSTEP with the hosted gateway's apps/web/lib/proxy/routing.ts. The
 * JSON shape here is wire-identical to the cloud `gateway_routes` schema so
 * `axiorank-gateway pull` / `push` round-trip a route unchanged. This is the pure
 * half (selection + mapping + validation); it uses hand-rolled validators rather
 * than zod so the package keeps a zero-dependency runtime.
 */

export type RouteUpstreamKind = UpstreamKind;
export const ROUTE_UPSTREAMS: RouteUpstreamKind[] = ["openai", "azure", "openrouter", "custom"];

export type RouteStrategy = "failover" | "cost" | "round_robin";
export const ROUTE_STRATEGIES: RouteStrategy[] = ["failover", "cost", "round_robin"];

export interface RouteTarget {
  upstream: RouteUpstreamKind;
  model: string;
  weight?: number;
  baseUrl?: string;
  azureResource?: string;
  azureDeployment?: string;
  azureApiVersion?: string;
  timeoutMs?: number;
  /**
   * Local-only: the name to look up in config.credentials for this target
   * (defaults to the upstream kind). Set from a preset name so a "groq" target
   * authenticates with credentials.groq. NOT part of the cloud wire schema; the
   * cloud push strips it.
   */
  credentialName?: string;
}

export interface GatewayRoute {
  alias: string;
  strategy: RouteStrategy;
  enabled: boolean;
  targets: RouteTarget[];
  retryCount: number;
  timeoutMs: number | null;
  cacheTtlSeconds: number | null;
}

const ALIAS_RE = /^[\w./:-]+$/;

/** Validate + normalize one raw target, or return an error string. */
export function parseRouteTarget(raw: unknown): RouteTarget | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "target must be an object" };
  const t = raw as Record<string, unknown>;
  const upstream = t.upstream;
  if (typeof upstream !== "string" || !ROUTE_UPSTREAMS.includes(upstream as RouteUpstreamKind)) {
    return { error: `target.upstream must be one of ${ROUTE_UPSTREAMS.join(", ")}` };
  }
  const model = typeof t.model === "string" ? t.model.trim() : "";
  if (!model) return { error: "target.model is required" };
  const out: RouteTarget = { upstream: upstream as RouteUpstreamKind, model };

  if (t.weight !== undefined) {
    if (typeof t.weight !== "number" || !Number.isInteger(t.weight) || t.weight < 1 || t.weight > 1000) {
      return { error: "target.weight must be an integer 1..1000" };
    }
    out.weight = t.weight;
  }
  if (t.timeoutMs !== undefined) {
    if (typeof t.timeoutMs !== "number" || t.timeoutMs < 1000 || t.timeoutMs > 300000) {
      return { error: "target.timeoutMs must be 1000..300000" };
    }
    out.timeoutMs = t.timeoutMs;
  }
  if (upstream === "custom") {
    if (typeof t.baseUrl !== "string" || !/^https?:\/\//i.test(t.baseUrl)) {
      return { error: "a custom target requires an http(s) baseUrl" };
    }
    out.baseUrl = t.baseUrl.trim();
  }
  if (upstream === "azure") {
    if (typeof t.azureResource !== "string" || typeof t.azureDeployment !== "string") {
      return { error: "an azure target requires azureResource and azureDeployment" };
    }
    out.azureResource = t.azureResource.trim();
    out.azureDeployment = t.azureDeployment.trim();
    if (typeof t.azureApiVersion === "string") out.azureApiVersion = t.azureApiVersion.trim();
  }
  if (typeof t.credentialName === "string" && t.credentialName.trim()) {
    out.credentialName = t.credentialName.trim();
  }
  return out;
}

/** Validate + normalize a raw route (config or a cloud pull), or an error. */
export function parseRoute(raw: unknown): GatewayRoute | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "route must be an object" };
  const r = raw as Record<string, unknown>;
  const alias = typeof r.alias === "string" ? r.alias.trim() : "";
  if (!alias || alias.length > 120 || !ALIAS_RE.test(alias)) {
    return { error: "route.alias may contain letters, digits, and . / : _ - only (max 120)" };
  }
  const strategy = r.strategy;
  if (typeof strategy !== "string" || !ROUTE_STRATEGIES.includes(strategy as RouteStrategy)) {
    return { error: `route.strategy must be one of ${ROUTE_STRATEGIES.join(", ")}` };
  }
  if (!Array.isArray(r.targets) || r.targets.length < 1 || r.targets.length > 8) {
    return { error: "route.targets must have 1 to 8 entries" };
  }
  const targets: RouteTarget[] = [];
  for (const rawT of r.targets) {
    const t = parseRouteTarget(rawT);
    if ("error" in t) return { error: `route "${alias}": ${t.error}` };
    targets.push(t);
  }
  let retryCount = 0;
  if (r.retryCount !== undefined) {
    if (typeof r.retryCount !== "number" || !Number.isInteger(r.retryCount) || r.retryCount < 0 || r.retryCount > 2) {
      return { error: "route.retryCount must be an integer 0..2" };
    }
    retryCount = r.retryCount;
  }
  let timeoutMs: number | null = null;
  if (r.timeoutMs !== undefined && r.timeoutMs !== null) {
    if (typeof r.timeoutMs !== "number" || r.timeoutMs < 1000 || r.timeoutMs > 300000) {
      return { error: "route.timeoutMs must be 1000..300000" };
    }
    timeoutMs = r.timeoutMs;
  }
  let cacheTtlSeconds: number | null = null;
  if (r.cacheTtlSeconds !== undefined && r.cacheTtlSeconds !== null) {
    if (typeof r.cacheTtlSeconds !== "number" || r.cacheTtlSeconds < 30 || r.cacheTtlSeconds > 86400) {
      return { error: "route.cacheTtlSeconds must be 30..86400" };
    }
    cacheTtlSeconds = r.cacheTtlSeconds;
  }
  return {
    alias,
    strategy: strategy as RouteStrategy,
    enabled: r.enabled === undefined ? true : r.enabled === true,
    targets,
    retryCount,
    timeoutMs,
    cacheTtlSeconds,
  };
}

/** Blended price signal for a model, or null when unpriced (sorts last). */
export function targetCostScore(model: string): number | null {
  const price = MODEL_PRICES[canonicalModelId(model)];
  return price ? price.inputPer1kUsd + price.outputPer1kUsd : null;
}

/**
 * Order a route's targets into the sequence the gateway tries. The first is the
 * primary (declared / cheapest / weighted); the rest are the failover chain.
 * `rng` is injectable so round_robin is deterministic in tests.
 */
export function orderTargets(
  strategy: RouteStrategy,
  targets: RouteTarget[],
  rng: () => number = Math.random,
): RouteTarget[] {
  if (targets.length <= 1) return [...targets];

  if (strategy === "cost") {
    return [...targets].sort((a, b) => {
      const ca = targetCostScore(a.model);
      const cb = targetCostScore(b.model);
      if (ca == null && cb == null) return 0;
      if (ca == null) return 1;
      if (cb == null) return -1;
      return ca - cb;
    });
  }

  if (strategy === "round_robin") {
    const weights = targets.map((t) => Math.max(1, t.weight ?? 1));
    const total = weights.reduce((s, w) => s + w, 0);
    let r = rng() * total;
    let idx = 0;
    for (let i = 0; i < targets.length; i++) {
      r -= weights[i]!;
      if (r < 0) {
        idx = i;
        break;
      }
    }
    const primary = targets[idx]!;
    return [primary, ...targets.filter((_, i) => i !== idx)];
  }

  return [...targets];
}

/** Map a route target to an UpstreamConfig, or an error to skip it. */
export function targetToUpstreamConfig(t: RouteTarget): UpstreamConfig | { error: string } {
  switch (t.upstream) {
    case "openai":
      return { kind: "openai" };
    case "openrouter":
      return { kind: "openrouter" };
    case "custom":
      if (!t.baseUrl) return { error: "custom target requires baseUrl" };
      return { kind: "custom", baseUrl: t.baseUrl.replace(/\/+$/, "") };
    case "azure":
      if (!t.azureResource || !t.azureDeployment) {
        return { error: "azure target requires azureResource and azureDeployment" };
      }
      return {
        kind: "azure",
        azureResource: t.azureResource,
        azureDeployment: t.azureDeployment,
        azureApiVersion: t.azureApiVersion || DEFAULT_AZURE_API_VERSION,
      };
    default:
      return { error: `unknown upstream "${String((t as RouteTarget).upstream)}"` };
  }
}

/**
 * Whether an upstream HTTP status should trigger failover / retry. Transient and
 * overload only (408, 425, 429, 5xx); a 4xx like 400/401/403 is a real error and
 * is returned as-is so a caller mistake is never masked by another provider.
 */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

/** Backoff before same-target retry `attempt` (0-based): 200ms * 2^attempt plus
 *  up to 25% jitter, capped at 1s. `rng` is injectable for deterministic tests. */
export function retryBackoffMs(attempt: number, rng: () => number = Math.random): number {
  const base = 200 * 2 ** Math.max(0, attempt);
  return Math.min(1000, Math.round(base + base * 0.25 * rng()));
}
