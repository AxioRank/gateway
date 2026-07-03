import { createHash } from "node:crypto";
import type { ChatCompletion } from "../http/translate";

/**
 * Exact-match, in-memory LRU + TTL response cache. Off by default. Only clean
 * (post-guardrail, allowed, non-streamed) 200s are ever stored, so a hit can
 * never leak more than the original response did. Semantic caching (near-
 * duplicate prompts) is an AxioRank Cloud feature, not here.
 */

interface Entry {
  completion: ChatCompletion;
  expiresAt: number;
}

/** Fields that change transport but not the completion, stripped from the key. */
const STRIPPED = new Set(["stream", "stream_options", "user"]);

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(",")}}`;
}

/**
 * Cache key for a request: sha256 over the normalized body (transport knobs
 * stripped, keys sorted) plus a target fingerprint (the resolved alias, or
 * upstream+model for a direct call), so editing a route changes the key.
 */
export function cacheKey(body: Record<string, unknown>, targetFingerprint: string): string {
  const normalized: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) if (!STRIPPED.has(k)) normalized[k] = v;
  return createHash("sha256")
    .update(stableStringify({ body: normalized, target: targetFingerprint }))
    .digest("hex");
}

export class ExactCache {
  private readonly map = new Map<string, Entry>();

  constructor(
    private readonly maxEntries: number,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): ChatCompletion | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.map.delete(key);
      return null;
    }
    // LRU touch: re-insert so it becomes most-recently-used.
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.completion;
  }

  set(key: string, completion: ChatCompletion, ttlSeconds: number): void {
    this.map.delete(key);
    this.map.set(key, { completion, expiresAt: this.now() + ttlSeconds * 1000 });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  get size(): number {
    return this.map.size;
  }
}
