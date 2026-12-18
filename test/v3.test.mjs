import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Seekpack } from "../dist/engine.js";
import { MemoryCache } from "../dist/cache.js";
import { stanceOf, verdictOf } from "../dist/verify.js";
import { findConflicts, rephrase } from "../dist/research.js";
import { indexLocal, fileUrl } from "../dist/local.js";
import { openApiSpec } from "../dist/openapi.js";
import { createMcpServer } from "../dist/mcp.js";
import { serve } from "../dist/http-server.js";

const html = (title, body) => `<html><head><title>${title}</title></head><body><article><h1>${title}</h1>${body}</article></body></html>`;
const filler = (t, n) => Array.from({ length: n }, (_, i) => `<p>${t} note ${i}: background on servers, settings and how operators run them in production.</p>`).join("");

const site = {
  "https://pg.test/docs/ports": html("PostgreSQL ports", "<p>PostgreSQL listens on port 5432 by default.</p>" + filler("Ports", 4)),
  "https://blog.test/pg-port": html("A post about ports", "<p>By default PostgreSQL listens on port 5432 for TCP connections.</p>" + filler("Blog", 4)),
  "https://wrong.test/pg": html("Wrong page", "<p>PostgreSQL listens on port 3306 by default.</p>" + filler("Wrong", 4)),
  "https://news.test/release": html("Release notes", "<p>Version 1.0 ships the core engine.</p>" + filler("Release", 5)),
};

