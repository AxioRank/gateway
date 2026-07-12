import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig } from "../config/load";
import { loadOrCreateKey } from "../receipts/keystore";
import { normalizeConfig } from "../config/schema";

const SCAFFOLD = `{
  // AxioRank Gateway config. Docs: https://axiorank.com/docs/gateway-oss
  "port": 8787,
  "defaultUpstream": "openai",
  "credentials": {
    "openai": "\${OPENAI_API_KEY}"
    // "groq": "\${GROQ_API_KEY}",
    // "openrouter": "\${OPENROUTER_API_KEY}"
  },
  "guardrails": {
    "prompt": "block",       // block | redact | observe | off
    "completion": "redact"   // block | redact | observe | off
  },
  "routes": [
    {
      "alias": "axio/auto",
      "strategy": "failover",
      "targets": [
        { "upstream": "openai", "model": "gpt-4o-mini" }
        // { "upstream": "groq", "model": "llama-3.3-70b-versatile" },
        // { "upstream": "ollama", "model": "qwen2.5" }
      ]
    }
  ]
}
`;

/** Write a config scaffold and generate the signing key. */
export function init(): void {
  const path = resolve("axiorank.gateway.json");
  if (existsSync(path)) {
    console.log(`axiorank.gateway.json already exists at ${path}. Leaving it untouched.`);
  } else {
    writeFileSync(path, SCAFFOLD);
    console.log(`Wrote ${path}`);
  }
  const { config } = loadConfig(path);
  // Validate the scaffold parses, then mint the key so the first run is instant.
  normalizeConfig({});
  const key = loadOrCreateKey(config.receipts.dir);
  console.log(`Signing key ready (${key.keyId}) under ${config.receipts.dir}`);
  console.log(
    `\nNext:\n  export OPENAI_API_KEY=sk-...\n  npx @axiorank/gateway\n\nDocs:   https://axiorank.com/docs/gateway-oss\nSource: https://github.com/AxioRank/gateway\n`,
  );
}
