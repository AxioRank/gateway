"""Govern a LangChain model call with the AxioRank Gateway.

Point ChatOpenAI at the local gateway instead of api.openai.com. Nothing else
changes: your OpenAI key rides the Authorization header, is forwarded upstream,
and is never stored. Every call now passes through local guardrails (prompt
inspection before send, completion redaction after) and lands in a
hash-chained, signed receipt log at ~/.axiorank/gateway/receipts.jsonl.
"""

import os

from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    model="gpt-4o-mini",
    # The AxioRank Gateway speaks the OpenAI API. Start it in another
    # terminal with: npx @axiorank/gateway
    base_url="http://localhost:8787/v1",
    # Forwarded to the upstream provider, never stored by the gateway.
    api_key=os.environ["OPENAI_API_KEY"],
)

reply = llm.invoke(
    "In one sentence, why should AI agent traffic pass through a security gateway?"
)
print(reply.content)

# Every LangChain call through the gateway now carries guardrails and a
# signed receipt. Verify the receipt chain offline with:
#   npx @axiorank/gateway verify ~/.axiorank/gateway/receipts.jsonl
