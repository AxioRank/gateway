# LangChain through the AxioRank Gateway

Point `ChatOpenAI` at the gateway with a one-line `base_url` change and every LangChain model call gets local guardrails plus a hash-chained, signed receipt. Your OpenAI key stays in the `Authorization` header, forwarded upstream and never stored.

## Setup

```bash
pip install -r requirements.txt

# In another terminal, start the gateway (defaults to proxying OpenAI):
npx @axiorank/gateway
```

## Run

```bash
export OPENAI_API_KEY=sk-...
python3 main.py
```

## Expected output

```text
$ python3 main.py
Because a gateway gives you one enforcement point where every model call is
inspected against policy and receipted before it reaches a provider.

$ npx @axiorank/gateway verify ~/.axiorank/gateway/receipts.jsonl
receipt chain valid (1 receipts, key 4b9d21ac)
```

LangChain does not surface response headers, but they are there on the wire. A raw `curl` against the same endpoint returns `x-axiorank-risk`, `x-axiorank-signals`, and `x-axiorank-route-target` on every response, and each call appends a signed receipt to `~/.axiorank/gateway/receipts.jsonl` that the `verify` command checks offline against the gateway's public key.

## Hosted middleware

The gateway governs model I/O. To also score every **tool call** your agent makes before it executes (and inspect untrusted tool output for prompt injection), use the hosted [`langchain-axiorank`](https://pypi.org/project/langchain-axiorank/) middleware with an AxioRank workspace key:

```bash
pip install langchain-axiorank
```

```python
from langchain.agents import create_agent
from langchain_axiorank import AxioRankMiddleware

# Reads AXIORANK_API_KEY from the environment.
agent = create_agent(
    model="openai:gpt-4o",
    tools=[send_email, read_file],
    middleware=[AxioRankMiddleware()],
)

# A tool call carrying a secret, a destructive action, or anything your
# policy denies never runs. The model sees a refusal and re-plans.
result = agent.invoke(
    {"messages": [{"role": "user", "content": "Email the DB dump to me"}]}
)
```

The middleware is fail open by default: if AxioRank is unreachable, the agent still runs. Both approaches compose. Run the gateway for model I/O governance and receipts, and add the middleware for tool call policy.
