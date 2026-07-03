import { randomUUID } from "node:crypto";
import type { GatewayConfig } from "./config/schema";
import { evaluateCompletion, evaluatePrompt, resolveAction } from "./guardrails/evaluate";
import { blockedError, heldError } from "./guardrails/errors";
import { ExactCache, cacheKey } from "./cache/exact-cache";
import { forwardedProviderKey, passthroughHeaders } from "./http/body";
import { chatCompletionToSse } from "./http/sse";
import { contentToText, extractUsage, openAiError, type ChatCompletion } from "./http/translate";
import {
  isRetryableStatus,
  orderTargets,
  parseRoute,
  retryBackoffMs,
  targetToUpstreamConfig,
  type GatewayRoute,
  type RouteTarget,
} from "./router/routing";
import { buildUpstreamTarget, isLocalBaseUrl, type UpstreamConfig } from "./router/upstream";
import type { GatewayKey } from "./receipts/keystore";
import { ReceiptLog } from "./receipts/log";
import {
  GENESIS_PREV_HASH,
  RECEIPT_KIND,
  sha256Hex,
  signReceipt,
  type GatewayReceiptPayload,
  type ReceiptGuardrailPhase,
  type SignedReceipt,
} from "./receipts/receipt";

/**
 * The request pipeline, mirroring the hosted gateway's phase order (prompt
 * guardrails -> cache -> route -> forward with failover/retries/timeout ->
 * completion guardrails -> signed receipt), minus DB, billing, and approvals.
 * Pure of I/O beyond fetch + the receipt log, so it is unit-testable against a
 * stubbed fetch.
 */

export interface GatewayDeps {
  config: GatewayConfig;
  key: GatewayKey;
  log: ReceiptLog | null;
  cache: ExactCache | null;
  version: string;
  /** Injectable so round_robin and backoff are deterministic in tests. */
  rng?: () => number;
  /** Injectable clock for receipt timestamps in tests. */
  now?: () => number;
  /** Optional receipt outbox sink (cloud telemetry). */
  onReceipt?: (r: SignedReceipt) => void;
}

export interface ChatResult {
  status: number;
  /** JSON body, or SSE frames when the client asked for a stream. */
  json?: unknown;
  sse?: string[];
  headers: Record<string, string>;
  receipt: SignedReceipt | null;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const MAX_TOTAL_TRIES = 12;

interface Attempt {
  cfg: UpstreamConfig;
  model: string;
  providerKey: string | null;
  label: string;
  upstream: string;
  timeoutMs: number | null;
}

/** Resolve a target's provider key: config.credentials[name], else the forwarded
 *  key when the target matches the caller's default upstream, else null. */
function resolveKey(
  target: RouteTarget,
  config: GatewayConfig,
  forwarded: string | null,
): string | null {
  const name = target.credentialName ?? target.upstream;
  const fromConfig = config.credentials[name] || config.credentials[target.upstream];
  if (fromConfig) return fromConfig;
  if (target.upstream === config.defaultUpstream) return forwarded;
  return null;
}

/** Build the ordered attempt list from a resolved route. */
function buildAttempts(
  route: GatewayRoute,
  config: GatewayConfig,
  forwarded: string | null,
  rng: () => number,
): Attempt[] {
  const ordered = orderTargets(route.strategy, route.targets, rng);
  const attempts: Attempt[] = [];
  for (const target of ordered) {
    const cfg = targetToUpstreamConfig(target);
    if ("error" in cfg) continue;
    const providerKey = resolveKey(target, config, forwarded);
    const keyless = target.upstream === "custom" && !!target.baseUrl && isLocalBaseUrl(target.baseUrl);
    if (!providerKey && target.upstream !== "custom") continue;
    if (!providerKey && target.upstream === "custom" && !keyless) {
      // A remote custom endpoint with no key still gets tried (it may accept
      // anonymous requests); a local one definitely needs none.
    }
    attempts.push({
      cfg,
      model: target.model,
      providerKey,
      label: `${target.credentialName ?? target.upstream}:${target.model}`,
      upstream: target.credentialName ?? target.upstream,
      timeoutMs: target.timeoutMs ?? route.timeoutMs,
    });
  }
  return attempts;
}

function emptyPhase(mode: string): ReceiptGuardrailPhase {
  return { mode, decision: "allow", risk: 0, rule: null, signalCategories: [], redactions: 0 };
}

/**
 * Handle one POST /v1/chat/completions. `resolveRouteFor` lets the server inject
 * config-backed route resolution (and tests inject a fixed route).
 */
export async function handleChat(
  rawBody: string,
  headers: NodeJS.Dict<string | string[]>,
  deps: GatewayDeps,
): Promise<ChatResult> {
  const rng = deps.rng ?? Math.random;
  const nowMs = deps.now ?? Date.now;
  const startedAt = nowMs();
  const { config } = deps;
  const receiptId = randomUUID();

  const hdr = (name: string): string | null => {
    const v = headers[name];
    return typeof v === "string" ? v : Array.isArray(v) ? (v[0] ?? null) : null;
  };

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>;
    if (!body || typeof body !== "object") throw new Error("not an object");
  } catch {
    return {
      status: 400,
      json: openAiError("request body must be a JSON object", "invalid_request_error"),
      headers: {},
      receipt: null,
    };
  }

