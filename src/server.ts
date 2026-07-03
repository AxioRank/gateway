import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { GatewayConfig } from "./config/schema";
import { ExactCache } from "./cache/exact-cache";
import { makeCloudClient, enqueueReceipt } from "./cloud/client";
import { handleChat, type GatewayDeps } from "./handle-chat";
import { readBody } from "./http/body";
import { openAiError } from "./http/translate";
import { loadOrCreateKey } from "./receipts/keystore";
import { ReceiptLog } from "./receipts/log";

/**
 * The node:http server. No framework, so the whole request surface is here: the
 * OpenAI-compatible chat endpoint, a models list (route aliases + passthrough),
 * health, the public JWKS (so anyone can verify a receipt against a running
 * instance), and a local receipt lookup.
 */

export interface RunningGateway {
  server: Server;
  port: number;
  host: string;
  keyId: string;
  close: () => Promise<void>;
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(payload);
}

export function buildDeps(config: GatewayConfig, version: string): GatewayDeps {
  const key = loadOrCreateKey(config.receipts.dir);
  const log = config.receipts.enabled ? new ReceiptLog(config.receipts.dir) : null;
  const cache = config.cache.enabled ? new ExactCache(config.cache.maxEntries) : null;
  const cloud = config.cloud.telemetry ? makeCloudClient({ baseUrl: config.cloud.baseUrl, fail: config.cloud.fail }) : null;
  return {
    config,
    key,
    log,
    cache,
    version,
    onReceipt: cloud ? (r) => enqueueReceipt(config.receipts.dir, r) : undefined,
  };
}

async function route(req: IncomingMessage, res: ServerResponse, deps: GatewayDeps): Promise<void> {
  const url = req.url ?? "/";
  const path = url.split("?")[0];

  if (req.method === "GET" && path === "/healthz") {
    return send(res, 200, { ok: true, keyId: deps.key.keyId, version: deps.version });
  }
  if (req.method === "GET" && path === "/.well-known/axiorank/jwks.json") {
    return send(res, 200, { keys: [{ ...deps.key.publicJwk, kid: deps.key.keyId }] });
  }
  if (req.method === "GET" && path === "/v1/models") {
    const aliases = deps.config.routes.filter((r) => r.enabled).map((r) => ({
      id: r.alias,
      object: "model" as const,
      owned_by: "axiorank-gateway",
    }));
    return send(res, 200, { object: "list", data: aliases });
  }
  if (req.method === "GET" && path.startsWith("/receipts/")) {
    const id = decodeURIComponent(path.slice("/receipts/".length));
    const receipt = deps.log?.find(id) ?? null;
    if (!receipt) return send(res, 404, openAiError("receipt not found", "not_found"));
    return send(res, 200, receipt);
  }

  if (req.method === "POST" && path === "/v1/chat/completions") {
    let raw: string;
    try {
      raw = await readBody(req);
    } catch (e) {
      return send(res, 413, openAiError((e as Error).message, "invalid_request_error"));
    }
    const result = await handleChat(raw, req.headers, deps);
    if (result.sse) {
      res.writeHead(result.status, result.headers);
      for (const frame of result.sse) res.write(frame);
      res.end();
      return;
    }
    return send(res, result.status, result.json, result.headers);
  }

  send(res, 404, openAiError(`no route for ${req.method} ${path}`, "not_found"));
}

/** Start the gateway. Resolves once it is listening. */
export function startGateway(config: GatewayConfig, version: string): Promise<RunningGateway> {
  const deps = buildDeps(config, version);
  const server = createServer((req, res) => {
    route(req, res, deps).catch((e) => {
      if (!res.headersSent) send(res, 500, openAiError(`gateway error: ${(e as Error).message}`, "api_error"));
      else res.end();
    });
  });
  return new Promise((resolve) => {
    server.listen(config.port, config.host, () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : config.port;
      resolve({
        server,
        port,
        host: config.host,
        keyId: deps.key.keyId,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}
