# STATUS: seekpack

> Working state for agents. Read at the start of every session, update before you finish (see the session protocol in `../../../../AGENTS.md`). Lifecycle and deployment facts live in `../../../STATUS.md`, row **seekpack**. Durable rules live in `AGENTS.md`.

_Last updated: 2026-12-23 by Claude (Claude Code)_

## Snapshot

| Field | Value |
| :--- | :--- |
| Stage | Live (Pre-release) |
| Version | 0.4.0 (source: `package.json`) |
| Branch | main |
| Lifecycle row | `../../../STATUS.md` → seekpack |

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

### 2026-12-23 · Claude (Claude Code) · HTML nesting limits
- Changed: new `src/extract/limits.ts` refuses pages over 256 levels deep, 32 nested lists or quotes, or 300,000 elements before a DOM is built, and caps very long whitespace runs. Used by page extraction and crawl links. `htmlparser2` is now a direct dependency (same copy linkedom uses). Added `.github/dependabot.yml`.
- Verified: `npm test` (57/57). Output is identical to 0.4.0 on 25 HTML files, 12 of them real docs pages.
- Follow ups: release when Arif approves. `npm audit` still lists `domutils` through `htmlparser2` 10; the affected functions are not called here. It clears when linkedom moves to `htmlparser2` 12.

### 2026-12-18 · Copilot · Graduate seekpack to LIVE
- Changed: Moved seekpack from `WIP/` to `LIVE/mcp-cli/`, marked it Live (Pre-release), and updated lifecycle records for npm `v0.4.0`.
- Verified: Repository is clean and tracking `origin/main`; npm `seekpack@0.4.0` is live, GitHub Release `v0.4.0` exists, and the release workflow passed.
- Follow ups: Start v5 work when Arif asks.

### 2026-12-18 · Copilot · npm OIDC bootstrap blocker
- Changed: Made the repository public and pushed the v0.4.0 tag with a GitHub Actions OIDC release workflow.
- Verified: CI passed. The release workflow reached npm publish but failed with E404 because `seekpack` does not exist on npm yet. No GitHub Release was created and npm remains unpublished.
- Follow ups: Run a one-time local `npm publish --access public` to create the package, then configure npm trusted publishing for GitHub Actions workflow `release.yml`.

### 2026-12-18 · Copilot · Date filter live check
- Changed: Tested `--after 2026-01-01` through local SearXNG.
- Verified: SearXNG returned 0 results for the dated query; the search kept 6 cached Wikipedia hits because their search records had no publish date, and the output explicitly noted that the date filter could not check them.
- Follow ups: Improve date filtering to use fetched page dates when search snippets lack dates.

### 2026-12-18 · Copilot · Public release preparation
- Changed: Added Node 22/24 CI and a Node 24 npm OIDC release workflow, and documented the GitHub Actions release process.
- Verified: Pending full release preflight; no version change or npm publish has occurred yet.
- Follow ups: Commit and push the release changes, make the GitHub repository public, configure npm trusted publishing, and push the v0.4.0 tag.

### 2026-12-18 · Copilot · Exclude-domain live check
- Changed: Tested `--exclude wikipedia.org` through local SearXNG.
- Verified: A fresh query returned 8 sources, none from `wikipedia.org`, and SearXNG succeeded with 10 results in 597 ms.
- Follow ups: None for exclude-domain filtering.

### 2026-12-18 · Copilot · Domain filter live check
- Changed: Tested `--include nodejs.org` through local SearXNG.
- Verified: A fresh query returned 8 sources, all from `nodejs.org`, and SearXNG succeeded with 10 results in 415 ms.
- Follow ups: None for include-domain filtering.

### 2026-12-18 · Copilot · Session reuse live check
- Changed: Tested repeated search with the same session ID.
- Verified: The first call returned 7 passages. The second call reported `Skipped 7 passages this session already returned` and returned a fresh set of 7 passages.
- Follow ups: None for session reuse.

### 2026-12-18 · Copilot · Offline search live check
- Changed: Tested offline cache-only search.
- Verified: `seekpack search "Node.js native TypeScript support" --offline` returned a high-confidence answer from 8 cached sources and 0 backend calls. The output explicitly reported `Offline: searched only pages already in the local cache`.
- Follow ups: None for offline search.

