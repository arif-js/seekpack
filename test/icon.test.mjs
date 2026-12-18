import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Seekpack } from "../dist/engine.js";
import { MemoryCache } from "../dist/cache.js";
import { createMcpServer } from "../dist/mcp.js";
import { serve } from "../dist/http-server.js";
import { openApiSpec } from "../dist/openapi.js";
import { ICON_SVG, ICON_DATA_URI } from "../dist/icon.js";

const make = () =>
  new Seekpack(
    { home: mkdtempSync(join(tmpdir(), "seekpack-icon-")), perHostDelayMs: 0, rerank: "lexical", browser: "off", keys: {}, disable: ["duckduckgo", "wikipedia"] },
    { fetch: async () => new Response("", { status: 404 }), cache: new MemoryCache() }
  );

test("the built in icon matches assets/icon.svg", () => {
  const file = readFileSync(new URL("../assets/icon.svg", import.meta.url), "utf8").trim();
  assert.equal(ICON_SVG, file);
  assert.equal(Buffer.from(ICON_DATA_URI.split(",")[1], "base64").toString("utf8"), file);
});

test("HTTP server serves the icon as its favicon without a token", async () => {
  const { url, close } = await serve(make(), { port: 0, token: "secret" });
  try {
    for (const path of ["/favicon.svg", "/favicon.ico"]) {
      const r = await fetch(`${url}${path}`);
      assert.equal(r.status, 200, path);
      assert.equal(r.headers.get("content-type"), "image/svg+xml");
      assert.equal(await r.text(), ICON_SVG);
    }
  } finally {
    await close();
  }
});

test("MCP server info and the OpenAPI spec carry the icon", () => {
  const server = createMcpServer(make());
  const info = server.server._serverInfo;
  assert.equal(info.icons?.[0]?.mimeType, "image/svg+xml");
  assert.equal(info.icons[0].src, ICON_DATA_URI);
  assert.equal(openApiSpec("http://localhost:8790").info["x-logo"].url, "http://localhost:8790/favicon.svg");
});
