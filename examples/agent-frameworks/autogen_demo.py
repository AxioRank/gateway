"""Govern an AG2 (AutoGen) two-agent chat with the AxioRank Gateway.

AG2 reaches any OpenAI-compatible server through a config_list entry with a
base_url. Point that at the local gateway and every turn of the conversation
is inspected by local guardrails and appended to a hash-chained, signed
receipt log at ~/.axiorank/gateway/receipts.jsonl. Your OpenAI key rides the
Authorization header, is forwarded upstream, and is never stored.
"""

import os

from autogen import ConversableAgent

llm_config = {
    "config_list": [
        {
            "api_type": "openai",
            "model": "gpt-4o-mini",
            # The AxioRank Gateway speaks the OpenAI API. Start it in
            # another terminal with: npx @axiorank/gateway
            "base_url": "http://localhost:8787/v1",
            # Forwarded to the upstream provider, never stored by the gateway.
            "api_key": os.environ["OPENAI_API_KEY"],
        }
    ],
    # Disable AG2's response cache so every turn actually reaches the
    # gateway (and gets its own receipt) while you experiment.
    "cache_seed": None,
}

engineer = ConversableAgent(
    "engineer",
    llm_config=llm_config,
    system_message="You are a terse security engineer. Answer in two sentences.",
    human_input_mode="NEVER",
)

reviewer = ConversableAgent(
    "reviewer",
    llm_config=llm_config,
    system_message="Review the engineer's answer and add one risk they missed.",
    human_input_mode="NEVER",
)

result = reviewer.initiate_chat(
    engineer,
    message="Why should every model call an agent makes pass through a gateway?",
    max_turns=2,
)
print(result.summary)

# Both turns above went through the gateway. Verify the receipt chain with:
#   npx @axiorank/gateway verify ~/.axiorank/gateway/receipts.jsonl
