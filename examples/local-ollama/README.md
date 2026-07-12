# Local Ollama: the zero-cloud stack

Runs the AxioRank Gateway and Ollama together with Docker Compose, fully on your machine: no API key, no cloud, no outbound traffic. You still get guardrails on every call and a signed, hash-chained receipt for every response, so "it ran locally" becomes something you can prove instead of something you assert.

Ollama is not published to the host at all. The only thing exposed is the gateway on `localhost:8787`, and its only upstream is `http://ollama:11434/v1` inside the compose network. Prompts never leave the machine.

## Setup

```bash
docker compose up -d
docker compose exec ollama ollama pull llama3.2
```

The first pull downloads about 2 GB of weights into the `ollama-models` volume, so it only happens once.

## Run

Call the OpenAI-compatible endpoint with the route alias as the model. No `Authorization` header: local upstreams need no key.

```bash
curl -sS -D - http://localhost:8787/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{
    "model": "local/llama",
    "messages": [{"role": "user", "content": "Say hello in five words."}]
  }'
```

## Expected output

The first call can take a while as Ollama loads the model into memory. Then:

```
HTTP/1.1 200 OK
x-axiorank-risk: 50
x-axiorank-route: local/llama
x-axiorank-route-target: custom:llama3.2
x-axiorank-route-attempts: 1
x-axiorank-receipt-id: 7f3c9b2e-1a44-4d8f-9c0a-5e6b8d2f1a3c
x-axiorank-receipt: eyJyZWNlaXB0VmVyc2lvbiI6MSwia2luZCI6ImF4aW9yYW5rLWdhdGV3YXktcmVjZWlwdC12MSI...

{"id":"chatcmpl-...","object":"chat.completion","model":"llama3.2","choices":[{"index":0,"message":{"role":"assistant","content":"Hello there, wonderful to meet!"},...}]}
```

Guardrails ran locally before and after the model did (prompt mode `block`, completion mode `redact`). A risk of 50 with no `x-axiorank-signals` header is the engine's baseline for an ordinary prompt and is allowed through; a call blocks at risk 75 or above, or at any score when a live secret or a destructive operation is detected, and comes back as `403` with `"type": "axiorank_blocked"` in the error JSON without ever reaching Ollama.

## Verify the receipts

Receipts append to a hash-chained log at `/data/receipts.jsonl` in the `gateway-data` volume. Verify the whole chain offline with the same image (the signing key lives in the same volume):

```bash
docker compose run --rm gateway verify /data/receipts.jsonl
```

```
receipt chain valid (3 receipts, key kQ2mZx8v)
```

To verify from the host instead, copy the log out and check it against the gateway's published JWKS:

```bash
docker compose cp gateway:/data/receipts.jsonl ./receipts.jsonl
npx @axiorank/gateway verify ./receipts.jsonl \
  --jwks http://localhost:8787/.well-known/axiorank/jwks.json
```

## Notes

- The config mounts to `/config/axiorank.gateway.json` and is passed with `--config`. It sets `"host": "0.0.0.0"` because the gateway defaults to `127.0.0.1`, which a published Docker port cannot reach.
- Swap `llama3.2` for any model Ollama serves (`docker compose exec ollama ollama list`). Pull it first, then update the `model` field in `axiorank.gateway.json` and run `docker compose restart gateway`.