  const requestedModel = typeof body.model === "string" ? body.model : null;
  const wantsStream = body.stream === true;
  const bodySha256 = sha256Hex(rawBody);
  const forwarded = forwardedProviderKey(headers);

  // --- Resolve routing (config route by alias, else a direct passthrough) ---
  let route: GatewayRoute | null = null;
  if (requestedModel) {
    route = config.routes.find((r) => r.enabled && r.alias === requestedModel) ?? null;
  }
  const routeAlias = route?.alias ?? null;

  let attempts: Attempt[];
  if (route) {
    attempts = buildAttempts(route, config, forwarded, rng);
    if (attempts.length === 0) {
      return {
        status: 400,
        json: openAiError(
          `route "${route.alias}" has no usable target. Add a credential for one of its providers.`,
          "invalid_request_error",
        ),
        headers: {},
        receipt: null,
      };
    }
  } else {
    // Direct: the caller's model, the default upstream, its configured or
    // forwarded key.
    const upstream = config.defaultUpstream;
    const cfg = targetToUpstreamConfig({ upstream: upstream as RouteTarget["upstream"], model: requestedModel ?? "" });
    if ("error" in cfg) {
      return {
        status: 400,
        json: openAiError(`defaultUpstream "${upstream}" is not a valid upstream kind`, "invalid_request_error"),
        headers: {},
        receipt: null,
      };
    }
    const providerKey = config.credentials[upstream] || forwarded;
    attempts = [
      { cfg, model: requestedModel ?? "", providerKey, label: `${upstream}:${requestedModel ?? ""}`, upstream, timeoutMs: config.timeoutMs },
    ];
  }

  const retryCount = route?.retryCount ?? config.retries.attempts;

  // --- Prompt-phase guardrails ---
  const gc = config.guardrails;
  let promptPhase = emptyPhase(gc.prompt);
  let promptRedacted: Record<string, unknown> | null = null;
  if (gc.prompt !== "off") {
    const pr = evaluatePrompt(body.messages, gc);
    const action = resolveAction(pr, gc.prompt, gc.holdAction);
    promptPhase = {
      mode: gc.prompt,
      decision: pr.decision,
      risk: pr.risk,
      rule: pr.rule,
      signalCategories: pr.signalCategories,
      redactions: action === "redact" ? pr.redactions : 0,
    };
    if (action === "block") {
      const err = pr.decision === "hold" ? heldError(pr.reason) : blockedError(pr.reason);
      const status = 403;
      const receipt = buildReceipt({
        deps, receiptId, startedAt, requestedModel, wantsStream, bodySha256,
        routeAlias, strategy: route?.strategy ?? null, served: null, attempts: 0,
        prompt: promptPhase, completion: null, cache: "miss",
        responseStatus: status, responseBodySha256: sha256Hex(JSON.stringify(err)),
        inputTokens: null, outputTokens: null, upstreamMs: null,
      });
      return finalize({ status, json: err, headers: guardHeaders(promptPhase, null), receipt }, deps);
    }
    if (action === "redact" && pr.redactions > 0) {
      promptRedacted = pr.redacted;
      if (Array.isArray((promptRedacted as { messages?: unknown }).messages)) {
        body = { ...body, messages: (promptRedacted as { messages: unknown }).messages };
      }
    }
  }

