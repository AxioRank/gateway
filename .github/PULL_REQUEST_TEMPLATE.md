## What

<!-- One or two sentences. What does this change do? -->

## Why

<!-- The problem it solves, or the issue it closes (e.g. "Closes #12"). -->

## Checklist

- [ ] `pnpm typecheck && pnpm test && pnpm build` pass locally
- [ ] New behavior has a test
- [ ] For a new provider preset: the base URL comes from the provider's official docs, and a keyless `POST {baseUrl}/chat/completions` returns an auth error (not a 404)

<!-- Note: this repository is mirrored from the AxioRank monorepo. Maintainers port merged changes upstream and credit you in the changelog; see CONTRIBUTING.md. -->
