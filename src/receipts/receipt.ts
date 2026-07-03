import { createHash, sign as edSign } from "node:crypto";
import { canonicalize } from "@axiorank/audit-verify";
import type { GatewayKey } from "./keystore";

/**
 * The Gateway Receipt: a signed, offline-verifiable record of what the gateway
 * did to one request. Signed exactly like the platform signs everything, a
 * detached base64url Ed25519 over `canonicalize(payload)` (JCS, RFC 8785), where
 * `canonicalize` is imported from @axiorank/audit-verify so the bytes are
 * ecosystem-compatible. HASHES ONLY, never raw prompt or completion content, and
 * signal categories only, never evidence. A blocked request gets a receipt too;
 * that is the point.
 */

export const RECEIPT_KIND = "axiorank-gateway-receipt-v1";
export const GENESIS_PREV_HASH = "0".repeat(64);

export interface ReceiptGuardrailPhase {
  mode: string;
  decision: "allow" | "deny" | "hold";
  risk: number;
  rule: string | null;
  signalCategories: string[];
  redactions: number;
}

export interface GatewayReceiptPayload {
  receiptVersion: 1;
  kind: typeof RECEIPT_KIND;
  id: string;
  ts: string;
  gateway: { pkg: "@axiorank/gateway"; version: string };
  request: {
    endpoint: "chat.completions";
    modelRequested: string | null;
    stream: boolean;
    bodySha256: string;
  };
  route: {
    alias: string | null;
    strategy: "failover" | "cost" | "round_robin" | null;
    served: { upstream: string; model: string } | null;
    attempts: number;
  };
  guardrails: {
    prompt: ReceiptGuardrailPhase;
    completion: ReceiptGuardrailPhase | null;
  };
  cache: "hit" | "miss" | "bypass";
  response: {
    status: number;
    bodySha256: string | null;
    inputTokens: number | null;
    outputTokens: number | null;
  };
  latencyMs: { total: number; upstream: number | null };
  chain: { seq: number; prevReceiptHash: string };
  cloud?: { workspaceHint: string; uploaded: boolean };
  keyId: string;
  algorithm: "EdDSA";
}

export interface SignedReceipt extends GatewayReceiptPayload {
  signature: string;
}

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** sha256 hex of a string (a request or response body). */
export function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

/** sha256 hex of a signed receipt's canonical form (the chain link). */
export function receiptHash(receipt: SignedReceipt): string {
  return createHash("sha256").update(canonicalize(receipt)).digest("hex");
}

/** Sign a receipt payload: detached Ed25519 over canonicalize(payload). */
export function signReceipt(payload: GatewayReceiptPayload, key: GatewayKey): SignedReceipt {
  const message = Buffer.from(canonicalize(payload), "utf8");
  const signature = base64url(edSign(null, message, key.privateKey));
  return { ...payload, signature };
}