### 2026-12-18 · Copilot · Fetch and expand live check
- Changed: Tested fetching a public page and expanding its cached passage.
- Verified: `fetch https://example.com/` returned the Example Domain passage `tqa5isi.0`; `expand tqa5isi.0` returned the same cached text and title instantly.
- Follow ups: None for fetch and expand.

### 2026-12-18 · Copilot · OpenAPI and status CLI check
- Changed: Tested CLI OpenAPI and status output.
- Verified: `seekpack openapi` returned seekpack v0.4.0 with all 10 `/api/*` paths; `seekpack status --json` returned v0.4.0, lexical ranking, cache statistics and the default profile.
- Follow ups: None for OpenAPI and status output.

### 2026-12-18 · Copilot · Client setup generator check
- Changed: Tested setup snippet generation without writing user configuration.
- Verified: `seekpack init codex` printed the expected `[mcp_servers.seekpack]` TOML block; `seekpack init` printed Claude Code, desktop, Cursor, VS Code and Codex setup options.
- Follow ups: None for setup snippet generation.

### 2026-12-18 · Copilot · TypeScript library live check
- Changed: Tested the exported TypeScript `Seekpack` library API directly.
- Verified: `sp.search()` returned the cited answer "Since version 22.6.0", 8 sources, 3 passages and markdown output.
- Follow ups: None for the TypeScript library API.

### 2026-12-18 · Copilot · Python extract and verify check
- Changed: Tested Python client `extract()` and `verify()` against the spawned server.
- Verified: Extract returned exact requests version `2.34.2` and license `Apache-2.0`; verify returned `disputed` with 1 support and 1 contradiction.
- Follow ups: None for Python extract and verify.

### 2026-12-18 · Copilot · Python client live check
- Changed: Tested the dependency-free Python client by spawning the local seekpack server.
- Verified: `Seekpack.spawn(command=["node","dist/cli.js"])` started the server and `search()` returned the cited answer "Since version 22.6.0" with 8 sources and 3 passages.
- Follow ups: None for Python client search.

### 2026-12-18 · Copilot · Packed install live check
- Changed: Installed the generated seekpack tarball into a clean temporary prefix and ran the installed CLI.
- Verified: The installed `seekpack` command reported v0.4.0, printed the full help, and ran `status --json` with expected backend and ranking data.
- Follow ups: None for packed install behavior.

### 2026-12-18 · Copilot · Docker Compose SearXNG fix
- Changed: Fixed private configured SearXNG URLs to bypass the SSRF guard only for the SearXNG backend request, while ordinary page fetches remain blocked from private addresses. Added a focused test.
- Verified: `npm test` passed 55 of 55. Docker Compose built and started; a fresh authenticated search through `http://127.0.0.1:8790/api/search` returned 10 SearXNG results and 8 sources. The stack and test volume were removed afterward.
- Follow ups: None for Docker Compose SearXNG access.

### 2026-12-18 · Copilot · HTTP MCP live check
- Changed: Connected a real MCP SDK client through the streamable HTTP transport and called search.
- Verified: The client listed 9 tools and returned the cited answer "Since version 22.6.0" with 8 sources and 3 passages through `/mcp`.
- Follow ups: None for HTTP MCP transport.

### 2026-12-18 · Copilot · MCP progress live check
- Changed: Tested MCP progress notifications during a real research tool call.
- Verified: A progress callback received 4 notifications: planned 3 searches, then searched the main question, Node.js 24 LTS and Node.js 26 LTS. The research result returned 7 sources.
- Follow ups: None for MCP progress notifications.

### 2026-12-18 · Copilot · MCP resources live check
- Changed: Tested MCP source and watched-pages resources through a real SDK client.
- Verified: `seekpack://source/4ssedzn` returned the cached Node.js Wikipedia page as `text/markdown`; `seekpack://watches` initially showed a stale test watch, which was removed. A second read returned `No pages are watched`.
- Follow ups: None for MCP resources.

### 2026-12-18 · Copilot · MCP sampling live check
- Changed: Connected an MCP SDK client with sampling support and tested model-assisted extract and research synthesis.
- Verified: `extract` reported `extracted_by: your model, with quotes checked against the page` and returned exact PyPI version `2.34.2` and license `Apache-2.0` values with model method. `research` accepted given subquestions and returned a sampled summary with 7 sources.
- Follow ups: None for MCP sampling integration.

