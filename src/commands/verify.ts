import { readFileSync } from "node:fs";
import { loadConfig } from "../config/load";
import { loadOrCreateKey } from "../receipts/keystore";
import { verifyChain, verifyReceipt } from "../receipts/verify";
import type { SignedReceipt } from "../receipts/receipt";

/**
 * Verify a single receipt (JSON, base64url, or "-" for stdin) or a whole
 * receipts.jsonl chain. Uses the local public key by default, or a JWKS from
 * --jwks (a path or URL). Exit 0 on success, 1 on failure.
 */
export async function verify(args: string[], flags: Record<string, string | boolean>): Promise<void> {
  const target = args[0];
  if (!target) {
    console.error("usage: axiorank-gateway verify <receipt.json | receipts.jsonl | - > [--jwks <path|url>] [--body <file>] [--json]");
    process.exit(1);
  }

  const jwk = await resolveJwk(flags);
  const asJson = flags.json === true;

  const text = target === "-" ? readStdin() : readFileSync(target, "utf8");
  const isChain = target.endsWith(".jsonl") || text.trimStart().split("\n").length > 1;

  if (isChain) {
    const result = verifyChain(text.split("\n"), jwk);
    if (asJson) console.log(JSON.stringify(result, null, 2));
    else if (result.ok) console.log(`receipt chain valid (${result.count} receipts, key ${short(result.keyId)})`);
    else console.error(`chain INVALID: ${result.reason}`);
    process.exit(result.ok ? 0 : 1);
  }

  const receipt = parseReceipt(text);
  const body = typeof flags.body === "string" ? readFileSync(flags.body, "utf8") : undefined;
  const result = verifyReceipt(receipt, jwk, body);
  if (asJson) console.log(JSON.stringify(result, null, 2));
  else if (result.ok) console.log(`receipt ${short(receipt.id)} valid (signed by ${short(receipt.keyId)})`);
  else console.error(`receipt INVALID: ${result.reason}`);
  process.exit(result.ok ? 0 : 1);
}

function parseReceipt(text: string): SignedReceipt {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed) as SignedReceipt;
  // base64url of the receipt JSON (the x-axiorank-receipt header value).
  const decoded = Buffer.from(trimmed, "base64url").toString("utf8");
  return JSON.parse(decoded) as SignedReceipt;
}

async function resolveJwk(flags: Record<string, string | boolean>): Promise<Record<string, string>> {
  if (typeof flags.jwks === "string") {
    const raw = /^https?:\/\//.test(flags.jwks)
      ? await (await fetch(flags.jwks)).text()
      : readFileSync(flags.jwks, "utf8");
    const parsed = JSON.parse(raw) as { keys?: Array<Record<string, string>> } | Record<string, string>;
    const key = "keys" in parsed && Array.isArray(parsed.keys) ? parsed.keys[0] : (parsed as Record<string, string>);
    if (!key?.x) throw new Error("no Ed25519 public key in the provided JWKS");
    return key;
  }
  const { config } = loadConfig(typeof flags.config === "string" ? flags.config : undefined);
  return loadOrCreateKey(config.receipts.dir).publicJwk;
}

function readStdin(): string {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function short(id: string | null): string {
  return id ? id.slice(0, 8) : "unknown";
}