function mockFetch(log) {
  return async (input) => {
    const u = new URL(String(input));
    log.push(u.toString());
    if (u.host === "searx.test") {
      const q = u.searchParams.get("q") ?? "";
      const results = /port|postgres/i.test(q)
        ? [
            { url: "https://pg.test/docs/ports", title: "PostgreSQL ports", content: "PostgreSQL listens on port 5432", engines: ["google"] },
            { url: "https://blog.test/pg-port", title: "A post about ports", content: "port 5432", engines: ["bing"] },
          ]
        : [{ url: "https://news.test/release", title: "Release notes", content: "core engine", engines: ["google"] }];
      return new Response(JSON.stringify({ results }), { headers: { "content-type": "application/json" } });
    }
    if (u.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /", { headers: { "content-type": "text/plain" } });
    const hit = site[`${u.origin}${u.pathname}`];
    if (hit) return new Response(hit, { headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
  };
}

function make(extra = {}, log = []) {
  return new Seekpack(
    { home: mkdtempSync(join(tmpdir(), "seekpack-v3-")), searxngUrl: "https://searx.test", allowPrivateNetwork: true, perHostDelayMs: 0, rerank: "lexical", browser: "off", keys: {}, disable: ["duckduckgo", "wikipedia"], ...extra },
    { fetch: mockFetch(log), cache: new MemoryCache() }
  );
}

test("stanceOf reads figures and negation", () => {
  const claim = "PostgreSQL listens on port 5432 by default";
  assert.equal(stanceOf(claim, "PostgreSQL listens on port 5432 by default.").stance, "supports");
  assert.equal(stanceOf(claim, "PostgreSQL listens on port 3306 by default.").stance, "contradicts");
  assert.equal(stanceOf(claim, "PostgreSQL does not listen on port 5432 by default.").stance, "contradicts");
  assert.equal(stanceOf(claim, "Bananas are yellow and grow in bunches.").stance, "related");
  assert.equal(verdictOf({ supports: 2, contradicts: 0 }), "supported");
  assert.equal(verdictOf({ supports: 0, contradicts: 2 }), "contradicted");
  assert.equal(verdictOf({ supports: 2, contradicts: 2 }), "disputed");
  assert.equal(verdictOf({ supports: 0, contradicts: 0 }), "not enough evidence");
});

test("verify checks a claim against sources", async () => {
  const sp = make();
  const r = await sp.verify({ claim: "PostgreSQL listens on port 5432 by default" });
  assert.equal(r.data.judged_by, "rules");
  assert.equal(r.data.verdict, "supported", r.markdown);
  assert.ok(r.data.supports >= 1);
  assert.match(r.markdown, /Supported/i);
  const viaModel = await sp.verify({ claim: "PostgreSQL listens on port 5432 by default" }, async () => JSON.stringify([{ id: "1", stance: "contradicts", reason: "test" }]));
  assert.equal(viaModel.data.judged_by, "your model");
});

test("local folders are indexed, updated and searched", async () => {
  const dir = mkdtempSync(join(tmpdir(), "seekpack-notes-"));
  mkdirSync(join(dir, "node_modules"));
  writeFileSync(join(dir, "node_modules", "skip.md"), "# Skip\n\nnever indexed");
  writeFileSync(join(dir, "deploy.md"), "# Deploy runbook\n\nTo roll back the zephyr service run the rollback job, then purge the edge cache. " + "Check the dashboards after each step. ".repeat(10));
  writeFileSync(join(dir, "other.txt"), "Shopping list: apples, bread and coffee.");
  const cache = new MemoryCache();
  const first = await indexLocal(cache, [dir]);
  assert.equal(first.added, 2);
  const again = await indexLocal(cache, [dir]);
  assert.equal(again.added + again.updated, 0);
  writeFileSync(join(dir, "other.txt"), "Shopping list: apples, bread, coffee and tea.");
  utimesSync(join(dir, "other.txt"), new Date(), new Date(Date.now() + 5000));
  rmSync(join(dir, "deploy.md"));
  const third = await indexLocal(cache, [dir]);
  assert.equal(third.updated, 1);
  assert.equal(third.removed, 1);

  writeFileSync(join(dir, "deploy.md"), "# Deploy runbook\n\nTo roll back the zephyr service run the rollback job, then purge the edge cache. " + "Check the dashboards after each step. ".repeat(10));
  const log = [];
  const sp = make({ localPaths: [dir] }, log);
  const r = await sp.search({ query: "roll back zephyr service", sources: ["local"] });
  assert.ok(r.data.passages.length > 0, r.markdown);
  assert.ok(r.data.sources.some((s) => s.url.startsWith("file:")), JSON.stringify(r.data.sources));
  assert.ok(!log.some((u) => u.includes("searx.test")), "local only search should not hit the web");
  const page = await sp.fetch({ url: fileUrl(join(dir, "deploy.md")) });
  assert.match(page.markdown, /rollback job/);
});

test("watch saves a baseline, then reports added and removed text", async () => {
  const sp = make();
  const url = "https://news.test/release";
  const base = await sp.watch({ url });
  assert.equal(base.data.changes[0].status, "baseline");
  const same = await sp.watch({ url });
  assert.equal(same.data.changes[0].status, "unchanged");
  site[url] = html("Release notes", "<p>Version 2.0 adds a streaming API and drops Node 18.</p>" + filler("Release", 5));
  const changed = await sp.watch({});
  assert.equal(changed.data.changes[0].status, "changed");
  assert.ok(changed.data.changes[0].added.some((a) => /streaming API/.test(a.text)));
  assert.ok(changed.data.changes[0].removed.some((t) => /Version 1\.0/.test(t)));
  assert.equal((await sp.watch({ action: "list" })).data.watches.length, 1);
  assert.equal((await sp.watch({ url, action: "remove" })).data.removed, true);
  assert.equal((await sp.watch({ action: "list" })).data.watches.length, 0);
});

test("research runs follow up rounds and reports gaps and differing figures", async () => {
  assert.notEqual(rephrase("how many retries by default", 1), rephrase("how many retries by default", 2));
  const conflicts = findConflicts([
    { sourceId: "1", text: "The default timeout is 30 seconds." },
    { sourceId: "2", text: "The default timeout is 60 seconds." },
    { sourceId: "3", text: "Nothing about time here." },
  ]);
  assert.ok(conflicts.some((c) => /second/.test(c.unit) && c.values.length === 2), JSON.stringify(conflicts));
  const sp = make();
  const r = await sp.research({ question: "what port does postgres use", sub_questions: ["postgres default port", "zzqx quarble flonk"], max_rounds: 2 });
  assert.ok(r.data.follow_ups.length >= 1, JSON.stringify(r.data.follow_ups));
  assert.ok(Array.isArray(r.data.gaps));
  assert.ok(Array.isArray(r.data.conflicts));
});

test("OpenAPI spec covers the JSON API and is served", async () => {
  const spec = openApiSpec("http://127.0.0.1:1");
  for (const p of ["/api/search", "/api/fetch", "/api/expand", "/api/research", "/api/verify", "/api/crawl", "/api/watch", "/api/index", "/api/status"]) assert.ok(spec.paths[p], `missing ${p}`);
  assert.ok(spec.paths["/api/verify"].post.requestBody.content["application/json"].schema.properties.claim);
  const { url, close } = await serve(make(), { port: 0, token: "secret" });
  try {
    const res = await fetch(`${url}/openapi.json`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).openapi, "3.1.0");
    const denied = await fetch(`${url}/api/status`, { method: "POST", body: "{}" });
    assert.equal(denied.status, 401);
  } finally {
    await close();
  }
});

test("MCP server registers eight tools", () => {
  const tools = Object.keys(createMcpServer(make())._registeredTools ?? {});
  for (const t of ["search", "fetch", "expand", "research", "crawl", "verify", "watch", "status"]) assert.ok(tools.includes(t), `missing ${t}`);
  assert.equal(tools.length, 8);
});

test("Python client has verify, watch and index", async (t) => {
  const { spawnSync, execFile } = await import("node:child_process");
  if (spawnSync("python3", ["--version"]).status !== 0) return t.skip("python3 not installed");
  const { dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const { url, close } = await serve(make(), { port: 0 });
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const code = `import sys; sys.path.insert(0, ${JSON.stringify(join(here, "..", "python"))})
from seekpack import Seekpack, SeekpackError
c = Seekpack(${JSON.stringify(url)})
v = c.verify("PostgreSQL listens on port 5432 by default")
w = c.watch("https://pg.test/docs/ports")
try:
    c.index()
    idx = "no error"
except SeekpackError:
    idx = "error"
print(v["verdict"], w["changes"][0]["status"], idx)`;
    const out = await new Promise((resolve) => execFile("python3", ["-I", "-c", code], { timeout: 30000 }, (err, stdout, stderr) => resolve(err ? `ERR ${stderr}` : stdout.trim())));
    assert.equal(out, "supported baseline error");
  } finally {
    await close();
  }
});
