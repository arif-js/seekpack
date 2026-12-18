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

- [ ] v5 (0.5.0): answer quality you can measure. Plan: `docs/roadmap/v5.md`.
- [ ] v6 (0.6.0): one server for a whole team of agents. Plan: `docs/roadmap/v6.md`.
- [ ] v7 (0.7.0): ready for other people to install. Plan: `docs/roadmap/v7.md`.
- [ ] Run `seekpack bench` against a live SearXNG to get real recall and short answer numbers.

## Known issues

- None recorded yet.

## Session log

### 2026-12-18 · Claude · Icon in the server
- Changed: `src/icon.ts` holds the icon SVG and a data URI. The HTTP server serves it at `/favicon.svg` and `/favicon.ico` without a token, the MCP server info lists it under `icons`, and the OpenAPI spec has `info.x-logo`. README `serve` section mentions it; the README top image (`assets/icon.svg`, 128 px) was checked.
- Verified: `npm test` passes 54 of 54, with 3 new tests in `test/icon.test.mjs` (one keeps `src/icon.ts` equal to `assets/icon.svg`). No version change, nothing published.
- Follow ups: none.

### 2026-12-18 · Claude · Icon
- Changed: Added the icon Arif picked (a robot head whose right eye is a magnifier) as `assets/icon.svg`, with `assets/icon.png` (512 px) and `assets/icon-128.png`, and shown at the top of README.md.
- Verified: `npm test` passes; no code changed.
- Follow ups: none.

### 2026-12-18 · Copilot · Real-use CLI check
- Changed: Tested the built CLI against live web sources with a Node.js question.
- Verified: `node dist/cli.js search "Since which version does Node.js natively support TypeScript?" --budget 1500` returned the cited answer "Since version 22.6.0" with evidence from Wikipedia; `node dist/cli.js doctor` confirmed fetch and search work, with 4 Wikipedia results. DuckDuckGo returned a bot check because no SearXNG or paid search key is configured.
- Follow ups: Run a live benchmark with SearXNG when one is available.

### 2026-12-18 · Claude · Plans for v5, v6 and v7
- Changed: Added `docs/roadmap/` with an index and one plan per version. Plans only, no feature code. Arif called v4 done at 0.4.0 and paused seekpack work for today.
- Verified: `npm test` passes; no code changed.
- Follow ups: start v5 when Arif says so.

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
