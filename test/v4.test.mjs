import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { Seekpack } from "../dist/engine.js";
import { MemoryCache } from "../dist/cache.js";
import { shortAnswer, splitSentences } from "../dist/answer.js";
import { createMcpServer } from "../dist/mcp.js";
import { parseEvery, runWatchOnce, startWatchLoop } from "../dist/schedule.js";
import { bench } from "../dist/bench.js";
import { serper, jina, searxng } from "../dist/backends/web.js";
import { Http } from "../dist/net/http.js";
import { loadConfig } from "../dist/config.js";

const html = (title, body) => `<html><head><title>${title}</title></head><body><article><h1>${title}</h1>${body}</article></body></html>`;
const filler = (t, n) => Array.from({ length: n }, (_, i) => `<p>${t} note ${i}: background on servers, settings and how operators run them in production.</p>`).join("");

function makeSite() {
  return {
    "https://pg.test/docs/ports": html("PostgreSQL ports", "<p>PostgreSQL listens on port 5432 by default.</p>" + filler("Ports", 4)),
    "https://blog.test/pg-port": html("A post about ports", "<p>By default PostgreSQL listens on port 5432 for TCP connections.</p>" + filler("Blog", 4)),
    "https://shop.test/pricing": html(
      "Pricing",
      "<table><tr><th>Plan</th><th>Price</th></tr><tr><td>Free</td><td>$0</td></tr><tr><td>Pro</td><td>$12 per month</td></tr></table><p>License: MIT</p><p>Latest version: 4.2.1</p><p>Uploads can be at most 25 MB per file on every plan.</p>" +
        filler("Pricing", 4)
    ),
  };
}

