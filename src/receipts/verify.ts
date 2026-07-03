import { createHash, createPublicKey, verify as edVerify, type JsonWebKey } from "node:crypto";
import { canonicalize } from "@axiorank/audit-verify";
import {
  GENESIS_PREV_HASH,
  RECEIPT_KIND,
  type SignedReceipt,
} from "./receipt";

/**
 * Offline verification of a Gateway Receipt (or a whole receipts.jsonl chain).
 * Checks the detached Ed25519 signature over canonicalize(payload) against a
 * public JWK, and, for a log, that the seq increases by one and each
 * prevReceiptHash matches the sha256 of the previous signed line. Uses only
 * node:crypto plus @axiorank/audit-verify's canonicalize, so a third party can
 * verify without trusting this package's own signing code.
 */

export interface VerifyChecks {
  kind: boolean;
  signature: boolean;
  /** Response body hash matched (only when a body was provided). */
  bodyHash: boolean | null;
}

export interface VerifyResult {
  ok: boolean;
  checks: VerifyChecks;
  reason: string | null;
}

function base64urlToBuffer(s: string): Buffer {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

function publicKeyFromJwk(jwk: Record<string, string>) {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: jwk.x } as JsonWebKey, format: "jwk" });
}

/** Verify one receipt's signature (and optionally its response body hash). */
export function verifyReceipt(
  receipt: SignedReceipt,
  jwk: Record<string, string>,
  responseBody?: string,
): VerifyResult {
  const checks: VerifyChecks = { kind: receipt.kind === RECEIPT_KIND, signature: false, bodyHash: null };
  if (!checks.kind) return { ok: false, checks, reason: "unexpected receipt kind" };

  const { signature, ...payload } = receipt;
  try {
    const message = Buffer.from(canonicalize(payload), "utf8");
    checks.signature = edVerify(null, message, publicKeyFromJwk(jwk), base64urlToBuffer(signature));
  } catch (e) {
    return { ok: false, checks, reason: `signature check failed: ${(e as Error).message}` };
  }
  if (!checks.signature) return { ok: false, checks, reason: "signature does not verify" };

  if (responseBody !== undefined && receipt.response.bodySha256 != null) {
    const actual = createHash("sha256").update(responseBody).digest("hex");
    checks.bodyHash = actual === receipt.response.bodySha256;
    if (!checks.bodyHash) return { ok: false, checks, reason: "response body hash mismatch" };
  }
  return { ok: true, checks, reason: null };
}

export interface ChainResult {
  ok: boolean;
  count: number;
  keyId: string | null;
  reason: string | null;
}

/** Verify a receipts.jsonl chain: every signature + continuity of seq/prevHash. */
export function verifyChain(lines: string[], jwk: Record<string, string>): ChainResult {
  const receipts: SignedReceipt[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      receipts.push(JSON.parse(line) as SignedReceipt);
    } catch {
      return { ok: false, count: receipts.length, keyId: null, reason: "a receipt line is not valid JSON" };
    }
  }
  let expectedSeq = receipts[0]?.chain.seq ?? 0;
  let prevHash = receipts[0]?.chain.prevReceiptHash ?? GENESIS_PREV_HASH;
  for (const r of receipts) {
    const v = verifyReceipt(r, jwk);
    if (!v.ok) return { ok: false, count: receipts.length, keyId: r.keyId, reason: `receipt ${r.id}: ${v.reason}` };
    if (r.chain.seq !== expectedSeq) {
      return { ok: false, count: receipts.length, keyId: r.keyId, reason: `seq gap at ${r.id} (expected ${expectedSeq}, got ${r.chain.seq})` };
    }
    if (r.chain.prevReceiptHash !== prevHash) {
      return { ok: false, count: receipts.length, keyId: r.keyId, reason: `chain break at ${r.id}` };
    }
    prevHash = createHash("sha256").update(canonicalize(r)).digest("hex");
    expectedSeq = r.chain.seq + 1;
  }
  return {
    ok: true,
    count: receipts.length,
    keyId: receipts[0]?.keyId ?? null,
    reason: null,
  };
}
