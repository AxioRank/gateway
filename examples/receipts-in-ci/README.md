# Receipts in CI: prove what your AI job did

This example is a copy-paste GitHub Actions job that routes an AI step through the AxioRank Gateway, verifies the resulting receipt chain, and uploads the receipts as a build artifact. The point: CI logs are claims, but receipts are proofs. Each gateway call produces a hash-chained, Ed25519-signed record that anyone can re-verify offline, months later, without trusting the runner, the logs, or you.

Receipts contain hashes and signal categories only, never prompt or completion text, so they are safe to keep as artifacts.

## Setup

1. Add your provider key as a repository secret named `OPENAI_API_KEY`
   (Settings > Secrets and variables > Actions).
2. Copy the workflow into your repo:

```bash
mkdir -p .github/workflows
cp workflow.yml .github/workflows/ai-job-with-receipts.yml
git add .github/workflows/ai-job-with-receipts.yml && git commit -m "ci: AI job with receipts"
```

## Run

Trigger it from the Actions tab (it uses `workflow_dispatch`), or:

```bash
gh workflow run ai-job-with-receipts
```

## Expected output

From the "Run the AI step through the gateway" step:

```text
x-axiorank-risk: 0
x-axiorank-receipt-id: 5b1f0c9e-2d4a-4d2b-9a7e-8c1f3a6d0e42
x-axiorank-receipt: eyJyZWNlaXB0VmVyc2lvbiI6MSwia2luZCI6ImF4aW9yYW5rLWdhdGV3YXktcmVjZWlwdC12MSIs
```

From the "Verify the receipt chain" step:

```text
receipt chain valid (1 receipts, key 9f2c41aa)
```

The job then uploads an artifact named `axiorank-receipts-<run id>` containing `receipts.jsonl` and `jwks.json`.

## Re-verify offline, later

Download the artifact (Actions run page, or `gh run download`) and run:

```bash
npx @axiorank/gateway verify receipts.jsonl --jwks jwks.json
```

This checks every signature against the published public key and every chain link against the previous receipt's hash. If a line was edited, dropped, or re-ordered, verification fails and says why. Add `--json` for machine-readable output.

## Adapting it

- **Your real AI step.** Replace the placeholder `curl` with your actual job. Any OpenAI-compatible client works: set its base URL to `http://localhost:8787/v1` and pass your provider key as the bearer token. Every call it makes gets a receipt automatically.
- **Other providers or routing.** Commit an `axiorank.gateway.json` next to your workflow and start the gateway from that directory. See `axiorank.gateway.example.jsonc` at the repo root for credentials, routes (failover, cost, round_robin), and guardrail modes. Callers then send the route alias as `model`.
- **Guardrails fail the build too.** Prompt guardrails default to `block`, so a prompt-injection attempt or a leaked secret in a prompt returns a 403 with type `axiorank_blocked`, which fails the `curl -f` step. The blocked call still gets a receipt; that is the point.
- **Docker instead of npx.** Run `ghcr.io/axiorank/gateway` as a service container on port 8787 with a volume mounted at `/data`, then verify and upload `/data/receipts.jsonl`.
