# Contributing

Thanks for helping make AI traffic provable. Contributions of every size are welcome, and the smallest one we love most is a new provider preset (one line of code).

## Dev setup

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
node dist/cli.js demo   # the whole story, offline, no API key
```

Node 20 or newer. The published package has zero runtime dependencies; the detection engine (`@axiorank/detectors`) and receipt canonicalization (`@axiorank/audit-verify`) are bundled at build time.

## Adding a provider preset

Presets live in [`src/router/upstream.ts`](./src/router/upstream.ts). A preset is a name plus an OpenAI-compatible base URL, nothing more. Before opening the PR:

1. Take the base URL from the provider's official docs, so that `POST {baseUrl}/chat/completions` is the chat endpoint. Watch for nonstandard paths and international vs domestic domains (prefer international).
2. Smoke test it without a key: the response should be an auth error (401 or 403 shaped), never a 404.
3. Add the entry, note any quirk in a short comment, and mention the docs link in the PR.

Local servers (no API key) also need an entry in the local list in `test/upstream.test.ts`.

## Tests

Every behavior change needs a test. `pnpm test` runs vitest; the suite is fast and fully offline. If you are fixing a bug, write the failing test first so the fix is pinned.

## How this repo relates to the AxioRank monorepo

This repository is the source of truth for issues, discussions, and pull requests, but the code is developed in the AxioRank monorepo and mirrored here on every release. Maintainers port merged PRs upstream, usually within a few days, and credit you in the changelog. Your commit authorship is preserved in this repo's history.

## Releases

Versions follow semver. Every release updates [CHANGELOG.md](./CHANGELOG.md) and publishes `@axiorank/gateway` to npm.

## Security

Never open a public issue for a vulnerability. See [SECURITY.md](./SECURITY.md).
