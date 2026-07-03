import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { collapsePreset } from "../config/schema";
import { parseRoute, type GatewayRoute } from "../router/routing";
import type { SignedReceipt } from "../receipts/receipt";

/**
 * The AXIORANK_KEY cloud client. Everything here is optional and best-effort, and
 * NEVER on the request hot path: guardrails and receipts run fully offline. With
 * a key set, `pull`/`push` sync routes against the hosted Gateway routes API, and
 * receipts can be queued to an outbox for later upload. Follows the mcp-gateway
 * AXIORANK_FAIL=open|closed convention for how a cloud call failure is treated.
 */

export interface CloudClient {
  key: string;
  baseUrl: string;
  fail: "open" | "closed";
}

export function makeCloudClient(opts: { baseUrl: string; fail: "open" | "closed" }): CloudClient | null {
  const key = process.env.AXIORANK_KEY;
  if (!key) return null;
  return { key, baseUrl: opts.baseUrl.replace(/\/+$/, ""), fail: opts.fail };
}

const TIMEOUT_MS = 10_000;

async function req(
  client: CloudClient,
  path: string,
  init: RequestInit,
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${client.baseUrl}${path}`, {
      ...init,
      signal: ac.signal,
      headers: {
        authorization: `Bearer ${client.key}`,
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // non-JSON body
    }
    return { ok: res.ok, status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

/** Pull the workspace's routes from the cloud (GET /api/proxy/routes). */
export async function pullRoutes(client: CloudClient): Promise<GatewayRoute[]> {
  const res = await req(client, "/api/proxy/routes", { method: "GET" });
  if (!res.ok) {
    throw new Error(
      res.status === 401 || res.status === 403
        ? "your AXIORANK_KEY is not allowed to read routes (needs a workspace API key with route access)"
        : `pull failed: HTTP ${res.status}`,
    );
  }
  const rows = (res.body as { routes?: unknown[] })?.routes ?? [];
  const out: GatewayRoute[] = [];
  for (const row of rows) {
    const parsed = parseRoute(row);
    if (!("error" in parsed)) {
      out.push({ ...parsed, targets: parsed.targets.map(collapsePreset) });
    }
  }
  return out;
}

/** Push one route to the cloud (POST /api/proxy/routes, upsert by alias). */
export async function pushRoute(client: CloudClient, route: GatewayRoute): Promise<void> {
  const res = await req(client, "/api/proxy/routes", {
    method: "POST",
    body: JSON.stringify({
      alias: route.alias,
      strategy: route.strategy,
      enabled: route.enabled,
      // Strip the local-only credentialName; the cloud schema does not carry it.
      targets: route.targets.map(({ credentialName: _drop, ...t }) => t),
      cacheTtlSeconds: route.cacheTtlSeconds,
      retryCount: route.retryCount,
      timeoutMs: route.timeoutMs,
    }),
  });
  if (!res.ok) {
    throw new Error(
      res.status === 401 || res.status === 403
        ? `pushing "${route.alias}" was rejected (your key or plan does not allow route writes)`
        : `push "${route.alias}" failed: HTTP ${res.status}`,
    );
  }
}

/**
 * Queue a receipt summary to the local outbox for later upload. A background
 * flusher posts batches to POST /api/gateway/receipts; that endpoint is not live
 * on every workspace yet, so a 404 is swallowed (fail-open) rather than surfaced.
 */
export function enqueueReceipt(dir: string, receipt: SignedReceipt): void {
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, "outbox.jsonl"), JSON.stringify({ id: receipt.id, receipt }) + "\n");
}

/** Best-effort upload of a single receipt (used by the flusher). Returns whether
 *  it was accepted; a 404 means the cloud endpoint is not enabled yet. */
export async function uploadReceipt(client: CloudClient, receipt: SignedReceipt): Promise<boolean> {
  try {
    const res = await req(client, "/api/gateway/receipts", {
      method: "POST",
      body: JSON.stringify({ receipts: [receipt] }),
    });
    return res.ok;
  } catch {
    return client.fail === "open" ? true : false;
  }
}
