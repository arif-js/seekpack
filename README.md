<div align="center">

<img src="assets/icon.svg" alt="seekpack icon" width="128" height="128" />

# seekpack

**A local search engine for AI agents, with citations.**

Ask one question and get the best quotes from the web, docs, code, package registries and your own folders, trimmed to your token budget. Runs on your machine, with no account and no paid API.

[![npm](https://img.shields.io/npm/v/seekpack)](https://www.npmjs.com/package/seekpack)
[![CI](https://github.com/arif-js/seekpack/actions/workflows/ci.yml/badge.svg)](https://github.com/arif-js/seekpack/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-server-8A2BE2)](https://modelcontextprotocol.io)
[![Glama](https://glama.ai/mcp/servers/arif-js/seekpack/badges/score.svg)](https://glama.ai/mcp/servers/arif-js/seekpack)
[![Node](https://img.shields.io/node/v/seekpack)](https://nodejs.org)
[![GitHub stars](https://img.shields.io/github/stars/arif-js/seekpack?style=social)](https://github.com/arif-js/seekpack)

[Why](#why) · [Install](#install) · [Add it to your agent](#add-it-to-your-agent) · [Tools](#tools) · [CLI](#cli) · [Configuration](#configuration) · [How it works](#how-a-search-runs)

</div>

---

One MCP tool call searches the web, docs, code, package registries and your own folders, reads the pages, ranks the passages and hands back an **evidence pack**: the best quotes, with citations, trimmed to the token budget you ask for. Every search opens with a one sentence short answer quoted from the best source. Bigger questions go to `research`, which splits them into sub questions and returns one merged pack, `extract` pulls named fields out of pages, `crawl` reads a whole docs site, `verify` checks a claim against sources, and `watch` tells you what changed on a page.

```
seekpack search "how does postgres autovacuum decide when to run" --budget 1500
```

## Why

Agents waste most of their context on search. A typical loop is search, open five pages, scroll through navigation and cookie banners, search again. seekpack does that loop once and returns only what matters:

- **Evidence packs.** Passages from real pages, ranked against your question, packed into `budget_tokens`. Citation numbers like `[2]` and stable passage ids like `k3x9a2.4`.
- **Short answer first.** Each search pack opens with the one sentence from the top passages that best answers the question, quoted as written, with its citation, a confidence level and how many other sources agree. An agent can stop there or read on. Turn it off with `answer: false`.
- **Pull fields, not pages.** `extract` takes a list of fields (price, license, latest version, rate limit) and a URL or a query, and returns a table of values, each with the exact quote it came from. Tables and `Label: value` lines are read by rules; with MCP sampling your model fills the rest, and any value whose quote is not on the page is dropped.
- **Research in one call.** `research` breaks a question into sub questions (with your own model through MCP sampling when the client supports it, otherwise with built in rules), searches them in parallel and returns one pack with shared citation numbers. Ask it to `synthesize` and your model writes a short cited summary on top.
- **Check claims.** `verify` searches for a statement, sorts the passages into those that support it, contradict it or only relate to it, and gives a verdict (supported, contradicted, disputed, not enough evidence) with the quotes. Numbers and negation are compared by rules, or by your own model through MCP sampling.
- **Your own files.** Point `localPaths` at folders of notes, docs, PDFs or code and the `local` source searches them next to the web, with the same ranking and citations. Only changed files are read again.
- **Watch pages.** `watch` saves a snapshot of a page's passages; the next call returns only the passages that were added or removed. Use `focus` to watch one topic on a busy page. `seekpack watch --every 6h`, or `SEEKPACK_WATCH_EVERY` with `serve`, rechecks on a schedule and can POST changes to a webhook.
- **Cheap rechecks.** Cached pages keep the site's `ETag` and `Last-Modified`. When a page is stale, seekpack asks the site whether it changed and reuses the cached copy on a 304, so watch and fresh reads cost one small request.
- **Progress and resources.** `research` and `crawl` send MCP progress notifications when the client asks for them. Cached pages are MCP resources at `seekpack://source/{id}`, and `seekpack://watches` lists watched pages, so clients can attach them without a tool call.
- **Follow up rounds.** When a research sub question comes back thin, `research` rephrases it and searches again (`max_rounds`), then lists the gaps it could not fill and the figures that differ between sources.
- **Crawl docs sites.** `crawl` finds a site's pages from `llms.txt`, then `sitemap.xml`, then links, stays inside the starting folder, and either ranks every page against your query or returns a table of contents.
- **Package registries.** The `packages` source searches npm, PyPI and crates.io, and package pages come back as clean facts (version, license, runtime, dependencies, repo) followed by the README.
- **Markdown first.** When a site publishes `llms.txt`, seekpack fetches the `.md` copy of each page instead of the HTML.
- **JavaScript pages.** If Playwright is installed, pages that are empty without JavaScript or that show a bot check are rendered in headless Chromium, with the same network guard on every request.
- **Expand by id.** If a passage is cut short, `expand` returns the text around it from the local cache, instantly, with no new network call.
- **Many sources, fused.** SearXNG or DuckDuckGo for the web, plus Wikipedia, GitHub, Stack Exchange, arXiv and Hacker News. Brave, Tavily, Exa, Serper (Google results) and Jina join in if you have keys. Results are merged with reciprocal rank fusion, and pages that several engines agree on rank higher.
- **Clean text.** Readability extraction to markdown, code blocks and tables kept whole, PDFs read page by page, GitHub files and READMEs fetched raw.
- **Good ranking without a GPU.** BM25 plus question coverage, title match, source quality, freshness and engine agreement. Install `@huggingface/transformers` and it adds a local embedding model and a cross encoder reranker (about 50 MB, CPU).
- **Follow up searches skip repeats.** Pass the same `session_id` and passages you already have are left out.
- **Safe by default.** Refuses private network addresses and local hosts, follows robots.txt, rate limits per host, caps page size and HTML nesting, strips hidden text, flags passages that look like instructions to an AI, and detects bot check pages instead of returning them as content.

## Install

Needs Node 22.19 or newer.

```
npm i -g seekpack
```

Optional neural reranking:

```
npm i -g @huggingface/transformers
```

Optional headless browser for JavaScript heavy pages:

```
npm i -g playwright
npx playwright install chromium
```

## Add it to your agent

Claude Code:

```
claude mcp add seekpack -- npx -y seekpack
```

Codex:

```
seekpack init codex --write
```

That adds a `[mcp_servers.seekpack]` block to `~/.codex/config.toml`.

Claude Desktop, Cursor or VS Code:

```
seekpack init cursor --write
```

`seekpack init` with no client prints the JSON for each one.

## Tools

| Tool | What it does |
| --- | --- |
| `search` | Question in, evidence pack out, with a short cited answer on top. Options: `answer: false` to leave the short answer off, `budget_tokens`, `mode` (quick, balanced, deep), `sources` (web, news, code, docs, papers, qa, wiki, packages, local), `include_domains`, `exclude_domains`, `time_range`, `after`, `before`, `lang`, `region`, `max_sources`, `session_id`, `fetch: false` for snippets only, `offline` for cache only, `profile`, `format` (markdown or json). |
| `fetch` | Read one URL as passages. `focus` returns only the passages about a topic, `section` picks a heading, `offset` pages through long documents. |
| `research` | A bigger question in, one merged pack out. Options: `sub_questions` to set the plan yourself, `depth` (standard or deep), `max_rounds` (1 to 3) for follow up searches, `budget_tokens` up to 32000, `sources`, `domains`, `time_range`, `synthesize`, `session_id`, `format`. |
| `extract` | Named fields out of pages. Options: `fields` (names, or `{ name, description }`), `url` (one or several) or `query` to search first, `max_pages`, `sources`, `budget_tokens`. Returns a table of values, each with its quote and source. |
| `verify` | A claim in, a verdict out, with the supporting and contradicting quotes. Options: `budget_tokens`, `sources`, `include_domains`, `exclude_domains`, `time_range`, `mode`. |
| `watch` | Snapshot a page, then report what changed. Options: `url` (leave out to recheck every watched page), `action` (check, list, remove), `focus`, `budget_tokens`. |
| `crawl` | Read a docs site. Options: `url`, `query` to rank pages against, `max_pages` (up to 100), `same_path: false` to leave the starting folder, `budget_tokens`, `format`. |
| `expand` | More text around a passage id, or the start of a source by its id. Served from the cache. |
| `status` | Which backends are on, why the others are off, ranking mode, cache size. |

Every result is markdown by default, ready for the model to read, and also carries the full structure as MCP structured content.

## CLI

```
seekpack search "rust borrow checker two phase borrows" -s code,qa -m deep
seekpack fetch https://arxiv.org/abs/1706.03762 --focus "positional encoding"
seekpack research "compare SQLite and DuckDB for analytics" --deep
seekpack research "lib retry behaviour" --sub "retry backoff;retry limits"
seekpack research "postgres connection pooling options" --rounds 2
seekpack crawl https://docs.example.com/guide/ --query "authentication" --pages 30
seekpack verify "Node 22 ships a built in SQLite module"
seekpack extract https://example.com/pricing -f "pro price,free tier limits,license"
seekpack extract --query "redis latest stable version" -f "version,release date"
seekpack watch https://nodejs.org/en/about/previous-releases --focus "LTS"
seekpack watch
seekpack watch --every 6h --webhook https://hooks.example.com/seekpack
seekpack index ~/notes ~/work/docs
seekpack search "how do we roll back the api" -s local,web
seekpack openapi
seekpack bench
seekpack expand k3x9a2.4
seekpack status
seekpack doctor
seekpack serve --port 8790
```

`serve` exposes MCP over HTTP at `/mcp` and a JSON API at `/api/search`, `/api/fetch`, `/api/expand`, `/api/research`, `/api/verify`, `/api/extract`, `/api/crawl`, `/api/watch`, `/api/index` and `/api/status`, bound to 127.0.0.1. Set `SEEKPACK_TOKEN` to require a bearer token. The OpenAPI 3.1 spec is at `/openapi.json` (also `seekpack openapi`), so tools that import OpenAPI, like custom GPT actions or agent frameworks, can call seekpack directly. `/api/index` only refreshes the folders in your config; the API cannot index other paths. The seekpack icon is served at `/favicon.svg` (and `/favicon.ico`) without a token, and the MCP server reports it in its server info, so clients that show server icons display it.

`bench` runs ten built in questions with known answers and prints recall, tokens used, latency, and how often the short answer is given and right, so you can compare backends and settings. Pass a JSON file of `{ "query", "expect": [...] }` cases to use your own.

## Configuration

Environment variables, or the same keys in `~/.seekpack/config.json`:

| Variable | Use |
| --- | --- |
| `SEEKPACK_SEARXNG_URL` | Your SearXNG instance. The steadiest free web search. Enable the json format in its settings.yml. |
| `BRAVE_API_KEY`, `TAVILY_API_KEY`, `EXA_API_KEY`, `SERPER_API_KEY`, `JINA_API_KEY` | Optional paid web backends. |
| `GITHUB_TOKEN` | Higher GitHub rate limits. |
| `SEEKPACK_BUDGET` | Default token budget (2000). |
| `SEEKPACK_MODE` | Default mode (balanced). |
| `SEEKPACK_RERANK` | auto, neural or lexical. |
| `SEEKPACK_PROFILE` | default, dev, research, news, or your own. |
| `SEEKPACK_DISABLE` | Backends to turn off, comma separated. |
| `SEEKPACK_BROWSER` | auto (use Playwright when installed) or off. |
| `SEEKPACK_LOCAL_PATHS` | Folders for the `local` source, separated by commas. They are indexed at most once a minute, when a search asks for `local`. |
| `SEEKPACK_LOCAL_CODE` | Set to 1 to also index source code files in those folders. |
| `SEEKPACK_WATCH_EVERY` | With `serve`, recheck watched pages this often, like `30m`, `6h` or `1d` (1 minute at least). |
| `SEEKPACK_WATCH_WEBHOOK` | URL that gets a JSON POST (`changed`, `markdown`) when a scheduled check finds a change. |
| `SEEKPACK_HOME` | Where the cache and models live (`~/.seekpack`). |

Profiles in `config.json` boost or block domains and set default sources:

```json
{
  "profile": "mine",
  "profiles": {
    "mine": { "boost": ["docs.python.org"], "block": ["pinterest.com"], "sources": ["web", "code"] }
  }
}
```

Without SearXNG or a key, web search uses DuckDuckGo's HTML page, which can rate limit under heavy use. Running SearXNG locally takes one Docker command:

```
docker run -d -p 8888:8080 searxng/searxng
export SEEKPACK_SEARXNG_URL=http://localhost:8888
```

## Docker

`docker-compose.yml` runs seekpack together with its own SearXNG, so web search needs no keys and never falls back to DuckDuckGo:

```
SEEKPACK_TOKEN=pick-a-long-random-token docker compose up -d
```

Before the first start, change `secret_key` in `docker/searxng/settings.yml`. seekpack then listens on `http://127.0.0.1:8790`: MCP at `/mcp`, the JSON API at `/api/*` and the spec at `/openapi.json`. The cache lives in the `seekpack-data` volume. To search your own folders from the container, mount them and set `SEEKPACK_LOCAL_PATHS` to the paths inside it.

Agents connect over HTTP, for example in Claude Code:

```
claude mcp add --transport http seekpack http://127.0.0.1:8790/mcp --header "Authorization: Bearer pick-a-long-random-token"
```

## Library

```ts
import { Seekpack } from "seekpack";

const sp = new Seekpack();
const { markdown, data } = await sp.search({ query: "what changed in TypeScript 5.8", budget_tokens: 1500 });
```

## Python

The `python/` folder has a small client with no dependencies. It talks to `seekpack serve`, and can start it for you:

```python
from seekpack import Seekpack

with Seekpack.spawn() as sp:
    print(sp.search_markdown("what changed in TypeScript 5.8", budget_tokens=1500))
    pack = sp.research("compare SQLite and DuckDB for analytics", max_rounds=2)
    print(pack["sources"], pack["gaps"])
    print(sp.verify("Python 3.13 removed the GIL by default")["verdict"])
    print(sp.watch("https://docs.python.org/3/whatsnew/index.html"))
    print(sp.extract(["version", "license"], url="https://pypi.org/project/requests/")["fields"])
```

## How a search runs

1. Plan which backends fit the sources asked for, and in deep mode add query variants.
2. Query them in parallel, with a circuit breaker for backends that keep failing.
3. Fuse the lists, canonicalize URLs, drop duplicates and filtered domains.
4. Pick the top pages with at most two per site, then fetch them through the cache.
5. Extract markdown and split it into heading aware passages of about 380 tokens.
6. Score every passage, rerank the top 40 with the neural models when installed, drop near duplicates.
7. Pack the best passages into the budget, at most three per source, and render with citations.

## Development

```
npm install
npm test
```

## Support

If seekpack helped you, please consider giving it a star on GitHub.

Found a bug or have a suggestion? Open an [issue](https://github.com/arif-js/seekpack/issues).

## License

MIT