function mockFetch(log, site = makeSite(), state = {}) {
  return async (input, init = {}) => {
    const u = new URL(String(input));
    log.push({ url: u.toString(), headers: init.headers ?? {} });
    if (u.host === "searx.test") {
      const results = [
        { url: "https://pg.test/docs/ports", title: "PostgreSQL ports", content: "PostgreSQL listens on port 5432", engines: ["google"] },
        { url: "https://blog.test/pg-port", title: "A post about ports", content: "port 5432", engines: ["bing"] },
      ];
      return new Response(JSON.stringify({ results }), { headers: { "content-type": "application/json" } });
    }
    if (u.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /", { headers: { "content-type": "text/plain" } });
    const key = `${u.origin}${u.pathname}`;
    const hit = site[key];
    if (!hit) return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
    if (state.etag) {
      const h = init.headers ?? {};
      const inm = h["if-none-match"] ?? (typeof h.get === "function" ? h.get("if-none-match") : undefined);
      if (inm === state.etag) return new Response(null, { status: 304, headers: { etag: state.etag } });
      return new Response(hit, { headers: { "content-type": "text/html; charset=utf-8", etag: state.etag } });
    }
    return new Response(hit, { headers: { "content-type": "text/html; charset=utf-8" } });
  };
}

function make(extra = {}, log = [], site, state) {
  return new Seekpack(
    { home: mkdtempSync(join(tmpdir(), "seekpack-v4-")), searxngUrl: "https://searx.test", allowPrivateNetwork: true, perHostDelayMs: 0, rerank: "lexical", browser: "off", keys: {}, disable: ["duckduckgo", "wikipedia"], ...extra },
    { fetch: mockFetch(log, site, state), cache: new MemoryCache() }
  );
}

const passage = (id, sourceId, text, score) => ({ id, sourceId, index: 0, heading: "", text, start: 0, end: text.length, tokens: 20, score });

test("splitSentences drops questions, code and short bits", () => {
  const s = splitSentences("What port is it? PostgreSQL listens on port 5432 by default.\n```\ncode here that is long enough\n```\nOk.");
  assert.deepEqual(s, ["PostgreSQL listens on port 5432 by default."]);
});

test("shortAnswer picks the sentence that answers and counts agreeing sources", () => {
  const chosen = [
    passage("a.1", "a", "Some intro text about databases in general. PostgreSQL listens on port 5432 by default.", 3),
    passage("b.1", "b", "By default PostgreSQL listens on port 5432 for TCP connections.", 2),
    passage("c.1", "c", "Bananas are yellow and grow in bunches on tall plants.", 1),
  ];
  const a = shortAnswer("what port does postgresql listen on by default", chosen, (id) => ({ a: 1, b: 2, c: 3 })[id]);
  assert.ok(a);
  assert.match(a.text, /5432/);
  assert.equal(a.citation, a.source_id === "a" ? 1 : 2);
  assert.equal(a.agreeing_sources, 1);
  assert.equal(shortAnswer("how do volcanoes form", chosen, () => 1), undefined);
});

test("search puts a short answer on top, and answer false leaves it off", async () => {
  const sp = make();
  const r = await sp.search({ query: "what port does postgresql listen on by default", budget_tokens: 1200 });
  assert.ok(r.data.answer, "expected a short answer");
  assert.match(r.data.answer.text, /5432/);
  assert.match(r.markdown, /\*\*Short answer\*\*/);
  const off = await sp.search({ query: "what port does postgresql listen on by default", budget_tokens: 1200, answer: false });
  assert.equal(off.data.answer, undefined);
  assert.doesNotMatch(off.markdown, /Short answer/);
});

test("extract reads tables, label lines and sentences by rules", async () => {
  const sp = make();
  const r = await sp.extract({ url: "https://shop.test/pricing", fields: ["license", "latest version", { name: "pro price", description: "monthly price of the Pro plan" }, "max file size"] });
  const by = Object.fromEntries(r.data.fields.map((f) => [f.field, f]));
  assert.equal(by["license"].value, "MIT");
  assert.equal(by["latest version"].value, "4.2.1");
  assert.match(by["pro price"].value, /\$12/);
  assert.match(by["max file size"].value ?? by["max file size"].quote ?? "", /25 MB/);
  assert.match(r.markdown, /\| Field \| Value \| Source \|/);
});

test("extract drops a model value whose quote is not on the page", async () => {
  const sp = make();
  const llm = async () => JSON.stringify({ "enterprise price": { value: "$99", quote: "Enterprise costs $99 a month", page: 1 } });
  const r = await sp.extract({ url: "https://shop.test/pricing", fields: ["enterprise price"] }, llm);
  const f = r.data.fields.find((x) => x.field === "enterprise price");
  assert.ok(!f.value, "made up value should be dropped");
  assert.ok(r.data.notes.some((n) => /enterprise price/i.test(n)));
});

test("a stale page is revalidated with its ETag and reused on 304", async () => {
  const log = [];
  const sp = make({ cacheTtl: { searchSeconds: 0, pageSeconds: 0 } }, log, undefined, { etag: '"v1"' });
  const first = await sp.page("https://pg.test/docs/ports");
  assert.equal(first.cached, false);
  const again = await sp.page("https://pg.test/docs/ports", undefined, { fresh: true });
  assert.equal(again.cached, true);
  assert.equal(sp.revalidated, 1);
  const conditional = log.filter((l) => l.url.startsWith("https://pg.test/docs/ports")).at(-1);
  const h = conditional.headers;
  assert.equal(h["if-none-match"] ?? h.get?.("if-none-match"), '"v1"');
});

test("Serper and Jina backends parse their responses", async () => {
  const fetchImpl = async (input, init) => {
    const u = new URL(String(input));
    if (u.host === "google.serper.dev") {
      assert.equal(new Headers(init.headers).get("x-api-key"), "sk");
      return new Response(JSON.stringify({ organic: [{ link: "https://a.test/x", title: "A", snippet: "about a", date: "2025-01-02" }] }), { headers: { "content-type": "application/json" } });
    }
    if (u.host === "s.jina.ai") {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer jk");
      return new Response(JSON.stringify({ data: [{ url: "https://b.test/y", title: "B", description: "about b", content: "long text ".repeat(40) }] }), { headers: { "content-type": "application/json" } });
    }
    return new Response("no", { status: 404 });
  };
  const cfg = loadConfig({ home: mkdtempSync(join(tmpdir(), "seekpack-v4-")), keys: { serper: "sk", jina: "jk" }, allowPrivateNetwork: true, perHostDelayMs: 0 });
  const http = new Http(cfg, fetchImpl);
  const q = { query: "x", kind: "web", limit: 5 };
  const s = await serper(http, cfg).search(q);
  assert.equal(s[0].url, "https://a.test/x");
  assert.equal(s[0].engine, "serper");
  const j = await jina(http, cfg).search(q);
  assert.equal(j[0].url, "https://b.test/y");
  assert.ok(j[0].content.length > 200);
  const noKeys = loadConfig({ home: cfg.home, keys: {} });
  assert.match(serper(http, noKeys).unavailable(), /SERPER_API_KEY/);
});

test("SearXNG can use a private configured URL without opening page fetches", async () => {
  const cfg = loadConfig({
    home: mkdtempSync(join(tmpdir(), "seekpack-v4-")),
    searxngUrl: "http://searxng:8080",
    allowPrivateNetwork: false,
    perHostDelayMs: 0,
  });
  const fetchImpl = async (input) => {
    assert.equal(new URL(String(input)).hostname, "searxng");
    return new Response(JSON.stringify({ results: [{ url: "https://a.test/x", title: "A", content: "answer" }] }), {
      headers: { "content-type": "application/json" },
    });
  };
  const http = new Http(cfg, fetchImpl);
  const hits = await searxng(http, cfg).search({ query: "x", kind: "web", limit: 5 });
  assert.equal(hits[0].url, "https://a.test/x");
  await assert.rejects(() => http.request("http://127.0.0.1:8080"), /Private network address refused/);
});

test("MCP server registers extract and exposes cached pages as resources", async () => {
  const sp = make();
  const server = createMcpServer(sp);
  const tools = Object.keys(server._registeredTools ?? {});
  for (const t of ["search", "fetch", "expand", "research", "crawl", "verify", "extract", "watch", "status"]) assert.ok(tools.includes(t), `missing ${t}`);
  assert.equal(tools.length, 9);
  assert.ok(server._registeredResources?.["seekpack://watches"], "watches resource");
  const tpl = server._registeredResourceTemplates?.["source"] ?? Object.values(server._registeredResourceTemplates ?? {})[0];
  assert.ok(tpl, "source template");
  const { page } = await sp.page("https://pg.test/docs/ports");
  const listed = await tpl.resourceTemplate.listCallback({});
  assert.ok(listed.resources.some((r) => r.uri === `seekpack://source/${page.id}`));
  const read = await tpl.readCallback(new URL(`seekpack://source/${page.id}`), { id: page.id }, {});
  assert.match(read.contents[0].text, /5432/);
});

test("research reports progress as it goes", async () => {
  const sp = make();
  const calls = [];
  await sp.research({ question: "postgresql default port and settings", sub_questions: ["postgresql default port", "postgresql port settings"], budget_tokens: 1500 }, undefined, (done, total, message) => calls.push({ done, total, message }));
  assert.ok(calls.length >= 2, `got ${calls.length} progress calls`);
  assert.ok(calls.every((c, i) => i === 0 || c.done >= calls[i - 1].done));
});

test("parseEvery reads intervals and refuses tiny ones", () => {
  assert.equal(parseEvery("30m"), 30 * 60e3);
  assert.equal(parseEvery("6h"), 6 * 3600e3);
  assert.equal(parseEvery("1d"), 86400e3);
  assert.equal(parseEvery("90"), 90 * 60e3);
  assert.throws(() => parseEvery("10s"), /1 minute/);
  assert.throws(() => parseEvery("soon"), /interval/);
});

test("scheduled watch posts changes to the webhook", async () => {
  const site = makeSite();
  const sp = make({}, [], site);
  await sp.watch({ url: "https://pg.test/docs/ports" });
  site["https://pg.test/docs/ports"] = html("PostgreSQL ports", "<p>PostgreSQL 18 still listens on port 5432 by default, and now also supports a new socket option.</p>" + filler("Ports", 4));
  const got = [];
  const hook = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      got.push(JSON.parse(body));
      res.end("ok");
    });
  });
  await new Promise((r) => hook.listen(0, "127.0.0.1", r));
  try {
    const url = `http://127.0.0.1:${hook.address().port}/hook`;
    const run = await runWatchOnce(sp, url);
    assert.equal(run.checked, 1);
    assert.equal(run.changed.length, 1);
    assert.equal(run.webhook.ok, true);
    assert.equal(got.length, 1);
    assert.equal(got[0].source, "seekpack");
    assert.equal(got[0].changed[0].url, "https://pg.test/docs/ports");
    const quiet = await runWatchOnce(sp, url);
    assert.equal(quiet.changed.length, 0);
    assert.equal(quiet.webhook, undefined);
    assert.equal(got.length, 1);
    const runs = [];
    await new Promise((resolve) => {
      const stop = startWatchLoop(sp, 60e3, { onRun: (r) => (runs.push(r), stop(), resolve()) });
    });
    assert.equal(runs.length, 1);
  } finally {
    hook.close();
  }
});

test("bench scores the short answer", async () => {
  const sp = make();
  const r = await bench(sp, { cases: [{ query: "what port does postgresql listen on by default", expect: ["5432"] }, { query: "what port does postgresql listen on by default", expect: ["3306"] }] });
  assert.equal(r.rows[0].answer_hit, true);
  assert.equal(r.rows[1].answer_hit, false);
  assert.equal(r.summary.answer_rate, 1);
  assert.equal(r.summary.answer_precision, 0.5);
});
