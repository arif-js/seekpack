import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Seekpack } from "./engine.js";
import type { IndexReport } from "./local.js";
import { createMcpServer } from "./mcp.js";
import { ICON_SVG } from "./icon.js";
import { openApiSpec } from "./openapi.js";

export interface ServeOptions {
  host?: string;
  port?: number;
  token?: string;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 1_000_000) throw new Error("request body too large");
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export function indexSummary(r: IndexReport): string {
  return [
    `Indexed ${r.roots.join(", ")} in ${(r.ms / 1000).toFixed(1)} s: ${r.scanned} files seen, ${r.added} added, ${r.updated} updated, ${r.removed} removed, ${r.skipped} skipped (too big or empty).`,
    ...r.errors.slice(0, 10).map((e) => `- ${e}`),
  ].join("\n");
}

export function serve(sp: Seekpack, opts: ServeOptions = {}): Promise<{ url: string; close: () => Promise<void> }> {
  const host = opts.host ?? "127.0.0.1";
  const port = opts.port ?? 8790;
  const token = opts.token ?? process.env.SEEKPACK_TOKEN;

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? host}`);
      if (url.pathname === "/health") return send(res, 200, { ok: true });
      if (url.pathname === "/favicon.svg" || url.pathname === "/favicon.ico") {
        res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" });
        return res.end(ICON_SVG);
      }
      if (url.pathname === "/openapi.json") return send(res, 200, openApiSpec(`http://${req.headers.host ?? `${host}:${port}`}`));
      if (token && req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { error: "missing or wrong bearer token" });

      if (url.pathname === "/mcp") {
        if (req.method !== "POST") return send(res, 405, { error: "use POST for stateless MCP" });
        const body = await readBody(req);
        const mcp = createMcpServer(sp);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on("close", () => {
          void transport.close();
          void mcp.close();
        });
        await mcp.connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }

      const api = url.pathname.match(/^\/api\/(search|fetch|expand|status|research|crawl|verify|extract|watch|index)$/);
      if (api) {
        const params = req.method === "POST" ? ((await readBody(req)) as Record<string, unknown>) ?? {} : Object.fromEntries(url.searchParams);
        const op = api[1] as "search" | "fetch" | "expand" | "status" | "research" | "crawl" | "verify" | "extract" | "watch" | "index";
        const fn = {
          search: () => sp.search(params as never),
          fetch: () => sp.fetch(params as never),
          expand: () => sp.expand(params as never),
          status: () => sp.status(),
          research: () => sp.research(params as never),
          crawl: () => sp.crawl(params as never),
          verify: () => sp.verify(params as never),
          extract: () => sp.extract(params as never),
          watch: () => sp.watch(params as never),
          index: async () => {
            const r = await sp.indexLocal({ force: true });
            if (!r) throw new Error("No folders to index. Set localPaths in config or SEEKPACK_LOCAL_PATHS.");
            return { markdown: indexSummary(r), data: r };
          },
        }[op];
        const r = await fn();
        if (url.searchParams.get("format") === "markdown" || params.format === "markdown") {
          res.writeHead(200, { "content-type": "text/markdown; charset=utf-8" });
          res.end(r.markdown);
          return;
        }
        return send(res, 200, r.data);
      }
      send(res, 404, { error: "not found. Endpoints: POST /mcp, /api/search, /api/fetch, /api/expand, /api/research, /api/verify, /api/extract, /api/crawl, /api/watch, /api/index, /api/status, GET /openapi.json, /health" });
    } catch (e) {
      if (!res.headersSent) send(res, 400, { error: (e as Error).message });
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const p = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        url: `http://${host}:${p}`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}
