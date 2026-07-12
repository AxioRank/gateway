# LiteLLM + AxioRank Gateway

A plain `litellm.completion()` call riding the AxioRank Gateway: LiteLLM does the SDK translation, the gateway adds local guardrails and a signed receipt on every response. The only change to an existing LiteLLM script is `api_base`.

## Setup

```bash
pip install litellm
export OPENAI_API_KEY=sk-...
```

Start the gateway in one terminal (no config needed; it proxies to OpenAI by default):

```bash
npx @axiorank/gateway
```

## Run

```bash
python main.py
```

## Expected output

```text
assistant: Signing LLM responses makes each answer independently verifiable, proving after the fact what the model returned and that nothing altered it.
x-axiorank-receipt: eyJraW5kIjoiYXhpb3JhbmstZ2F0ZXdheS1yZWNlaXB0LXYxIiwicmVxdWVzdC...
x-axiorank-receipt-id: 5f2b1c9e-8d47-4a1b-9c3e-2f6d8a0b4e71
x-axiorank-risk: 0
blocked by the gateway (403 axiorank_blocked), as expected
```

The receipt is also appended to a hash-chained log you can verify offline, with nothing but the public key:

```bash
npx @axiorank/gateway verify ~/.axiorank/gateway/receipts.jsonl
# receipt chain valid (2 receipts, key a1b2c3d4)
```

If your LiteLLM version does not surface upstream response headers, the script says so; you can always see them with `curl -i http://localhost:8787/v1/chat/completions ...`.

## Running a LiteLLM proxy instead? Use the AxioRank guardrail

If your fleet already sits behind a [LiteLLM proxy](https://docs.litellm.ai/docs/proxy/quick_start), you may not want to change anyone's `api_base`. For that case AxioRank ships a native LiteLLM guardrail that runs inside the proxy itself and governs prompts, completions, and proposed tool calls for every app behind it:

```bash
pip install "axiorank[litellm]"
```

LiteLLM loads custom guardrails from a Python file next to your `config.yaml`, so add a one-line re-export:

```python
# axiorank_guardrail.py  (next to config.yaml)
from axiorank.integrations.litellm import AxioRankGuardrail
```

Then register it:

```yaml
# config.yaml
guardrails:
  - guardrail_name: "axiorank-input"
    litellm_params:
      guardrail: axiorank_guardrail.AxioRankGuardrail
      mode: "pre_call"
      default_on: true
  - guardrail_name: "axiorank-output"
    litellm_params:
      guardrail: axiorank_guardrail.AxioRankGuardrail
      mode: "post_call"
      default_on: true
```

```bash
export AXIORANK_API_KEY=axr_live_...
```

To be clear about the difference: the guardrail path talks to the AxioRank platform with an `axr_live_` key (hosted detectors, policies, dashboard), while this example's gateway path runs guardrails and receipts locally with no account at all. They solve the same problem at two different layers; pick the one that matches where your traffic already flows. Full guardrail docs: [axiorank.com/docs/integrations/litellm](https://axiorank.com/docs/integrations/litellm).