### 2026-12-18 · Copilot · npm package live check
- Changed: Built the project and validated the npm package contents.
- Verified: `npm test` passed 54 of 54 tests. `npm pack --dry-run --json` produced seekpack v0.4.0 with 83 files, 85,894 bytes packed and 296,260 bytes unpacked. The package included `dist/cli.js`, `dist/icon.js`, `README.md` and `LICENSE`.
- Follow ups: None for package contents.

### 2026-12-18 · Copilot · Code refresh live check
- Changed: Tested changed-code-file refresh and local search.
- Verified: Initial `--code` indexing added 1 file; after changing the retry limit and base delay, re-indexing reported 1 updated file. A local exact-symbol search returned the updated code passage with `Math.min(2000, 200 * 2 ** attempt)`.
- Follow ups: None for code-file refresh.

### 2026-12-18 · Copilot · Code-file indexing live check
- Changed: Tested code-file indexing with `--code` using a temporary TypeScript fixture.
- Verified: `node dist/cli.js index ".tmp-code-index" --code` indexed 1 TypeScript file. A local search for the exact symbol `retryWithBackoff` returned the source and a code passage with score 0.87. The short answer was not generated, but the code evidence was returned.
- Follow ups: Test code-file refresh and changed-file updates.

### 2026-12-18 · Copilot · Authenticated HTTP live check
- Changed: Tested bearer-token authentication on the seekpack HTTP server.
- Verified: Missing and wrong bearer tokens both returned HTTP 401 with `missing or wrong bearer token`; the correct test token returned HTTP 200 and the cited answer "Since version 22.6.0" with 8 sources.
- Follow ups: None for HTTP authentication.

### 2026-12-18 · Copilot · Scheduled webhook live check
- Changed: Tested scheduled watch webhook delivery with local page and receiver servers.
- Verified: A local page changed from "Original text for watch" to "Changed text for watch"; `node dist/cli.js watch --every 1m --webhook http://127.0.0.1:8793` detected 1 changed page and reported `webhook ok`. The receiver got a JSON POST containing `source: seekpack`, the changed URL, removed passage and markdown report.
- Follow ups: None for scheduled webhook delivery.

### 2026-12-18 · Copilot · Scheduled watch live check
- Changed: Tested scheduled watch with a one-minute interval through the real CLI.
- Verified: `node dist/cli.js watch --every 1m` checked 1 watched page in two cycles, with 0 changes. The loop was stopped after 65 seconds. A 1-second interval was correctly rejected because the minimum interval is 1 minute.
- Follow ups: Test scheduled webhook delivery with a local HTTP receiver.

### 2026-12-18 · Copilot · Built-in benchmark check
- Changed: Ran the built-in 10-case benchmark without a configured search backend and again through local SearXNG.
- Verified: Without SearXNG, recall was 35%, answer precision 40%, answer rate 50%, p50 4.672 seconds and 0 errors. With SearXNG, recall rose to 55%, answer precision 28.6%, answer rate 70%, p50 2.558 seconds and 0 errors. SearXNG improved recall and latency, but the answer classifier still missed several facts.
- Follow ups: Improve answer scoring and rerun the benchmark after v5 work.

### 2026-12-18 · Copilot · MCP stdio live check
- Changed: Connected a real MCP SDK client to the seekpack stdio server and called its search tool.
- Verified: The client listed 9 tools (`search`, `fetch`, `expand`, `research`, `crawl`, `verify`, `extract`, `watch`, `status`) and called `search` successfully. The MCP result returned the cited answer "Since version 22.6.0", 8 sources and 3 passages. Search reused the local cache; DuckDuckGo remained blocked by a bot check.
- Follow ups: Test MCP sampling for research and extract with a client that supports sampling.

### 2026-12-18 · Copilot · HTTP API live check
- Changed: Tested the seekpack HTTP server and OpenAPI endpoint through real requests.
- Verified: `node dist/cli.js serve --port 8791` served `/api/search`; a POST returned the cited answer "Since version 22.6.0", 8 sources and 3 passages. `/openapi.json` reported seekpack v0.4.0 and all 10 JSON API paths. DuckDuckGo remained blocked by a bot check.
- Follow ups: Test authenticated HTTP access and MCP client integration.

