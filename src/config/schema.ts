import { parseRoute, type GatewayRoute, type RouteTarget } from "../router/routing";
import { PRESETS } from "../router/upstream";

/**
 * The gateway config shape and its hand-rolled validator (no zod, to keep the
 * runtime dependency-free). Presets like "groq" or "ollama" are normalized to a
 * `custom` upstream + baseUrl here, so everything downstream (and a cloud push)
 * only ever sees the four wire-compatible kinds.
 */

export type GuardrailMode = "block" | "redact" | "observe" | "off";

export interface GuardrailsConfig {
  prompt: GuardrailMode;
  completion: GuardrailMode;
  /** What a local "hold" maps to (there is no approval queue offline). */
  holdAction: "block" | "allow";
  denyRisk: number;
  holdRisk: number;
}

export interface CacheConfig {
  enabled: boolean;
  ttlSeconds: number;
  maxEntries: number;
}

export interface ReceiptsConfig {
  enabled: boolean;
  dir: string;
  /** full = attach the base64 receipt header on non-streamed responses. */
  header: "full" | "id" | "off";
}

export interface CloudConfig {
  baseUrl: string;
  fail: "open" | "closed";
  telemetry: boolean;
}

export interface GatewayConfig {
  port: number;
  host: string;
  defaultUpstream: string;
  credentials: Record<string, string>;
  routes: GatewayRoute[];
  retries: { attempts: number; backoffMs: number };
  timeoutMs: number | null;
  guardrails: GuardrailsConfig;
  cache: CacheConfig;
  receipts: ReceiptsConfig;
  cloud: CloudConfig;
}

const GUARDRAIL_MODES: GuardrailMode[] = ["block", "redact", "observe", "off"];

export const DEFAULT_CONFIG: GatewayConfig = {
  port: 8787,
  host: "127.0.0.1",
  defaultUpstream: "openai",
  credentials: {},
  routes: [],
  retries: { attempts: 1, backoffMs: 250 },
  timeoutMs: null,
  guardrails: { prompt: "block", completion: "redact", holdAction: "block", denyRisk: 75, holdRisk: 50 },
  cache: { enabled: false, ttlSeconds: 300, maxEntries: 512 },
  receipts: { enabled: true, dir: "~/.axiorank/gateway", header: "full" },
  cloud: { baseUrl: "https://app.axiorank.com", fail: "open", telemetry: false },
};

/**
 * Expand a preset upstream ("groq", "ollama", ...) on a target into the
 * wire-compatible `custom` + baseUrl form. A target whose upstream is already one
 * of the four kinds is returned unchanged.
 */
function expandPreset(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const t = raw as Record<string, unknown>;
  if (typeof t.upstream === "string" && PRESETS[t.upstream] && !t.baseUrl) {
    // Preserve the preset name for credential lookup (credentials.groq etc.).
    return { credentialName: t.upstream, ...t, upstream: "custom", baseUrl: PRESETS[t.upstream] };
  }
  return raw;
}

function validateMode(v: unknown, fallback: GuardrailMode): GuardrailMode {
  return typeof v === "string" && GUARDRAIL_MODES.includes(v as GuardrailMode)
    ? (v as GuardrailMode)
    : fallback;
}

/** Merge a parsed config object over the defaults, validating as we go. Throws
 *  a readable Error on an invalid route or an out-of-range scalar. */
