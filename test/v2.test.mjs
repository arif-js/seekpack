import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Seekpack } from "../dist/engine.js";
import { MemoryCache } from "../dist/cache.js";
import { decompose } from "../dist/research.js";
import { parseLinks, parseLlmsLinks, parseSitemap } from "../dist/crawl.js";
import { pypiCandidates, registryToMarkdown } from "../dist/backends/packages.js";
import { looksLikeBotWall, rewriteForFetch } from "../dist/extract/index.js";
import { bench } from "../dist/bench.js";
import { createMcpServer } from "../dist/mcp.js";
import { serve } from "../dist/http-server.js";

const html = (title, body) => `<html><head><title>${title}</title></head><body><article><h1>${title}</h1>${body}</article></body></html>`;
const para = (t, n) => Array.from({ length: n }, (_, i) => `<p>${t} ${i}: details about configuration, caching and retries that a careful reader needs.</p>`).join("");

const site = {
  "https://docs.lib.test/llms.txt": ["text/plain", "# Lib docs\n\n- [Intro](https://docs.lib.test/guide/intro)\n- [Caching](/guide/caching)\n- [Blog](https://docs.lib.test/blog/post)\n"],
  "https://docs.lib.test/guide/intro.md": ["text/markdown", "# Intro\n\nLib is a small library. It retries failed requests three times by default and caches responses for five minutes."],
  "https://docs.lib.test/guide/caching.md": ["text/markdown", "# Caching\n\nSet cacheTtl to change how long responses are cached. Use cache: false to turn caching off for one call."],
  "https://docs.lib.test/blog/post.md": ["text/markdown", "# Blog post\n\nRelease notes for version two of lib, with faster retries."],
  "https://docs.lib.test/guide/": ["text/html", html("Guide", para("Guide", 5))],
  "https://plain.test/docs/start": ["text/html", html("Start", para("Start", 6) + '<a href="/docs/install">Install</a><a href="/docs/config#x">Config</a><a href="/other/page">Other</a><a href="https://elsewhere.test/x">Out</a>')],
  "https://plain.test/docs/install": ["text/html", html("Install", para("Install with npm i plainlib", 6))],
  "https://plain.test/docs/config": ["text/html", html("Config", para("Config option retries", 6))],
  "https://plain.test/other/page": ["text/html", html("Other", para("Other", 4))],
  "https://registry.npmjs.org/-/v1/search": ["application/json", JSON.stringify({ objects: [{ package: { name: "fast-retry", version: "2.1.0", description: "Retry failed promises with backoff", date: "2025-06-01T00:00:00Z" }, downloads: { weekly: 12345 } }] })],
  "https://registry.npmjs.org/fast-retry": ["application/json", JSON.stringify({ name: "fast-retry", description: "Retry failed promises with backoff", "dist-tags": { latest: "2.1.0" }, time: { "2.1.0": "2025-06-01T00:00:00Z" }, versions: { "2.1.0": { license: "MIT", dependencies: {}, types: "index.d.ts" } }, readme: "# fast-retry\n\nUse retry(fn, { retries: 3 }) to retry with exponential backoff and jitter. " + "It works in Node and browsers. ".repeat(20) })],
  "https://pypi.org/pypi/tenacity/json": ["application/json", JSON.stringify({ info: { name: "tenacity", version: "9.0.0", summary: "Retry code until it succeeds", description: "# Tenacity\n\nTenacity is a general purpose retrying library for Python. " + "Decorate a function with @retry. ".repeat(20), description_content_type: "text/markdown", requires_python: ">=3.8" }, urls: [{ upload_time_iso_8601: "2024-07-01T00:00:00Z" }] })],
  "https://crates.io/api/v1/crates": ["application/json", JSON.stringify({ crates: [{ name: "backoff", max_version: "0.4.0", description: "Retry operations with exponential backoff", updated_at: "2023-01-01T00:00:00Z", downloads: 9000000 }] })],
  "https://searx.test/search": ["application/json", JSON.stringify({ results: [{ url: "https://docs.lib.test/guide/intro", title: "Lib intro", content: "Lib retries failed requests", engines: ["google"] }, { url: "https://plain.test/docs/config", title: "Plain config", content: "Config option retries", engines: ["bing"] }] })],
};

