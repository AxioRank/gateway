import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type JsonWebKey,
  type KeyObject,
} from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * The gateway's local Ed25519 signing key. Generated on first run under the
 * receipts dir (default ~/.axiorank/gateway/key.json), chmod 0600, and reused
 * after. The public half is published as JWKS so anyone can verify a receipt.
 * Override with AXIORANK_GATEWAY_SIGNING_KEY (base64 PKCS8) for fleet deploys.
 *
 * The keyId is the RFC 7638 JWK thumbprint over the public key, matching the
 * platform's kid convention so ecosystem tooling recognizes the shape.
 */

export interface GatewayKey {
  privateKey: KeyObject;
  publicKey: KeyObject;
  keyId: string;
  /** Public JWK (OKP / Ed25519) for the JWKS endpoint. */
  publicJwk: Record<string, string>;
}

interface StoredJwk {
  kty: "OKP";
  crv: "Ed25519";
  x: string;
  d?: string;
}

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** RFC 7638 thumbprint of an Ed25519 public JWK: base64url(sha256(canonical)). */
export function ed25519JwkThumbprint(x: string): string {
  const canonical = `{"crv":"Ed25519","kty":"OKP","x":"${x}"}`;
  return base64url(createHash("sha256").update(canonical).digest());
}

function publicJwkFrom(publicKey: KeyObject): { x: string; jwk: Record<string, string> } {
  const jwk = publicKey.export({ format: "jwk" }) as { x?: string };
  const x = jwk.x ?? "";
  return { x, jwk: { kty: "OKP", crv: "Ed25519", x, use: "sig", alg: "EdDSA" } };
}

/** Build a GatewayKey from an already-loaded private key. */
function fromPrivate(priv: KeyObject): GatewayKey {
  const pub = createPublicKey(priv);
  const { x, jwk } = publicJwkFrom(pub);
  return { privateKey: priv, publicKey: pub, keyId: ed25519JwkThumbprint(x), publicJwk: jwk };
}

/**
 * Load the gateway key: from AXIORANK_GATEWAY_SIGNING_KEY if set, else the stored
 * key.json under `dir`, else generate + persist a fresh one. Idempotent.
 */
export function loadOrCreateKey(dir: string): GatewayKey {
  const override = process.env.AXIORANK_GATEWAY_SIGNING_KEY;
  if (override) {
    const priv = createPrivateKey({ key: Buffer.from(override, "base64"), format: "der", type: "pkcs8" });
    return fromPrivate(priv);
  }

  const path = join(dir, "key.json");
  if (existsSync(path)) {
    const stored = JSON.parse(readFileSync(path, "utf8")) as StoredJwk;
    return fromPrivate(createPrivateKey({ key: stored as unknown as JsonWebKey, format: "jwk" }));
  }

  mkdirSync(dirname(path), { recursive: true });
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const privJwk = privateKey.export({ format: "jwk" }) as StoredJwk;
  const { x } = publicJwkFrom(publicKey);
  const stored: StoredJwk = { kty: "OKP", crv: "Ed25519", x, d: privJwk.d };
  writeFileSync(path, JSON.stringify(stored, null, 2), { mode: 0o600 });
  try {
    chmodSync(path, 0o600);
  } catch {
    // best effort on platforms without POSIX perms
  }
  return fromPrivate(privateKey);
}
