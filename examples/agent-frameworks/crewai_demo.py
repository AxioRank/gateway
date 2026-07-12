"""Govern a CrewAI crew with the AxioRank Gateway.

Point CrewAI's LLM class at the local gateway instead of api.openai.com.
Nothing else changes: your OpenAI key rides the Authorization header, is
forwarded upstream, and is never stored. Every model call the crew makes
(an agent loop makes many) passes through local guardrails and lands in a
hash-chained, signed receipt log at ~/.axiorank/gateway/receipts.jsonl.
"""

import os

from crewai import LLM, Agent, Crew, Task

llm = LLM(
    # The "openai/" prefix selects the OpenAI protocol; the gateway receives
    # model="gpt-4o-mini". To hit a route from axiorank.gateway.json instead,
    # use its alias, e.g. model="openai/axio/auto".
    model="openai/gpt-4o-mini",
    # The AxioRank Gateway speaks the OpenAI API. Start it in another
    # terminal with: npx @axiorank/gateway
    base_url="http://localhost:8787/v1",
    # Forwarded to the upstream provider, never stored by the gateway.
    api_key=os.environ["OPENAI_API_KEY"],
)

analyst = Agent(
    role="Agent security analyst",
    goal="Explain agent security tradeoffs in plain language",
    backstory="A concise analyst who answers in tight bullet points.",
    llm=llm,
    verbose=True,
)

task = Task(
    description=(
        "List three ways a multi-step agent can be steered by a poisoned "
        "tool result, with a one-line mitigation for each."
    ),
    expected_output="Three bullet points, each ending with a mitigation.",
    agent=analyst,
)

crew = Crew(agents=[analyst], tasks=[task])
result = crew.kickoff()
print(result)

# Every call in the run is receipted. Verify the chain offline with:
#   npx @axiorank/gateway verify ~/.axiorank/gateway/receipts.jsonl