function mockFetch(log) {
  return async (input) => {
    const u = new URL(String(input));
    log.push(u.toString());
    if (u.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /", { headers: { "content-type": "text/plain" } });
    const hit = site[`${u.origin}${u.pathname}`];
    if (hit) return new Response(hit[1], { headers: { "content-type": `${hit[0]}; charset=utf-8` } });
    return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
  };
}

function make(log = [], extra = {}) {
  return new Seekpack(
    { home: mkdtempSync(join(tmpdir(), "seekpack-v2-")), searxngUrl: "https://searx.test", allowPrivateNetwork: true, perHostDelayMs: 0, rerank: "lexical", browser: "off", keys: {}, disable: ["duckduckgo", "wikipedia"], ...extra },
    { fetch: mockFetch(log), cache: new MemoryCache() }
  );
}

test("decompose splits comparisons and compound questions", () => {
  const a = decompose("compare SQLite and DuckDB for analytics");
  assert.ok(a.some((s) => /^SQLite for analytics$/i.test(s)), a.join(" | "));
  assert.ok(a.some((s) => /^DuckDB for analytics$/i.test(s)));
  const b = decompose("postgres vs mysql replication");
  assert.ok(b.some((s) => s.startsWith("postgres")) && b.some((s) => s.startsWith("mysql")), b.join(" | "));
  const c = decompose("how does raft elect a leader and how does it handle log compaction", "deep");
  assert.ok(c.length >= 3 && c.length <= 6);
});

test("site discovery parsers", () => {
  const l = parseLlmsLinks("[A](/a) [B](https://x.test/b) [C](https://other.test/c)", "https://x.test");
  assert.deepEqual(l.map((x) => x.url), ["https://x.test/a", "https://x.test/b"]);
  assert.deepEqual(parseSitemap("<urlset><url><loc>https://x.test/a</loc></url></urlset>").pages, ["https://x.test/a"]);
  assert.deepEqual(parseSitemap("<sitemapindex><sitemap><loc>https://x.test/s1.xml</loc></sitemap></sitemapindex>").sitemaps, ["https://x.test/s1.xml"]);
  const links = parseLinks('<a href="/b#frag">B</a><a href="c">C</a>', "https://x.test/docs/a");
  assert.deepEqual(links.map((x) => x.url), ["https://x.test/b", "https://x.test/docs/c"]);
});

test("registry pages become readable markdown", () => {
  assert.equal(rewriteForFetch("https://www.npmjs.com/package/@scope/pkg").url, "https://registry.npmjs.org/@scope%2Fpkg");
  assert.equal(rewriteForFetch("https://pypi.org/project/requests/").registry, "pypi");
  assert.equal(rewriteForFetch("https://crates.io/crates/serde").url, "https://crates.io/api/v1/crates/serde");
  const md = registryToMarkdown("npm", JSON.parse(site["https://registry.npmjs.org/fast-retry"][1])).markdown;
  assert.match(md, /Latest version: 2\.1\.0/);
  assert.match(md, /Ships TypeScript types/);
  assert.match(md, /exponential backoff/);
  assert.ok(pypiCandidates("python retry library tenacity").includes("tenacity"));
  assert.ok(looksLikeBotWall({ title: "Just a moment...", markdown: "Checking your browser" }));
  assert.ok(!looksLikeBotWall({ title: "Docs", markdown: "Real content" }));
});

test("package search finds npm, PyPI and crates.io libraries", async () => {
  const sp = make();
  const r = await sp.search({ query: "retry tenacity", sources: ["packages"], budget_tokens: 1500 });
  const urls = r.data.sources.map((s) => s.url);
  assert.ok(urls.some((u) => u.includes("npmjs.com/package/fast-retry")), urls.join(" "));
  assert.ok(urls.some((u) => u.includes("pypi.org/project/tenacity")));
  assert.ok(urls.some((u) => u.includes("crates.io/crates/backoff")));
  assert.match(r.markdown, /Package facts|exponential backoff|retrying library/);
});

test("llms.txt sites are read through their markdown copies", async () => {
  const log = [];
  const sp = make(log);
  const f = await sp.fetch({ url: "https://docs.lib.test/guide/intro" });
  assert.match(f.markdown, /retries failed requests three times/);
  assert.ok(log.includes("https://docs.lib.test/guide/intro.md"));
});

test("crawl uses llms.txt and stays in the start folder", async () => {
  const sp = make();
  const r = await sp.crawl({ url: "https://docs.lib.test/guide/", query: "how long are responses cached", max_pages: 10 });
  assert.equal(r.data.via, "llms.txt");
  assert.ok(!r.data.pages.some((p) => p.url.includes("/blog/")), "blog is outside the folder");
  assert.match(r.markdown, /cacheTtl/);
});

test("crawl follows links when there is no llms.txt or sitemap", async () => {
  const sp = make();
  const r = await sp.crawl({ url: "https://plain.test/docs/start", max_pages: 5 });
  assert.equal(r.data.via, "links");
  const urls = r.data.pages.map((p) => p.url);
  assert.ok(urls.some((u) => u.endsWith("/docs/install")));
  assert.ok(urls.some((u) => u.endsWith("/docs/config")));
  assert.ok(!urls.some((u) => u.includes("/other/") || u.includes("elsewhere")));
  assert.match(r.markdown, /source id/);
});

test("research plans, searches in parallel and merges citations", async () => {
  const sp = make();
  const r = await sp.research({ question: "how does lib handle retries and caching", budget_tokens: 2000 });
  assert.ok(r.data.sub_questions.length >= 2);
  assert.equal(r.data.planned_by, "rules");
  assert.ok(r.data.passages.length > 0);
  assert.match(r.markdown, /## Sources/);
  const asked = [];
  const viaModel = await sp.research({ question: "how does lib handle retries", synthesize: true }, async (prompt) => {
    asked.push(prompt);
    return asked.length === 1 ? '["lib retries", "lib retry count default"]' : "Lib retries three times [1].";
  });
  assert.equal(viaModel.data.planned_by, "your model");
  assert.equal(viaModel.data.summary, "Lib retries three times [1].");
  assert.match(viaModel.markdown, /Summary \(written by your model/);
});

test("bench scores recall from the returned passages", async () => {
  const sp = make();
  const r = await bench(sp, { cases: [{ query: "lib retries", expect: ["three times", "not present anywhere"] }] });
  assert.equal(r.summary.cases, 1);
  assert.equal(r.rows[0].recall, 0.5);
});

test("MCP server registers the v2 tools", () => {
  const tools = Object.keys(createMcpServer(make())._registeredTools ?? {});
  for (const t of ["search", "fetch", "expand", "research", "crawl", "status"]) assert.ok(tools.includes(t), `missing ${t}`);
});

test("Python client talks to the HTTP API", async (t) => {
  const py = spawnSync("python3", ["--version"]);
  if (py.status !== 0) return t.skip("python3 not installed");
  const sp = make();
  const { url, close } = await serve(sp, { port: 0 });
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const code = `import sys; sys.path.insert(0, ${JSON.stringify(join(here, "..", "python"))})
from seekpack import Seekpack
c = Seekpack(${JSON.stringify(url)})
r = c.search("lib retries", budget_tokens=800)
print(len(r["passages"]) > 0, c.search_markdown("lib retries").startswith("# Search"), "backends" in c.status())`;
    const out = await new Promise((resolve) => {
      import("node:child_process").then(({ execFile }) => execFile("python3", ["-I", "-c", code], { timeout: 30000 }, (err, stdout, stderr) => resolve(err ? `ERR ${stderr}` : stdout.trim())));
    });
    assert.equal(out, "True True True");
  } finally {
    await close();
  }
});
