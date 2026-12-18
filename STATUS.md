# STATUS: seekpack

> Working state for agents. Read at the start of every session, update before you finish (see the session protocol in `../../../AGENTS.md`). Lifecycle and deployment facts live in `../../STATUS.md`, row **seekpack**. Durable rules live in `AGENTS.md`.

_Last updated: 2026-12-18 by Claude_

## Snapshot

| Field | Value |
| :--- | :--- |
| Stage | WIP |
| Version | 0.4.0 (source: `package.json`) |
| Branch | main |
| Lifecycle row | `../../STATUS.md` → seekpack |

## Current focus

- v4 features are in on main: short cited answer on every search, `extract` tool, Serper and Jina backends, HTTP revalidation of cached pages, MCP progress notifications and resources, scheduled watch with webhook, short answer scoring in `bench`.

## In progress

- None.

## Waiting on Arif

- None.

## Next up

- [ ] Run `seekpack bench` against a live SearXNG to get real recall and short answer numbers.

## Known issues

- None recorded yet.

## Session log

### 2026-12-18 · Claude · Version 0.4.0
- Changed: Raised the version from 0.3.0 to 0.4.0 on Arif's yes, in `package.json`, `src/version.ts`, the user agent in `src/config.ts`, `python/pyproject.toml` and `python/seekpack/__init__.py`. Not published.
- Verified: `npm test` passes.
- Follow ups: update the workspace STATUS.md row for seekpack to 0.4.0 (outside this repo).

### 2026-12-18 · Claude · seekpack v4
- Changed: Added `src/answer.ts` (short cited answer at the top of each search, `answer: false` turns it off), `src/extract.ts` and the `extract` tool across MCP, CLI, `/api/extract`, OpenAPI and the Python client, Serper and Jina backends (`SERPER_API_KEY`, `JINA_API_KEY`), ETag and Last-Modified revalidation of stale cached pages, MCP progress for `research` and `crawl`, MCP resources `seekpack://source/{id}` and `seekpack://watches`, `src/schedule.ts` for `seekpack watch --every` and `SEEKPACK_WATCH_EVERY` / `SEEKPACK_WATCH_WEBHOOK` under `serve`, and `answer_hit`, `answer_rate` and `answer_precision` in `bench`. README and Python README updated. Version left at 0.3.0.
- Verified: `npm test` passed 51 of 51 (new `test/v4.test.mjs` with 12 tests). `npm pack --dry-run` builds cleanly. Live web search could not be checked from the sandbox because its network blocks DuckDuckGo and Wikipedia.
- Follow ups: version bump decision; a live bench run.

### 2026-12-18 · Copilot · Clone seekpack into WIP
- Changed: Cloned `arif-js/seekpack` into `Web & Others/WIP/seekpack` and initialized project instructions/status files.
- Verified: `git remote -v` shows the expected origin; `npm ci && npm test` passed all 39 tests.
- Follow ups: Review current behavior and choose the next feature or fix.

## Earlier history

- None.
