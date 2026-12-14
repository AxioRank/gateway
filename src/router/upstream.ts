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
 * URL works via `custom`; these are just the ones worth a nickname. The local
 * presets at the bottom point at localhost servers and need no API key.
 *
 * Every URL here is verified against the provider's official docs AND smoke
 * tested (a keyless POST to {base}/chat/completions must come back as an auth
 * error, not a 404). Where a provider has international and China-domestic
 * domains, the preset is the international one; the domestic variant still
 * works via `custom`.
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
  cerebras: "https://api.cerebras.ai/v1",
  sambanova: "https://api.sambanova.ai/v1",
  // DeepInfra's OpenAI-compatible surface lives under /v1/openai, not /v1.
  deepinfra: "https://api.deepinfra.com/v1/openai",
  // Novita's documented base is /openai (the older /v3/openai remains an alias).
  novita: "https://api.novita.ai/openai",
  hyperbolic: "https://api.hyperbolic.xyz/v1",
  // Nebius AI Studio rebranded to Nebius Token Factory; api.studio.nebius.com
  // still answers but current docs only reference the tokenfactory domain.
  nebius: "https://api.tokenfactory.nebius.com/v1",
  // Kimi. China-domestic variant: https://api.moonshot.cn/v1 via `custom`.
  moonshot: "https://api.moonshot.ai/v1",
  // Z.ai (GLM). Domestic variant: https://open.bigmodel.cn/api/paas/v4.
  zhipu: "https://api.z.ai/api/paas/v4",
  // Alibaba DashScope international. Domestic: dashscope.aliyuncs.com.
  qwen: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  // NVIDIA NIM cloud endpoint (build.nvidia.com keys). Model ids like
  // meta/llama-3.3-70b-instruct route by body, so unknown models 404.
  nvidia: "https://integrate.api.nvidia.com/v1",
  // Hugging Face Inference Providers router; model ids can pin a provider
  // (openai/gpt-oss-120b:groq) or a policy suffix (:fastest, :cheapest).
  huggingface: "https://router.huggingface.co/v1",
  // GitHub Models; authenticates with a fine-grained PAT (models:read).
  github: "https://models.github.ai/inference",
  // Cohere's OpenAI-compatible surface lives under /compatibility/v1.
  cohere: "https://api.cohere.ai/compatibility/v1",
  // Baseten Model APIs (shared slug endpoint). Dedicated deployments use
  // per-account URLs; point `custom` at those.
  baseten: "https://inference.baseten.co/v1",
  featherless: "https://api.featherless.ai/v1",
  // International domain; China-domestic is api.siliconflow.cn.
  siliconflow: "https://api.siliconflow.com/v1",
  scaleway: "https://api.scaleway.ai/v1",
  // International domain; China-domestic is api.minimaxi.com.
  minimax: "https://api.minimax.io/v1",
  therouter: "https://api.therouter.ai/v1",
  // Local servers: no API key required.
  ollama: "http://localhost:11434/v1",
  vllm: "http://localhost:8000/v1",
  lmstudio: "http://localhost:1234/v1",
  llamacpp: "http://localhost:8080/v1",
  sglang: "http://localhost:30000/v1",
  koboldcpp: "http://localhost:5001/v1",
  jan: "http://localhost:1337/v1",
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
