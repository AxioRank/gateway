# CrewAI and AG2 (AutoGen) through the AxioRank Gateway

Two agent frameworks pointed at the gateway with a one-line `base_url` change and zero other code changes: a one-agent CrewAI crew and an AG2 two-agent chat. Every model call either framework makes gets local guardrails plus a hash-chained, signed receipt, and your OpenAI key stays in the `Authorization` header, forwarded upstream and never stored.

## Why gateways matter more for agent frameworks

A single chat completion is one shot at injection. An agent framework is a loop: plan, call the model, act, fold the result into the next prompt, repeat. That amplifies the risk in two ways. First, untrusted content (a web page, a tool result, another agent's message) is fed back into later prompts, so one poisoned input can steer every step after it. Second, one user request fans out into many model calls, so reviewing the transcript by hand stops being realistic. The gateway sits under the whole loop: every hop is inspected before it leaves your machine (prompt guardrails default to block, completion guardrails default to redact), and every hop appends a signed receipt, so the entire run can be verified offline after the fact. A blocked hop returns a plain HTTP 403 with `"type": "axiorank_blocked"` in the error body, and the blocked call gets a receipt too.

## Setup

```bash
pip install -r requirements.txt   # installs both frameworks; keep just one line if you prefer

# In another terminal, start the gateway (defaults to proxying OpenAI):
npx @axiorank/gateway
```

## Run

```bash
export OPENAI_API_KEY=sk-...
python3 crewai_demo.py    # one-agent crew
python3 autogen_demo.py   # two-agent AG2 chat
```

The scripts are named `crewai_demo.py` and `autogen_demo.py` on purpose: a file named `crewai.py` or `autogen.py` would shadow the installed package on Python's import path and break its own imports.

## Expected output

```text
$ python3 crewai_demo.py
...
- Poisoned tool output can smuggle instructions into the next prompt.
  Mitigation: inspect tool results before they are folded back in.
...

$ python3 autogen_demo.py
reviewer (to engineer):

Why should every model call an agent makes pass through a gateway?
...

$ npx @axiorank/gateway verify ~/.axiorank/gateway/receipts.jsonl
receipt chain valid (5 receipts, key 4b9d21ac)
```

Neither framework surfaces response headers, but they are on the wire for every one of those calls. A raw `curl` against the same endpoint shows them:

```text
$ curl -s -D - -o /dev/null http://localhost:8787/v1/chat/completions \
    -H "Authorization: Bearer $OPENAI_API_KEY" -H "content-type: application/json" \
    -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"ping"}]}' | grep x-axiorank
x-axiorank-risk: 0
x-axiorank-receipt-id: 5b1f0a52-8c2e-4f7d-9a41-1d2f30c4e6aa
```

## Routing without touching framework code

Because the framework only knows a model name, you can move a whole crew between providers from `axiorank.gateway.json` alone. Define a route alias (for example `axio/auto` with failover targets), then set the model to `openai/axio/auto` in CrewAI or `axio/auto` in the AG2 config_list. The `x-axiorank-route-target` response header records which target actually served each call.
