/**
 * Where a target is forwarded and how it authenticates upstream. Ported from the
 * hosted gateway (apps/web/lib/proxy/upstream.ts). The four first-class kinds are
 * the OpenAI-compatible, replayable set: `openai`, `azure`, `openrouter`, and any
 * `custom` base URL. Named PRESETS (groq, together, ollama, ...) are pure sugar
 * over `custom` and are expanded to a base URL at config-load time, so the wire
 * schema stays cloud-compatible for pull/push.
 */

export type UpstreamKind = "openai" | "azure" | "openrouter" | "custom";

export interface UpstreamConfig {
  kind: UpstreamKind;
  /** custom: base URL of an OpenAI-compatible endpoint, e.g. https://api.groq.com/openai/v1 */
  baseUrl?: string;
  /** azure: resource name -> https://{resource}.openai.azure.com */
  azureResource?: string;
  /** azure: deployment name (a path segment). */
  azureDeployment?: string;
  /** azure: api-version query param. */
  azureApiVersion?: string;
}

const OPENAI_BASE = "https://api.openai.com/v1";
const OPENROUTER_BASE = "https://openrouter.ai/api/v1";
export const DEFAULT_AZURE_API_VERSION = "2024-10-21";

/**
 * Named provider presets. Every one is an OpenAI-compatible endpoint, so it rides
 * the `custom` path. "Any provider" is honest because ANY OpenAI-compatible base
 * URL works via `custom`; these are just the ones worth a nickname. Local presets
 * (ollama, vllm, lmstudio) need no API key.
 */
export const PRESETS: Record<string, string> = {
  anthropic: "https://api.anthropic.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  groq: "https://api.groq.com/openai/v1",
  together: "https://api.together.xyz/v1",
  fireworks: "https://api.fireworks.ai/inference/v1",
  mistral: "https://api.mistral.ai/v1",
  deepseek: "https://api.deepseek.com/v1",
  xai: "https://api.x.ai/v1",
  perplexity: "https://api.perplexity.ai",
  ollama: "http://localhost:11434/v1",
  vllm: "http://localhost:8000/v1",
  lmstudio: "http://localhost:1234/v1",
};

/** True when a preset base URL points at localhost (no API key required). */
export function isLocalBaseUrl(baseUrl: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(baseUrl);
}

/**
 * Build the upstream URL + auth headers for an OpenAI-compatible path such as
 * `chat/completions`. Azure authenticates with an `api-key` header and a
 * deployment-scoped path; everyone else uses `Authorization: Bearer`.
 */
export function buildUpstreamTarget(
  cfg: UpstreamConfig,
  path: string,
  providerKey: string | null,
): { url: string; headers: Record<string, string> } {
  const headers: Record<string, string> = { "content-type": "application/json" };
  switch (cfg.kind) {
    case "azure": {
      const url = `https://${cfg.azureResource}.openai.azure.com/openai/deployments/${cfg.azureDeployment}/${path}?api-version=${cfg.azureApiVersion ?? DEFAULT_AZURE_API_VERSION}`;
      if (providerKey) headers["api-key"] = providerKey;
      return { url, headers };
    }
    case "openrouter": {
      if (providerKey) headers["authorization"] = `Bearer ${providerKey}`;
      return { url: `${OPENROUTER_BASE}/${path}`, headers };
    }
    case "custom": {
      if (providerKey) headers["authorization"] = `Bearer ${providerKey}`;
      return { url: `${(cfg.baseUrl ?? "").replace(/\/+$/, "")}/${path}`, headers };
    }
    case "openai":
    default: {
      if (providerKey) headers["authorization"] = `Bearer ${providerKey}`;
      return { url: `${OPENAI_BASE}/${path}`, headers };
    }
  }
}
