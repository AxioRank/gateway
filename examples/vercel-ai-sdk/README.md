# Vercel AI SDK + AxioRank Gateway

The Vercel AI SDK talks to any OpenAI-compatible endpoint, so pointing `createOpenAI` at the gateway is the entire integration. Every `generateText` call then rides through routing, guardrails, and signed receipts with zero application code changes: one call succeeds and carries the `x-axiorank-*` verdict headers, and one prompt injection is blocked at the edge with a 403 before it reaches the provider.

## Setup

```bash
# Terminal 1: start the gateway (proxies to OpenAI by default, no config needed)
npx @axiorank/gateway

# Terminal 2: this example
cd examples/vercel-ai-sdk
npm install
export OPENAI_API_KEY=sk-...
```

Your key rides the `Authorization` header on each request. The gateway forwards it upstream and never stores it.

## Run

```bash
npm start
```

## Expected output

```
A security gateway for AI agents is a policy enforcement point that inspects
and governs every model call an agent makes.

x-axiorank-risk: 0
x-axiorank-route-target: openai/gpt-4o-mini
x-axiorank-receipt: eyJraW5kIjoiYXhpb3JhbmstZ2F0ZXdheS1yZWNlaXB0LXYxIiwicmVxdW...

blocked by the gateway (403):
{"error":{"message":"blocked by AxioRank gateway: prompt injection detected","type":"axiorank_blocked",...}}
```

The receipt in that header is also appended to a hash-chained log you can verify offline:

```bash
npx @axiorank/gateway verify ~/.axiorank/gateway/receipts.jsonl
# receipt chain valid (2 receipts, key a1b2c3d4)
```

## Notes

* The example uses `gateway.chat("gpt-4o-mini")`, not `gateway("gpt-4o-mini")`. The provider's default callable targets the OpenAI Responses API, while the gateway serves `POST /v1/chat/completions`.
* With an `axiorank.gateway.json` config you pass a route alias (for example `gateway.chat("axio/auto")`) as the model, and the gateway handles failover, cost routing, or weighted canaries behind it. See `axiorank.gateway.example.jsonc` at the repo root for the full reference.

## Going deeper: in-process guardrails with `@axiorank/ai-sdk`

The gateway governs at the network edge. If you want guardrails inside your Node process instead (no gateway to run, useful for serverless), the [`@axiorank/ai-sdk`](https://www.npmjs.com/package/@axiorank/ai-sdk) package ships the same detectors as a Vercel AI SDK `LanguageModelMiddleware`:

```js
import { generateText, wrapLanguageModel } from "ai";
import { openai } from "@ai-sdk/openai";
import { createAxioRankMiddleware } from "@axiorank/ai-sdk";

const model = wrapLanguageModel({
  model: openai("gpt-4o"),
  // No API key: runs the bundled detectors in-process, no network, no signup.
  // With an AXIORANK_API_KEY it calls AxioRank Cloud and applies your
  // workspace policy instead.
  middleware: createAxioRankMiddleware(),
});

// Governed: the prompt is inspected before it is sent, the completion before
// your app sees it, and proposed tool calls before the SDK executes them.
const { text } = await generateText({ model, prompt: "..." });
```

By default a denied surface is handled gracefully (`onDeny: "block"`): a blocked prompt or completion is replaced with a refusal string and a denied tool call is stripped. Set `onDeny: "throw"` to raise `AxioRankDeniedError` instead.

The two approaches compose. The gateway adds what in-process middleware cannot: multi-provider routing and failover, response caching, and signed, offline-verifiable receipts.
