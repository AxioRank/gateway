import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig, type GatewayConfig } from "./schema";

/**
 * Config discovery, JSONC parsing, ${ENV} expansion, and env overrides. Discovery
 * order: an explicit --config path, then ./axiorank.gateway.json, then
 * ~/.axiorank/gateway/config.json. Returns the defaults when none is found.
 */

/** Expand `~` at the start of a path to the home directory. */
export function expandHome(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return join(homedir(), p.slice(2));
  return p;
}

/** Strip `//` line and `/* *​/` block comments, respecting string literals. */
export function stripJsonComments(input: string): string {
  let out = "";
  let inStr = false;
  let strQuote = "";
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    const next = input[i + 1];
    if (inLine) {
      if (c === "\n") {
        inLine = false;
        out += c;
      }
      continue;
    }
    if (inBlock) {
      if (c === "*" && next === "/") {
        inBlock = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i++;
      } else if (c === strQuote) {
        inStr = false;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      inStr = true;
      strQuote = c;
      out += c;
      continue;
    }
    if (c === "/" && next === "/") {
      inLine = true;
      i++;
      continue;
    }
    if (c === "/" && next === "*") {
      inBlock = true;
      i++;
      continue;
    }
    out += c;
  }
  return out;
}

/** Replace ${VAR} with process.env.VAR (empty string when unset) in every string. */
export function expandEnvVars(value: unknown): unknown {
  if (typeof value === "string") {
    return value.replace(/\$\{(\w+)\}/g, (_m, name: string) => process.env[name] ?? "");
  }
  if (Array.isArray(value)) return value.map(expandEnvVars);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = expandEnvVars(v);
    return out;
  }
  return value;
}

/** Parse a JSONC config string into a normalized GatewayConfig. */
export function parseConfig(text: string): GatewayConfig {
  const stripped = stripJsonComments(text);
  let raw: unknown;
  try {
    raw = JSON.parse(stripped);
  } catch (e) {
    throw new Error(`config is not valid JSON: ${(e as Error).message}`);
  }
  if (!raw || typeof raw !== "object") throw new Error("config must be a JSON object");
  const expanded = expandEnvVars(raw) as Record<string, unknown>;
  return normalizeConfig(expanded);
}

/** The first config path that exists, or null. */
export function discoverConfigPath(explicit?: string): string | null {
  const candidates = [
    explicit ? resolve(explicit) : null,
    resolve("axiorank.gateway.json"),
    join(homedir(), ".axiorank", "gateway", "config.json"),
  ].filter((p): p is string => p != null);
  for (const p of candidates) if (existsSync(p)) return p;
  return null;
}

/** Load config from disk (or defaults) and apply environment overrides. */
export function loadConfig(explicit?: string): { config: GatewayConfig; path: string | null } {
  const path = discoverConfigPath(explicit);
  let config = path ? parseConfig(readFileSync(path, "utf8")) : normalizeConfig({});

  // Env overrides win over the file so a container can be reconfigured without
  // rewriting it. AXIORANK_KEY presence is read directly by the cloud client.
  const envPort = process.env.PORT ?? process.env.AXIORANK_GATEWAY_PORT;
  if (envPort && Number.isFinite(Number(envPort))) config.port = Number(envPort);
  // Containers and PaaS runtimes must bind 0.0.0.0; the CLI default stays
  // loopback so a laptop install is never exposed by accident.
  const envHost = process.env.HOST ?? process.env.AXIORANK_GATEWAY_HOST;
  if (envHost) config.host = envHost;
  if (process.env.AXIORANK_BASE_URL) config.cloud.baseUrl = process.env.AXIORANK_BASE_URL;
  if (process.env.AXIORANK_FAIL === "open" || process.env.AXIORANK_FAIL === "closed") {
    config.cloud.fail = process.env.AXIORANK_FAIL;
  }
  // A container mounts a volume and points AXIORANK_GATEWAY_HOME at it so the
  // signing key + receipt log persist across restarts.
  if (process.env.AXIORANK_GATEWAY_HOME) config.receipts.dir = process.env.AXIORANK_GATEWAY_HOME;
  config.receipts.dir = expandHome(config.receipts.dir);
  return { config, path };
}