export function normalizeConfig(raw: Record<string, unknown>): GatewayConfig {
  const d = DEFAULT_CONFIG;
  const cfg: GatewayConfig = {
    port: typeof raw.port === "number" ? raw.port : d.port,
    host: typeof raw.host === "string" ? raw.host : d.host,
    defaultUpstream: typeof raw.defaultUpstream === "string" ? raw.defaultUpstream : d.defaultUpstream,
    credentials:
      raw.credentials && typeof raw.credentials === "object"
        ? (raw.credentials as Record<string, string>)
        : {},
    routes: [],
    retries: {
      attempts:
        raw.retries && typeof raw.retries === "object" && typeof (raw.retries as Record<string, unknown>).attempts === "number"
          ? ((raw.retries as Record<string, unknown>).attempts as number)
          : d.retries.attempts,
      backoffMs:
        raw.retries && typeof raw.retries === "object" && typeof (raw.retries as Record<string, unknown>).backoffMs === "number"
          ? ((raw.retries as Record<string, unknown>).backoffMs as number)
          : d.retries.backoffMs,
    },
    timeoutMs: typeof raw.timeoutMs === "number" ? raw.timeoutMs : d.timeoutMs,
    guardrails: { ...d.guardrails },
    cache: { ...d.cache },
    receipts: { ...d.receipts },
    cloud: { ...d.cloud },
  };

  if (raw.guardrails && typeof raw.guardrails === "object") {
    const g = raw.guardrails as Record<string, unknown>;
    cfg.guardrails.prompt = validateMode(g.prompt, d.guardrails.prompt);
    cfg.guardrails.completion = validateMode(g.completion, d.guardrails.completion);
    if (g.holdAction === "allow" || g.holdAction === "block") cfg.guardrails.holdAction = g.holdAction;
    if (typeof g.denyRisk === "number") cfg.guardrails.denyRisk = g.denyRisk;
    if (typeof g.holdRisk === "number") cfg.guardrails.holdRisk = g.holdRisk;
  }
  if (raw.cache && typeof raw.cache === "object") {
    const c = raw.cache as Record<string, unknown>;
    if (typeof c.enabled === "boolean") cfg.cache.enabled = c.enabled;
    if (typeof c.ttlSeconds === "number") cfg.cache.ttlSeconds = c.ttlSeconds;
    if (typeof c.maxEntries === "number") cfg.cache.maxEntries = c.maxEntries;
  }
  if (raw.receipts && typeof raw.receipts === "object") {
    const rc = raw.receipts as Record<string, unknown>;
    if (typeof rc.enabled === "boolean") cfg.receipts.enabled = rc.enabled;
    if (typeof rc.dir === "string") cfg.receipts.dir = rc.dir;
    if (rc.header === "full" || rc.header === "id" || rc.header === "off") cfg.receipts.header = rc.header;
  }
  if (raw.cloud && typeof raw.cloud === "object") {
    const cl = raw.cloud as Record<string, unknown>;
    if (typeof cl.baseUrl === "string") cfg.cloud.baseUrl = cl.baseUrl;
    if (cl.fail === "open" || cl.fail === "closed") cfg.cloud.fail = cl.fail;
    if (typeof cl.telemetry === "boolean") cfg.cloud.telemetry = cl.telemetry;
  }

  if (raw.routes !== undefined) {
    if (!Array.isArray(raw.routes)) throw new Error("config.routes must be an array");
    for (const rawRoute of raw.routes) {
      const withExpanded =
        rawRoute && typeof rawRoute === "object" && Array.isArray((rawRoute as Record<string, unknown>).targets)
          ? {
              ...(rawRoute as Record<string, unknown>),
              targets: ((rawRoute as Record<string, unknown>).targets as unknown[]).map(expandPreset),
            }
          : rawRoute;
      const route = parseRoute(withExpanded);
      if ("error" in route) throw new Error(`Invalid config: ${route.error}`);
      cfg.routes.push(route);
    }
  }
  return cfg;
}

/** Reverse the preset expansion for a nicer `pull`: map a known base URL back to
 *  its preset name so a synced config reads "groq" instead of the raw URL. */
export function collapsePreset(target: RouteTarget): RouteTarget {
  if (target.upstream !== "custom" || !target.baseUrl) return target;
  const normalized = target.baseUrl.replace(/\/+$/, "");
  for (const [name, url] of Object.entries(PRESETS)) {
    if (url.replace(/\/+$/, "") === normalized) {
      const { baseUrl: _drop, credentialName: _drop2, ...rest } = target;
      return { ...rest, upstream: name as RouteTarget["upstream"], credentialName: name };
    }
  }
  return target;
}