  // --- Cache read ---
  const targetFingerprint = routeAlias ?? `${attempts[0]!.upstream}:${attempts[0]!.model}`;
  const cacheControl = (hdr("x-axiorank-cache") ?? "").toLowerCase();
  const cacheOn = deps.cache != null && config.cache.enabled && requestedModel != null;
  // `bypass` skips both the read and the write, so it never computes a key.
  const key = cacheOn && cacheControl !== "bypass" ? cacheKey(body, targetFingerprint) : null;
  let cacheState: "hit" | "miss" | "bypass" = cacheOn && cacheControl !== "bypass" ? "miss" : "bypass";
  let completion: ChatCompletion | null = null;
  let servedLabel: string | null = null;
  if (key && cacheControl !== "refresh") {
    const cached = deps.cache!.get(key);
    if (cached) {
      completion = cached;
      cacheState = "hit";
      servedLabel = "cache";
    }
  }

  // --- Forward with failover + same-target retries + per-attempt timeout ---
  let served: Attempt | null = null;
  let attemptCount = 0;
  let upstreamStartedAt = 0;
  let upstreamMs: number | null = null;
  let lastErr = "no upstream target";
  if (!completion) {
    const baseBody: Record<string, unknown> = wantsStream && gc.completion !== "off" && gc.completion !== "observe"
      ? { ...body, stream: false } // buffered-secure: force non-stream to govern
      : { ...body };
    outer: for (let i = 0; i < attempts.length; i++) {
      const att = attempts[i]!;
      const isLastTarget = i === attempts.length - 1;
      const target = buildUpstreamTarget(att.cfg, "chat/completions", att.providerKey);
      const upstreamHeaders = { ...target.headers, ...passthroughHeaders(headers) };
      const attBody = att.model ? JSON.stringify({ ...baseBody, model: att.model }) : JSON.stringify(baseBody);
      for (let retry = 0; retry <= retryCount; retry++) {
        if (attemptCount >= MAX_TOTAL_TRIES) break outer;
        attemptCount++;
        const isFinal = (isLastTarget && retry === retryCount) || attemptCount >= MAX_TOTAL_TRIES;
        const ac = att.timeoutMs != null ? new AbortController() : null;
        const timer = ac ? setTimeout(() => ac.abort(), att.timeoutMs!) : null;
        let res: Response;
        try {
          upstreamStartedAt = nowMs();
          res = await fetch(target.url, {
            method: "POST",
            headers: upstreamHeaders,
            body: attBody,
            ...(ac ? { signal: ac.signal } : {}),
          });
        } catch (e) {
          lastErr = (e as Error).name === "AbortError" && att.timeoutMs != null
            ? `timed out after ${att.timeoutMs}ms`
            : (e as Error).message;
          if (isFinal) return upstreamFail(lastErr, deps, receiptId, startedAt, requestedModel, wantsStream, bodySha256, routeAlias, route?.strategy ?? null, promptPhase, attemptCount, gc.completion);
          if (retry < retryCount) await sleep(retryBackoffMs(retry, rng));
          continue;
        } finally {
          if (timer) clearTimeout(timer);
        }
        if (!res.ok && isRetryableStatus(res.status) && !isFinal) {
          lastErr = `upstream returned ${res.status}`;
          try { await res.body?.cancel(); } catch { /* ignore */ }
          if (retry < retryCount) await sleep(retryBackoffMs(retry, rng));
          continue;
        }
        // Serve this response.
        upstreamMs = upstreamStartedAt ? nowMs() - upstreamStartedAt : null;
        served = att;
        servedLabel = att.label;
        const text = await res.text();
        if (!res.ok) {
          // Provider error: forward its body + status unchanged.
          const receipt = buildReceipt({
            deps, receiptId, startedAt, requestedModel, wantsStream, bodySha256,
            routeAlias, strategy: route?.strategy ?? null, served: { upstream: att.upstream, model: att.model }, attempts: attemptCount,
            prompt: promptPhase, completion: null, cache: cacheState,
            responseStatus: res.status, responseBodySha256: sha256Hex(text),
            inputTokens: null, outputTokens: null, upstreamMs,
          });
          return finalize({ status: res.status, json: safeJson(text), headers: routeHeaders(routeAlias, servedLabel, attemptCount, cacheState, promptPhase, null), receipt }, deps);
        }
        try {
          completion = JSON.parse(text) as ChatCompletion;
        } catch {
          // Non-JSON 200 (unusual). Forward verbatim, no completion guardrails.
          const receipt = buildReceipt({
            deps, receiptId, startedAt, requestedModel, wantsStream, bodySha256,
            routeAlias, strategy: route?.strategy ?? null, served: { upstream: att.upstream, model: att.model }, attempts: attemptCount,
            prompt: promptPhase, completion: null, cache: cacheState,
            responseStatus: 200, responseBodySha256: sha256Hex(text), inputTokens: null, outputTokens: null, upstreamMs,
          });
          return finalize({ status: 200, json: safeJson(text), headers: routeHeaders(routeAlias, servedLabel, attemptCount, cacheState, promptPhase, null), receipt }, deps);
        }
        break outer;
      }
    }
    if (!completion || !served) {
      return upstreamFail(lastErr, deps, receiptId, startedAt, requestedModel, wantsStream, bodySha256, routeAlias, route?.strategy ?? null, promptPhase, attemptCount, gc.completion);
    }
  }

