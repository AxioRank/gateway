import type { IncomingMessage } from "node:http";

/** 10 MB inbound body cap: a chat request is small, and this bounds abuse. */
const MAX_BODY_BYTES = 10 * 1024 * 1024;

/** Read a request body to a string, enforcing the size cap. */
export function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Which provider headers to forward upstream verbatim (never ours). */
const FORWARD_HEADERS = ["openai-organization", "openai-project", "openai-beta"];

/** Pick the forwardable provider headers from an inbound request. */
export function passthroughHeaders(headers: NodeJS.Dict<string | string[]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of FORWARD_HEADERS) {
    const v = headers[h];
    if (typeof v === "string") out[h] = v;
    else if (Array.isArray(v) && v[0]) out[h] = v[0];
  }
  return out;
}

/** The provider key a caller forwarded in Authorization (Bearer ...) or api-key. */
export function forwardedProviderKey(headers: NodeJS.Dict<string | string[]>): string | null {
  const auth = headers["authorization"];
  const bearer = typeof auth === "string" ? auth : Array.isArray(auth) ? auth[0] : null;
  if (bearer && /^Bearer\s+/i.test(bearer)) return bearer.replace(/^Bearer\s+/i, "").trim();
  const apiKey = headers["api-key"];
  if (typeof apiKey === "string") return apiKey;
  return null;
}
