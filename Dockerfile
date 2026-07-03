# AxioRank Gateway. Zero runtime dependencies, so this image is tiny.
FROM node:22-alpine

WORKDIR /app
COPY dist ./dist
COPY package.json ./
COPY axiorank.gateway.example.jsonc ./

# Receipts (the signing key + chained log) live here. Mount a volume to persist
# them across restarts so the signing key stays stable.
ENV AXIORANK_GATEWAY_HOME=/data
VOLUME /data

EXPOSE 8787
ENTRYPOINT ["node", "dist/cli.js"]
