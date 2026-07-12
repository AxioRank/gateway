# Canary routing with weighted round_robin

One route alias, `prod/chat`, splits traffic 95/5 between a stable model (`gpt-4o-mini`) and a canary (`gpt-4.1-mini`) using `round_robin` weights. Callers keep sending `model: "prod/chat"` and never know or care which target served them; the `x-axiorank-route-target` response header tells you.

## How weights become a canary

`round_robin` is weighted random selection: each request picks a target with probability `weight / total`. With weights 95 and 5, roughly 1 request in 20 lands on the canary model. Your app code, prompts, and API key handling stay identical for both paths, so you can compare quality, latency, and cost on real traffic before committing.

`retryCount: 1` doubles as a safety net. If the selected target fails, the gateway retries the request against the remaining target in the route, so a broken canary degrades to the stable model instead of erroring at the caller.

## Setup

```bash
# From this directory. The gateway picks up axiorank.gateway.json automatically.
npx @axiorank/gateway
```

No `credentials` block is needed here: both targets use the `openai` upstream, so the gateway forwards the `Authorization: Bearer` header from each request. Your key is never stored.

## Run

```bash
export OPENAI_API_KEY=sk-...
./canary.sh
```

## Expected output

```text
$ ./canary.sh
01  x-axiorank-route-target: openai:gpt-4o-mini
02  x-axiorank-route-target: openai:gpt-4o-mini
03  x-axiorank-route-target: openai:gpt-4o-mini
04  x-axiorank-route-target: openai:gpt-4.1-mini
05  x-axiorank-route-target: openai:gpt-4o-mini
...
20  x-axiorank-route-target: openai:gpt-4o-mini
```

Selection is random per request, so the exact count varies run to run, but over 20 calls you should usually see the canary once or twice. Bump the canary weight (say 50/50) if you want the split to be obvious in a short loop.

## Promoting the canary

Promotion is a config edit, not a code change. Flip the weights and restart the gateway:

```json
"targets": [
  { "upstream": "openai", "model": "gpt-4o-mini", "weight": 5 },
  { "upstream": "openai", "model": "gpt-4.1-mini", "weight": 95 }
]
```

To finish the rollout, remove the old target entirely (a single-target route always serves that target). To roll back, restore the original weights. Callers never see any of this because they only ever asked for `prod/chat`.

## Failover note

`round_robin` picks the weighted primary for each request; the other targets in the route form its failover chain. Combined with `retryCount: 1`, a timeout or upstream error on the canary is retried on the stable target within the same request. Watch `x-axiorank-route-target` to spot when that happens: a request you expected on the canary that reports the stable model may have failed over.
