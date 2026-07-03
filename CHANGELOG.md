# Changelog

## 0.1.0

First release. An npx-runnable, OpenAI-compatible AI gateway with:

- Guardrails on by default (block, redact, observe, off) on both the prompt and the completion, powered by the AxioRank detection engine, running fully offline on the hot path.
- A signed, hash-chained Gateway Receipt on every response (including blocked ones), verifiable offline with the public JWKS.
- Routing across providers with failover, per-route retries, and per-attempt timeouts. Strategies: failover, cost, round_robin.
- First-class upstreams openai, azure, openrouter, and custom, plus presets for groq, together, fireworks, mistral, deepseek, xai, perplexity, anthropic, gemini, ollama, vllm, and lmstudio.
- Exact-match in-memory response cache, opt-in per route.
- Optional AxioRank Cloud sync (`pull` / `push`) and receipt telemetry when `AXIORANK_KEY` is set.
- CLI: start, init, keys, verify, pull, push, and an offline `demo`.
- Zero runtime dependencies.