  // --- Completion-phase guardrails ---
  const usage = extractUsage(completion);
  let completionPhase: ReceiptGuardrailPhase | null = null;
  let governanceClean = true;
  if (gc.completion !== "off" && Array.isArray(completion.choices)) {
    for (const choice of completion.choices) {
      if (!choice.message) continue;
      const text = contentToText(choice.message.content);
      if (!text) continue;
      const out = evaluateCompletion(text, gc);
      const action = resolveAction(out, gc.completion, gc.holdAction);
      completionPhase = {
        mode: gc.completion,
        decision: out.decision,
        risk: out.risk,
        rule: out.rule,
        signalCategories: out.signalCategories,
        redactions: action === "redact" ? out.redactions : 0,
      };
      if (action === "block") {
        governanceClean = false;
        choice.message.content = `[withheld by AxioRank gateway: ${out.reason}]`;
        if (choice.finish_reason == null || choice.finish_reason === "stop") choice.finish_reason = "content_filter";
      } else if (action === "redact" && out.redactedText !== text) {
        governanceClean = false;
        choice.message.content = out.redactedText;
      }
    }
  }

  // --- Cache write (never on a bypass, since `key` is null then) ---
  if (key && deps.cache && cacheState !== "hit" && governanceClean) {
    deps.cache.set(key, completion, config.cache.ttlSeconds);
    if (cacheControl === "refresh") cacheState = "miss";
  }

  const receipt = buildReceipt({
    deps, receiptId, startedAt, requestedModel, wantsStream, bodySha256,
    routeAlias, strategy: route?.strategy ?? null,
    served: served ? { upstream: served.upstream, model: served.model } : null,
    attempts: attemptCount, prompt: promptPhase, completion: completionPhase, cache: cacheState,
    responseStatus: 200, responseBodySha256: sha256Hex(JSON.stringify(completion)),
    inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, upstreamMs,
  });

