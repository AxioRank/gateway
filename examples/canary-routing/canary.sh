#!/usr/bin/env bash
# Sends 20 requests to the "prod/chat" route and prints which target served each one,
# so you can watch the 95/5 canary split in the x-axiorank-route-target header.
set -euo pipefail

: "${OPENAI_API_KEY:?Set OPENAI_API_KEY first. The gateway forwards it upstream and never stores it.}"

GATEWAY_URL="${GATEWAY_URL:-http://localhost:8787}"

for i in $(seq -w 1 20); do
  printf '%s  ' "$i"
  curl -s -o /dev/null -D - "$GATEWAY_URL/v1/chat/completions" \
    -H "Authorization: Bearer $OPENAI_API_KEY" \
    -H "Content-Type: application/json" \
    -d '{"model":"prod/chat","messages":[{"role":"user","content":"Reply with the single word ok. (canary probe '"$i"')"}],"max_tokens":4}' \
    | grep -i '^x-axiorank-route-target' | tr -d '\r' \
    || echo '(no x-axiorank-route-target header; is the gateway running with this config?)'
done
