# AxioRank Gateway. Built from source in a builder stage, so `docker build`
# works straight from a clone (dist/ is not committed). The runtime image has
# zero runtime dependencies and stays tiny.
FROM node:22-alpine AS build
WORKDIR /app
RUN npm install -g pnpm@9
COPY package.json pnpm-lock.yaml* tsconfig.json tsup.config.ts ./
COPY src ./src
RUN pnpm install --frozen-lockfile || pnpm install
RUN pnpm build

FROM node:22-alpine
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY axiorank.gateway.example.jsonc ./

# Receipts (the signing key + chained log) live here. Mount a volume to persist
# them across restarts so the signing key stays stable.
ENV AXIORANK_GATEWAY_HOME=/data
VOLUME /data

# Bind all interfaces inside the container; the CLI default is loopback.
ENV HOST=0.0.0.0

EXPOSE 8787
ENTRYPOINT ["node", "dist/cli.js"]
