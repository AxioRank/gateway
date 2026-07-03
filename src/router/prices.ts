/**
 * A compact model price snapshot (USD per 1k tokens) for the `cost` routing
 * strategy. Mirrors the shape of the hosted catalog (apps/web/lib/spend/
 * model-prices.ts); it does not need every model, only enough to rank common
 * targets cheapest-first. An unpriced model returns null and sorts last, exactly
 * like the hosted gateway, so cost routing degrades gracefully.
 */

export interface ModelPrice {
  inputPer1kUsd: number;
  outputPer1kUsd: number;
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  // OpenAI
  "gpt-4o": { inputPer1kUsd: 0.0025, outputPer1kUsd: 0.01 },
  "gpt-4o-mini": { inputPer1kUsd: 0.00015, outputPer1kUsd: 0.0006 },
  "gpt-4.1": { inputPer1kUsd: 0.002, outputPer1kUsd: 0.008 },
  "gpt-4.1-mini": { inputPer1kUsd: 0.0004, outputPer1kUsd: 0.0016 },
  "gpt-4.1-nano": { inputPer1kUsd: 0.0001, outputPer1kUsd: 0.0004 },
  "o4-mini": { inputPer1kUsd: 0.0011, outputPer1kUsd: 0.0044 },
  // Anthropic
  "claude-opus-4-8": { inputPer1kUsd: 0.005, outputPer1kUsd: 0.025 },
  "claude-sonnet-4-5": { inputPer1kUsd: 0.003, outputPer1kUsd: 0.015 },
  "claude-haiku-4-5": { inputPer1kUsd: 0.001, outputPer1kUsd: 0.005 },
  // Google
  "gemini-2.5-pro": { inputPer1kUsd: 0.00125, outputPer1kUsd: 0.01 },
  "gemini-2.5-flash": { inputPer1kUsd: 0.0003, outputPer1kUsd: 0.0025 },
  // Open models (via Groq / Together / Fireworks / OpenRouter)
  "llama-3.3-70b-versatile": { inputPer1kUsd: 0.00059, outputPer1kUsd: 0.00079 },
  "llama-3.1-8b-instant": { inputPer1kUsd: 0.00005, outputPer1kUsd: 0.00008 },
  "deepseek-chat": { inputPer1kUsd: 0.00027, outputPer1kUsd: 0.0011 },
  "mistral-large-latest": { inputPer1kUsd: 0.002, outputPer1kUsd: 0.006 },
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
