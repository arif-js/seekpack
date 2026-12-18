# seekpack

A local search engine for AI agents. One MCP tool call searches the web and developer sources, reads the pages, ranks the passages and hands back an **evidence pack**: the best quotes, with citations, trimmed to the token budget you ask for.

Runs on your machine. No server, no account, no paid API needed. MIT licensed.

```
seekpack search "how does postgres autovacuum decide when to run" --budget 1500
```

## Why

Agents waste most of their context on search. A typical loop is search, open five pages, scroll through navigation and cookie banners, search again. seekpack does that loop once and returns only what matters:

- **Evidence packs.** Passages from real pages, ranked against your question, packed into `budget_tokens`. Citation numbers like `[2]` and stable passage ids like `k3x9a2.4`.
- **Expand by id.** If a passage is cut short, `expand` returns the text around it from the local cache, instantly, with no new network call.
- **Many sources, fused.** SearXNG or DuckDuckGo for the web, plus Wikipedia, GitHub, Stack Exchange, arXiv and Hacker News. Brave, Tavily and Exa join in if you have keys. Results are merged with reciprocal rank fusion, and pages that several engines agree on rank higher.
- **Clean text.** Readability extraction to markdown, code blocks and tables kept whole, PDFs read page by page, GitHub files and READMEs fetched raw.
- **Good ranking without a GPU.** BM25 plus question coverage, title match, source quality, freshness and engine agreement. Install `@huggingface/transformers` and it adds a local embedding model and a cross encoder reranker (about 50 MB, CPU).
- **Follow up searches skip repeats.** Pass the same `session_id` and passages you already have are left out.
- **Safe by default.** Refuses private network addresses and local hosts, follows robots.txt, rate limits per host, caps page size, strips hidden text, flags passages that look like instructions to an AI, and detects bot check pages instead of returning them as content.

## Install

Needs Node 22.19 or newer.

```
npm i -g seekpack
```

Optional neural reranking:

```
npm i -g @huggingface/transformers
```

## Add it to your agent

Claude Code:

```
claude mcp add seekpack -- npx -y seekpack
```

Claude Desktop, Cursor or VS Code:

```
seekpack init cursor --write
```

`seekpack init` with no client prints the JSON for each one.

## Tools

| Tool | What it does |
| --- | --- |
| `search` | Question in, evidence pack out. Options: `budget_tokens`, `mode` (quick, balanced, deep), `sources` (web, news, code, docs, papers, qa, wiki), `include_domains`, `exclude_domains`, `time_range`, `after`, `before`, `lang`, `region`, `max_sources`, `session_id`, `fetch: false` for snippets only, `offline` for cache only, `profile`, `format` (markdown or json). |
| `fetch` | Read one URL as passages. `focus` returns only the passages about a topic, `section` picks a heading, `offset` pages through long documents. |
| `expand` | More text around a passage id, or the start of a source by its id. Served from the cache. |
| `status` | Which backends are on, why the others are off, ranking mode, cache size. |

Every result is markdown by default, ready for the model to read, and also carries the full structure as MCP structured content.

## CLI

```
seekpack search "rust borrow checker two phase borrows" -s code,qa -m deep
seekpack fetch https://arxiv.org/abs/1706.03762 --focus "positional encoding"
seekpack expand k3x9a2.4
seekpack status
seekpack doctor
seekpack serve --port 8790
```

`serve` exposes MCP over HTTP at `/mcp` and a JSON API at `/api/search`, `/api/fetch`, `/api/expand` and `/api/status`, bound to 127.0.0.1. Set `SEEKPACK_TOKEN` to require a bearer token.

## Configuration

Environment variables, or the same keys in `~/.seekpack/config.json`:

| Variable | Use |
| --- | --- |
| `SEEKPACK_SEARXNG_URL` | Your SearXNG instance. The steadiest free web search. Enable the json format in its settings.yml. |
| `BRAVE_API_KEY`, `TAVILY_API_KEY`, `EXA_API_KEY` | Optional paid web backends. |
| `GITHUB_TOKEN` | Higher GitHub rate limits. |
| `SEEKPACK_BUDGET` | Default token budget (2000). |
| `SEEKPACK_MODE` | Default mode (balanced). |
| `SEEKPACK_RERANK` | auto, neural or lexical. |
| `SEEKPACK_PROFILE` | default, dev, research, news, or your own. |
| `SEEKPACK_DISABLE` | Backends to turn off, comma separated. |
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

## Library

```ts
import { Seekpack } from "seekpack";

const sp = new Seekpack();
const { markdown, data } = await sp.search({ query: "what changed in TypeScript 5.8", budget_tokens: 1500 });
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

## License

MIT
