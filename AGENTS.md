# AGENTS.md: seekpack

<!-- agent-protocol:start -->
> **Agent protocol (Apps for All).** Before any change, read in order: `../../../../AGENTS.md` (portfolio rules and session protocol), `../../../AGENTS.md` and `../../../STATUS.md` (lifecycle row: **seekpack**), this file, then `STATUS.md` in this folder (working state). Before you finish: run the checks in this file, add a session log entry to `STATUS.md`, and update the workspace `STATUS.md` row if a version, track, deploy or publish fact changed.
<!-- agent-protocol:end -->

This is the single source of agent instructions for every tool. `CLAUDE.md` and `GEMINI.md` only point here. Edit this file, never those.

## 1. What this is

seekpack is a local search engine for AI agents. It provides MCP tools, a CLI and HTTP API for cited, token-budgeted evidence packs from web, docs, code, package registries and local folders. It is a live pre-release, MIT-licensed TypeScript project using Node 22.19 or newer.

## 2. Source of truth docs

- `README.md`: user-facing behavior, install steps, configuration and CLI examples.
- `package.json`: package metadata, Node requirement, scripts and version.
- `src/`: implementation and behavior.
- On conflict, the checked-in code and `package.json` win for implementation details; `README.md` wins for user-facing behavior.

## 3. Commands

Setup:

```
npm ci
```

Build and test:

```
npm run build
npm test
```

## 4. Architecture map

- `src/`: TypeScript implementation for search (with the short answer in `answer.ts`), fetch, research, verify, extract, crawl, watch (scheduled runs in `schedule.ts`), local indexing and API/MCP servers (the icon they serve is in `icon.ts`).
- `test/`: Node test files for pipeline, units, v2, v3 and v4 behavior.
- `python/`: dependency-free Python client for the HTTP API.
- `scripts/`: build and release helper scripts.
- `docker/`: SearXNG configuration for the Docker stack.
- `docs/roadmap/`: plans for upcoming versions (v5, v6, v7).
- `assets/`: the seekpack icon (SVG source plus PNG exports).

## 5. Non negotiable rules

- Keep private network and local-host requests blocked by the existing network guard.
- Preserve robots.txt checks, rate limits, page-size limits, HTML nesting limits (`src/extract/limits.ts`) and hidden-text stripping.
- Do not commit secrets, API keys or personal configuration.
- Ask Arif before changing the package version or publishing the package.

## 6. Conventions

- Use strict TypeScript and NodeNext module resolution.
- Keep MCP tools, CLI commands and HTTP API behavior consistent when adding a feature.
- Add focused Node tests for behavior changes.
- Keep README examples aligned with implemented CLI and API behavior.

## 7. Release, deploy and store sync

- The npm package version is in `package.json`.
- `npm test` runs the TypeScript build and test suite.
- GitHub Actions owns npm publishing. Push a matching `vX.Y.Z` tag to trigger `.github/workflows/release.yml`.
- The release workflow uses npm OIDC Trusted Publishing with Node 24 and npm 11.5.1 or newer. It does not use an npm token.
- Publishing is not part of ordinary development. Ask Arif before changing the version or publishing.

## 8. Known gaps and hazards

- Optional neural reranking requires `@huggingface/transformers`.
- Optional JavaScript rendering requires Playwright and Chromium.
- Web search can fall back to DuckDuckGo when SearXNG or paid search keys are absent.
- The Docker stack expects `secret_key` to be changed in `docker/searxng/settings.yml`.

## 9. Definition of done

- `npm test` passes.
- `STATUS.md` is updated with a session log entry.
- Any new behavior has focused tests and matching README documentation.