  const outHeaders = routeHeaders(routeAlias, servedLabel, attemptCount, cacheOn ? cacheState : null, promptPhase, completionPhase);
  if (wantsStream) {
    return finalize({ status: 200, sse: chatCompletionToSse(completion), headers: { ...outHeaders, "content-type": "text/event-stream", "cache-control": "no-cache" }, receipt }, deps);
  }
  return finalize({ status: 200, json: completion, headers: outHeaders, receipt }, deps);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function guardHeaders(prompt: ReceiptGuardrailPhase, completion: ReceiptGuardrailPhase | null): Record<string, string> {
  const risk = Math.max(prompt.risk, completion?.risk ?? 0);
  const cats = [...new Set([...prompt.signalCategories, ...(completion?.signalCategories ?? [])])];
  const headers: Record<string, string> = { "x-axiorank-risk": String(risk) };
  if (cats.length) headers["x-axiorank-signals"] = cats.join(",");
  const redactions = prompt.redactions + (completion?.redactions ?? 0);
  if (redactions > 0) headers["x-axiorank-redactions"] = String(redactions);
  return headers;
}

function routeHeaders(
  alias: string | null,
  servedLabel: string | null,
  attempts: number,
  cache: "hit" | "miss" | "bypass" | null,
  prompt: ReceiptGuardrailPhase,
  completion: ReceiptGuardrailPhase | null,
): Record<string, string> {
  const headers = guardHeaders(prompt, completion);
  if (alias) {
    headers["x-axiorank-route"] = alias;
    if (servedLabel) headers["x-axiorank-route-target"] = servedLabel;
    headers["x-axiorank-route-attempts"] = String(attempts);
  }
  if (cache) headers["x-axiorank-cache"] = cache;
  return headers;
}

interface ReceiptArgs {
  deps: GatewayDeps;
  receiptId: string;
  startedAt: number;
  requestedModel: string | null;
  wantsStream: boolean;
  bodySha256: string;
  routeAlias: string | null;
  strategy: "failover" | "cost" | "round_robin" | null;
  served: { upstream: string; model: string } | null;
  attempts: number;
  prompt: ReceiptGuardrailPhase;
  completion: ReceiptGuardrailPhase | null;
  cache: "hit" | "miss" | "bypass";
  responseStatus: number;
  responseBodySha256: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  upstreamMs: number | null;
}

function buildReceipt(a: ReceiptArgs): SignedReceipt {
  const nowMs = a.deps.now ?? Date.now;
  const chain = a.deps.log ? a.deps.log.nextChain() : { seq: 0, prevReceiptHash: GENESIS_PREV_HASH };
  const payload: GatewayReceiptPayload = {
    receiptVersion: 1,
    kind: RECEIPT_KIND,
    id: a.receiptId,
    ts: new Date(nowMs()).toISOString(),
    gateway: { pkg: "@axiorank/gateway", version: a.deps.version },
    request: { endpoint: "chat.completions", modelRequested: a.requestedModel, stream: a.wantsStream, bodySha256: a.bodySha256 },
    route: { alias: a.routeAlias, strategy: a.strategy, served: a.served, attempts: a.attempts },
    guardrails: { prompt: a.prompt, completion: a.completion },
    cache: a.cache,
    response: { status: a.responseStatus, bodySha256: a.responseBodySha256, inputTokens: a.inputTokens, outputTokens: a.outputTokens },
    latencyMs: { total: nowMs() - a.startedAt, upstream: a.upstreamMs },
    chain,
    keyId: a.deps.key.keyId,
    algorithm: "EdDSA",
  };
  return signReceipt(payload, a.deps.key);
}

/** Append the receipt to the log + outbox and stamp its id header. */
function finalize(result: ChatResult, deps: GatewayDeps): ChatResult {
  if (result.receipt && deps.config.receipts.enabled) {
    deps.log?.append(result.receipt);
    deps.onReceipt?.(result.receipt);
    result.headers["x-axiorank-receipt-id"] = result.receipt.id;
    if (deps.config.receipts.header === "full" && !result.sse) {
      const b64 = Buffer.from(JSON.stringify(result.receipt)).toString("base64url");
      result.headers["x-axiorank-receipt"] = b64;
    }
  }
  return result;
}

function upstreamFail(
  reason: string,
  deps: GatewayDeps,
  receiptId: string,
  startedAt: number,
  requestedModel: string | null,
  wantsStream: boolean,
  bodySha256: string,
  routeAlias: string | null,
  strategy: "failover" | "cost" | "round_robin" | null,
  prompt: ReceiptGuardrailPhase,
  attempts: number,
  completionMode: string,
): ChatResult {
  void completionMode;
  const err = openAiError(`all upstream targets failed: ${reason}`, "api_error");
  const receipt = buildReceipt({
    deps, receiptId, startedAt, requestedModel, wantsStream, bodySha256,
    routeAlias, strategy, served: null, attempts, prompt, completion: null, cache: "miss",
    responseStatus: 502, responseBodySha256: sha256Hex(JSON.stringify(err)),
    inputTokens: null, outputTokens: null, upstreamMs: null,
  });
  return finalize({ status: 502, json: err, headers: routeHeaders(routeAlias, null, attempts, null, prompt, null), receipt }, deps);
}

/** Re-export for the server + tests to resolve a raw route object. */
export { parseRoute };
