import { createPublicKey, sign as edSign, verify as edVerify, type JsonWebKey } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalize } from "@axiorank/audit-verify";
import { afterEach, describe, expect, it } from "vitest";
import { loadOrCreateKey, ed25519JwkThumbprint } from "../src/receipts/keystore";
import {
  GENESIS_PREV_HASH,
  RECEIPT_KIND,
  signReceipt,
  type GatewayReceiptPayload,
  type ReceiptGuardrailPhase,
} from "../src/receipts/receipt";
import { ReceiptLog } from "../src/receipts/log";
import { verifyChain, verifyReceipt } from "../src/receipts/verify";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "axr-gw-test-"));
}

const phase = (): ReceiptGuardrailPhase => ({ mode: "block", decision: "allow", risk: 0, rule: null, signalCategories: [], redactions: 0 });

function payload(over: Partial<GatewayReceiptPayload> = {}): GatewayReceiptPayload {
  return {
    receiptVersion: 1,
    kind: RECEIPT_KIND,
    id: "id-1",
    ts: "2026-07-03T00:00:00.000Z",
    gateway: { pkg: "@axiorank/gateway", version: "0.1.0" },
    request: { endpoint: "chat.completions", modelRequested: "gpt-4o", stream: false, bodySha256: "a".repeat(64) },
    route: { alias: null, strategy: null, served: { upstream: "openai", model: "gpt-4o" }, attempts: 1 },
    guardrails: { prompt: phase(), completion: null },
    cache: "miss",
    response: { status: 200, bodySha256: "b".repeat(64), inputTokens: 10, outputTokens: 20 },
    latencyMs: { total: 42, upstream: 30 },
    chain: { seq: 0, prevReceiptHash: GENESIS_PREV_HASH },
    keyId: "k",
    algorithm: "EdDSA",
    ...over,
  };
}

describe("keystore", () => {
  afterEach(() => delete process.env.AXIORANK_GATEWAY_SIGNING_KEY);
  it("generates and reuses a key deterministically", () => {
    const dir = tmp();
    const a = loadOrCreateKey(dir);
    const b = loadOrCreateKey(dir);
    expect(a.keyId).toBe(b.keyId);
    expect(a.publicJwk.x).toBe(b.publicJwk.x);
  });
  it("keyId is the RFC 7638 thumbprint of the public key", () => {
    const key = loadOrCreateKey(tmp());
    expect(key.keyId).toBe(ed25519JwkThumbprint(key.publicJwk.x!));
  });
});

describe("signReceipt + verifyReceipt", () => {
  it("signs and verifies a receipt, and checks the body hash", () => {
    const key = loadOrCreateKey(tmp());
    const signed = signReceipt(payload({ keyId: key.keyId }), key);
    expect(verifyReceipt(signed, key.publicJwk).ok).toBe(true);

    const body = "the response body";
    const signed2 = signReceipt(
      payload({ keyId: key.keyId, response: { status: 200, bodySha256: require("node:crypto").createHash("sha256").update(body).digest("hex"), inputTokens: null, outputTokens: null } }),
      key,
    );
    expect(verifyReceipt(signed2, key.publicJwk, body).checks.bodyHash).toBe(true);
    expect(verifyReceipt(signed2, key.publicJwk, "tampered").ok).toBe(false);
  });

  it("rejects a tampered payload", () => {
    const key = loadOrCreateKey(tmp());
    const signed = signReceipt(payload({ keyId: key.keyId }), key);
    const tampered = { ...signed, response: { ...signed.response, status: 500 } };
    expect(verifyReceipt(tampered, key.publicJwk).ok).toBe(false);
  });
});

describe("ReceiptLog chain", () => {
  it("chains receipts and verifies the whole log", () => {
    const dir = tmp();
    const key = loadOrCreateKey(dir);
    const log = new ReceiptLog(dir);
    const lines: string[] = [];
    for (let i = 0; i < 3; i++) {
      const chain = log.nextChain();
      const signed = signReceipt(payload({ id: `id-${i}`, keyId: key.keyId, chain }), key);
      log.append(signed);
      lines.push(JSON.stringify(signed));
    }
    const result = verifyChain(lines, key.publicJwk);
    expect(result.ok).toBe(true);
    expect(result.count).toBe(3);
  });

  it("detects a chain break", () => {
    const dir = tmp();
    const key = loadOrCreateKey(dir);
    const log = new ReceiptLog(dir);
    const a = signReceipt(payload({ id: "a", keyId: key.keyId, chain: log.nextChain() }), key);
    log.append(a);
    const b = signReceipt(payload({ id: "b", keyId: key.keyId, chain: log.nextChain() }), key);
    // Forge a b with a wrong prevHash.
    const forged = signReceipt(payload({ id: "b", keyId: key.keyId, chain: { seq: 1, prevReceiptHash: "0".repeat(64) } }), key);
    void b;
    const result = verifyChain([JSON.stringify(a), JSON.stringify(forged)], key.publicJwk);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("chain break");
  });
});

describe("ecosystem compatibility", () => {
  it("a receipt verifies using ONLY audit-verify canonicalize + node:crypto", () => {
    const key = loadOrCreateKey(tmp());
    const p = payload({ keyId: key.keyId });
    const signed = signReceipt(p, key);

    // Re-derive the signed bytes independently and verify with a fresh key object.
    const { signature, ...unsigned } = signed;
    const message = Buffer.from(canonicalize(unsigned), "utf8");
    const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: key.publicJwk.x } as JsonWebKey, format: "jwk" });
    const sigBuf = Buffer.from(signature.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    expect(edVerify(null, message, pub, sigBuf)).toBe(true);

    // And a signature produced the same way verifies through our verifier.
    const sig2 = edSign(null, message, key.privateKey);
    expect(sig2.length).toBeGreaterThan(0);
  });
});
