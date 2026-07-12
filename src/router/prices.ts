/**
 * A compact model price snapshot (USD per 1k tokens) for the `cost` routing
 * strategy. Kept in lockstep with the hosted catalog (apps/web/lib/spend/
 * model-catalog.ts, prices verified 2026-07); it does not need every model,
 * only enough to rank common targets cheapest-first. An unpriced model returns
 * null and sorts last, exactly like the hosted gateway, so cost routing
 * degrades gracefully.
 */

export interface ModelPrice {
  inputPer1kUsd: number;
  outputPer1kUsd: number;
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  // OpenAI
  "gpt-5.5": { inputPer1kUsd: 0.005, outputPer1kUsd: 0.03 },
  "gpt-5.4": { inputPer1kUsd: 0.0025, outputPer1kUsd: 0.015 },
  "gpt-5.4-mini": { inputPer1kUsd: 0.00075, outputPer1kUsd: 0.0045 },
  "gpt-5.4-nano": { inputPer1kUsd: 0.0002, outputPer1kUsd: 0.00125 },
  "gpt-4o": { inputPer1kUsd: 0.0025, outputPer1kUsd: 0.01 },
  "gpt-4o-mini": { inputPer1kUsd: 0.00015, outputPer1kUsd: 0.0006 },
  "gpt-4.1": { inputPer1kUsd: 0.002, outputPer1kUsd: 0.008 },
  "gpt-4.1-mini": { inputPer1kUsd: 0.0004, outputPer1kUsd: 0.0016 },
  "gpt-4.1-nano": { inputPer1kUsd: 0.0001, outputPer1kUsd: 0.0004 },
  "o4-mini": { inputPer1kUsd: 0.0011, outputPer1kUsd: 0.0044 },
  // Anthropic
  "claude-fable-5": { inputPer1kUsd: 0.01, outputPer1kUsd: 0.05 },
  "claude-opus-4-8": { inputPer1kUsd: 0.005, outputPer1kUsd: 0.025 },
  "claude-sonnet-4-6": { inputPer1kUsd: 0.003, outputPer1kUsd: 0.015 },
  "claude-sonnet-4-5": { inputPer1kUsd: 0.003, outputPer1kUsd: 0.015 },
  "claude-haiku-4-5": { inputPer1kUsd: 0.001, outputPer1kUsd: 0.005 },
  // Google
  "gemini-3.5-flash": { inputPer1kUsd: 0.0015, outputPer1kUsd: 0.009 },
  "gemini-3.1-flash-lite": { inputPer1kUsd: 0.00025, outputPer1kUsd: 0.0015 },
  "gemini-2.5-pro": { inputPer1kUsd: 0.00125, outputPer1kUsd: 0.01 },
  "gemini-2.5-flash": { inputPer1kUsd: 0.0003, outputPer1kUsd: 0.0025 },
  "gemini-2.5-flash-lite": { inputPer1kUsd: 0.0001, outputPer1kUsd: 0.0004 },
  // Open models (via Groq / Together / Fireworks / OpenRouter)
  "llama-3.3-70b-versatile": { inputPer1kUsd: 0.00059, outputPer1kUsd: 0.00079 },
  "llama-3.1-8b-instant": { inputPer1kUsd: 0.00005, outputPer1kUsd: 0.00008 },
  "llama-4-maverick": { inputPer1kUsd: 0.00015, outputPer1kUsd: 0.0006 },
  "gpt-oss-120b": { inputPer1kUsd: 0.00015, outputPer1kUsd: 0.0006 },
  "gpt-oss-20b": { inputPer1kUsd: 0.000075, outputPer1kUsd: 0.0003 },
  "qwen3-32b": { inputPer1kUsd: 0.00029, outputPer1kUsd: 0.00059 },
  "qwen3-coder": { inputPer1kUsd: 0.00022, outputPer1kUsd: 0.0018 },
  "kimi-k2.6": { inputPer1kUsd: 0.0012, outputPer1kUsd: 0.0045 },
  "glm-5.2": { inputPer1kUsd: 0.0014, outputPer1kUsd: 0.0044 },
  "minimax-m3": { inputPer1kUsd: 0.0003, outputPer1kUsd: 0.0012 },
  // First-party provider APIs
  "deepseek-chat": { inputPer1kUsd: 0.00014, outputPer1kUsd: 0.00028 },
  "deepseek-v4-flash": { inputPer1kUsd: 0.00014, outputPer1kUsd: 0.00028 },
  "deepseek-v4-pro": { inputPer1kUsd: 0.000435, outputPer1kUsd: 0.00087 },
  "mistral-large-latest": { inputPer1kUsd: 0.0005, outputPer1kUsd: 0.0015 },
  "mistral-small-latest": { inputPer1kUsd: 0.00015, outputPer1kUsd: 0.0006 },
  "codestral-latest": { inputPer1kUsd: 0.0003, outputPer1kUsd: 0.0009 },
  "grok-4.3": { inputPer1kUsd: 0.00125, outputPer1kUsd: 0.0025 },
  "sonar-pro": { inputPer1kUsd: 0.003, outputPer1kUsd: 0.015 },
};

const PREFIXES = new Set([
  "us", "eu", "apac", "global",
  "anthropic", "openai", "google", "meta", "mistral", "cohere",
  "azure", "bedrock", "vertex",
]);

/** Normalize a raw model id to the catalog key. Mirrors the hosted logic. */
export function canonicalModelId(raw: string): string {
  let id = raw.trim().toLowerCase();
  if (!id) return "";
  const slash = id.lastIndexOf("/");
  if (slash !== -1) id = id.slice(slash + 1);
  const parts = id.split(".");
  while (parts.length > 1 && PREFIXES.has(parts[0]!)) parts.shift();
  id = parts.join(".");
  id = id
    .replace(/-v\d+:\d+$/, "")
    .replace(/@.+$/, "")
    .replace(/-\d{4}-\d{2}-\d{2}$/, "")
    .replace(/-\d{8}$/, "");
  return id;
}

/**
 * Blended price signal (input + output USD per 1k tokens) for a model, or null
 * when the model is unpriced. Used to rank targets cheapest-first under `cost`.
 */
export function targetCostScore(model: string): number | null {
  const price = MODEL_PRICES[canonicalModelId(model)];
  return price ? price.inputPer1kUsd + price.outputPer1kUsd : null;
}