### 2026-12-18 · Copilot · Watch live CLI check
- Changed: Tested watch baseline, unchanged recheck, list and remove through the real CLI.
- Verified: `node dist/cli.js watch "https://example.com/" --focus "Example Domain"` created a baseline; the second check returned `unchanged` with no added or removed passages; `--list` showed the stored watch; `--remove` deleted it.
- Follow ups: Test scheduled watch with `--every` and a webhook.

### 2026-12-18 · Copilot · Local folder search check
- Changed: Tested local folder indexing and search with temporary Markdown fixtures.
- Verified: `node dist/cli.js index` indexed 2 files; a database query returned the cited answer "Production should use PostgreSQL" from `decisions.md`; a Node.js migration query returned "The next migration target is Node.js 26" from `releases.md` and included the second local source. Both answers were medium confidence, and lexical ranking was used.
- Follow ups: Test code-file indexing with `--code` and local-folder refresh behavior.

### 2026-12-18 · Copilot · Crawl live CLI check
- Changed: Tested a live documentation crawl and query ranking through the real CLI.
- Verified: `node dist/cli.js crawl "https://nodejs.org/en/about/previous-releases" --query "release schedule" --pages 10` discovered the site through `llms.txt`, crawled 1 page under `/en/about/`, and ranked the release schedule passage first with score 0.92. It completed in 1.134 seconds. Many Node.js API pages were skipped because robots.txt denied them.
- Follow ups: Test crawl on a site with multiple allowed pages when one is available.

### 2026-12-18 · Copilot · Verify live CLI check
- Changed: Tested claim verification through local SearXNG with a real Node.js TypeScript-support claim.
- Verified: `node dist/cli.js verify "Node.js 22.6 added native TypeScript support" --json` returned a `disputed` verdict judged by rules: 1 supporting passage, 1 contradicting passage and 21 related passages from 8 sources. The check completed in 6.908 seconds. The support source said version 22.6 added native support; the contradiction source discussed TypeScript 5.8, so the rule-based classifier did not interpret it as the same topic.
- Follow ups: Test verify with MCP sampling when a client supports it.

### 2026-12-18 · Copilot · Research live CLI check
- Changed: Tested deep research through local SearXNG with a real comparison question.
- Verified: `node dist/cli.js research "Compare Node.js 24 and Node.js 26 LTS" --deep` generated 5 rule-based subquestions, 17 passages from 9 sources, shared citations, a merged report and a differing-hours conflict. It completed in 2.876 seconds. One Medium source failed with HTTP 403. No gaps were reported.
- Follow ups: Test MCP sampling for research synthesis when a client supports it.

### 2026-12-18 · Copilot · Extract live CLI check
- Changed: Tested direct URL and search-first extraction through the real CLI.
- Verified: `node dist/cli.js extract "https://pypi.org/project/requests/" -f "version,license" --json` returned exact rule-based values `2.34.2` and `Apache-2.0` with a PyPI citation. Search-first extraction with SearXNG returned fields and sources, but a broad Node.js query produced a sentence-level version value rather than a precise release number; rule-based extraction is less precise than model sampling for that query.
- Follow ups: Test extract with MCP sampling when a client supports it.

### 2026-12-18 · Copilot · SearXNG live API check
- Changed: Tested seekpack with a local SearXNG container through the real CLI.
- Verified: SearXNG JSON search returned 20 results directly; `SEEKPACK_ALLOW_PRIVATE=1 SEEKPACK_SEARXNG_URL=http://127.0.0.1:8888 node dist/cli.js search "What changed in Node.js 24 LTS in December 2026?" --budget 1500` returned 10 SearXNG results, 8 sources and a cited answer. SearXNG succeeded in 609 ms. One SitePoint source was blocked by HTTP 403.
- Follow ups: None for the SearXNG backend test.

### 2026-12-18 · Copilot · Tavily live API check
- Changed: Tested seekpack with a Tavily API key through the real CLI.
- Verified: `node dist/cli.js doctor` showed Tavily available; a live factual search returned 10 Tavily results, 8 sources and a high-confidence cited answer for Node.js TypeScript support. Tavily succeeded in 1.584 seconds. A LinkedIn source was skipped by robots.txt, and DuckDuckGo remained blocked by a bot check.
- Follow ups: Test key deleted; no key remains to rotate.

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
