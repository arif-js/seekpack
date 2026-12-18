import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Seekpack, type SearchParams } from "./engine.js";
import { bench, type BenchCase } from "./bench.js";
import { serve } from "./http-server.js";
import { createMcpServer, VERSION } from "./mcp.js";
import type { Mode, SourceKind, TimeRange } from "./types.js";

const HELP = `seekpack ${VERSION}: a local search engine for AI agents

Usage
  seekpack                      start the MCP server on stdio (what agent clients run)
  seekpack serve [--port 8790]  MCP over HTTP at /mcp plus a JSON API at /api/*
  seekpack search <query>       print an evidence pack
  seekpack fetch <url>          read one page as passages
  seekpack expand <id>          more text around a passage id
  seekpack research <question>  split into sub-questions, search each, one cited report
  seekpack crawl <url>          read a docs site (add --query to search across it)
  seekpack bench [cases.json]   measure answer recall, tokens and speed
  seekpack status               backends, ranking and cache
  seekpack doctor               check that search and fetch work from this machine
  seekpack init <client>        print setup for claude-code, claude-desktop, cursor, vscode
                                add --write to update that client's config file

Search options
  -b, --budget <tokens>   token budget (default 2000)
  -m, --mode <mode>       quick | balanced | deep
  -s, --sources <list>    web,news,code,docs,papers,qa,wiki
  --include <domains>     comma separated
  --exclude <domains>     comma separated
  --time <range>          day | week | month | year
  --after <date>          YYYY-MM-DD
  --before <date>         YYYY-MM-DD
  --lang <code>  --region <code>  --profile <name>  --session <id>
  --snippets              do not read pages, use search snippets only
  --offline               search only the local cache
  --json                  print JSON instead of markdown

Fetch options
  --focus <text>  --section <heading>  --offset <n>  -b, --budget <tokens>

Research and crawl options
  --sub "<q1>;<q2>"       your own sub-questions for research
  --deep                  deeper research
  --query <text>          what to look for while crawling
  --pages <n>             most pages to crawl (default 20)
  --whole-site            crawl beyond the start folder

Environment
  SEEKPACK_SEARXNG_URL, BRAVE_API_KEY, TAVILY_API_KEY, EXA_API_KEY, GITHUB_TOKEN,
  SEEKPACK_HOME, SEEKPACK_BUDGET, SEEKPACK_MODE, SEEKPACK_RERANK, SEEKPACK_PROFILE, SEEKPACK_TOKEN
`;

const list = (s?: string) => (s ? s.split(",").map((x) => x.trim()).filter(Boolean) : undefined);

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      budget: { type: "string", short: "b" },
      mode: { type: "string", short: "m" },
      sources: { type: "string", short: "s" },
      include: { type: "string" },
      exclude: { type: "string" },
      time: { type: "string" },
      after: { type: "string" },
      before: { type: "string" },
      lang: { type: "string" },
      region: { type: "string" },
      profile: { type: "string" },
      session: { type: "string" },
      snippets: { type: "boolean" },
      offline: { type: "boolean" },
      json: { type: "boolean" },
      focus: { type: "string" },
      section: { type: "string" },
      offset: { type: "string" },
      port: { type: "string", short: "p" },
      host: { type: "string" },
      write: { type: "boolean" },
      sub: { type: "string" },
      deep: { type: "boolean" },
      query: { type: "string" },
      pages: { type: "string" },
      "whole-site": { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help) return void process.stdout.write(HELP);
  if (values.version) return void process.stdout.write(`${VERSION}\n`);

  const [cmd = "mcp", ...rest] = positionals;
  const out = (r: { markdown: string; data: unknown }): void => void
    process.stdout.write((values.json ? JSON.stringify(r.data, null, 2) : r.markdown) + "\n");
  const budget = values.budget ? Number(values.budget) : undefined;

  switch (cmd) {
    case "mcp": {
      const sp = new Seekpack();
      const server = createMcpServer(sp);
      await server.connect(new StdioServerTransport());
      return;
    }
    case "serve": {
      const sp = new Seekpack();
      const { url } = await serve(sp, { port: values.port ? Number(values.port) : undefined, host: values.host });
      process.stderr.write(`seekpack listening on ${url} (MCP at ${url}/mcp, API at ${url}/api/search)\n`);
      return;
    }
    case "search": {
      const query = rest.join(" ").trim();
      if (!query) throw new Error("give a query, for example: seekpack search \"how does HTTP/3 work\"");
      const params: SearchParams = {
        query,
        budget_tokens: budget,
        mode: values.mode as Mode | undefined,
        sources: list(values.sources) as SourceKind[] | undefined,
        include_domains: list(values.include),
        exclude_domains: list(values.exclude),
        time_range: values.time as TimeRange | undefined,
        after: values.after,
        before: values.before,
        lang: values.lang,
        region: values.region,
        profile: values.profile,
        session_id: values.session,
        fetch: values.snippets ? false : undefined,
        offline: values.offline,
      };
      return out(await new Seekpack().search(params));
    }
    case "fetch": {
      if (!rest[0]) throw new Error("give a URL");
      return out(await new Seekpack().fetch({ url: rest[0], focus: values.focus, section: values.section, offset: values.offset ? Number(values.offset) : undefined, budget_tokens: budget }));
    }
    case "expand": {
      if (!rest[0]) throw new Error("give a passage or source id");
      return out(await new Seekpack().expand({ id: rest[0], budget_tokens: budget }));
    }
    case "research": {
      const question = rest.join(" ").trim();
      if (!question) throw new Error("give a question");
      return out(await new Seekpack().research({
        question,
        sub_questions: values.sub?.split(";").map((x) => x.trim()).filter(Boolean),
        depth: values.deep ? "deep" : "standard",
        budget_tokens: budget,
        sources: list(values.sources) as SourceKind[] | undefined,
      }));
    }
    case "crawl": {
      if (!rest[0]) throw new Error("give a start URL");
      return out(await new Seekpack().crawl({ url: rest[0], query: values.query, max_pages: values.pages ? Number(values.pages) : undefined, same_path: values["whole-site"] ? false : undefined, budget_tokens: budget }));
    }
    case "bench": {
      const cases = rest[0] ? (JSON.parse(readFileSync(rest[0], "utf8")) as BenchCase[]) : undefined;
      const r = await bench(new Seekpack(), {
        cases,
        budget,
        mode: values.mode as Mode | undefined,
        onRow: (row) => process.stderr.write(`${row.error ? "✗" : row.recall === 1 ? "✓" : "~"} ${(row.recall * 100).toFixed(0).padStart(3)}%  ${String(row.ms).padStart(6)} ms  ${String(row.tokens).padStart(5)} tok  ${row.query}${row.error ? `  (${row.error})` : row.missing.length ? `  missing: ${row.missing.join(", ")}` : ""}\n`),
      });
      if (values.json) return out({ markdown: "", data: r });
      const s = r.summary;
      process.stdout.write(`\nrecall ${(s.recall * 100).toFixed(1)}%  ·  avg ${s.avg_tokens} tokens  ·  p50 ${s.p50_ms} ms  ·  p90 ${s.p90_ms} ms  ·  ${s.errors} errors over ${s.cases} cases\n`);
      return;
    }
    case "status":
      return out(await new Seekpack().status());
    case "doctor":
      return doctor();
    case "init":
      return init(rest[0], Boolean(values.write));
    default:
      throw new Error(`unknown command "${cmd}". Run seekpack --help`);
  }
}

async function doctor(): Promise<void> {
  const say = (ok: boolean, msg: string) => process.stdout.write(`${ok ? "✓" : "✗"} ${msg}\n`);
  const major = Number(process.versions.node.split(".")[0]);
  say(major >= 22, `Node ${process.versions.node}${major >= 22 ? "" : " (need 22.19 or newer)"}`);
  const sp = new Seekpack();
  const st = await sp.status();
  const onDisk = (st.data.cache as { path: string }).path.endsWith(".db");
  say(onDisk, onDisk ? "node:sqlite available, cache is on disk" : "node:sqlite missing, cache stays in memory");
  process.stdout.write(st.markdown + "\n\n");
  try {
    const r = await sp.fetch({ url: "https://example.com/", budget_tokens: 300 });
    say(true, `fetch works (${(r.data as { title: string }).title})`);
  } catch (e) {
    say(false, `fetch failed: ${(e as Error).message}`);
  }
  try {
    const r = await sp.search({ query: "model context protocol", mode: "quick", fetch: false, budget_tokens: 400 });
    const n = r.data.sources.length;
    say(n > 0, n > 0 ? `search works (${n} results via ${r.data.backends.filter((b) => b.ok).map((b) => b.name).join(", ")})` : `search returned nothing. ${r.data.notes.join(" ")}`);
  } catch (e) {
    say(false, `search failed: ${(e as Error).message}`);
  }
}

function claudeDesktopPath(): string {
  if (platform() === "darwin") return join(homedir(), "Library/Application Support/Claude/claude_desktop_config.json");
  if (platform() === "win32") return join(process.env.APPDATA ?? join(homedir(), "AppData/Roaming"), "Claude/claude_desktop_config.json");
  return join(homedir(), ".config/Claude/claude_desktop_config.json");
}

function init(client: string | undefined, write: boolean): void {
  const entry = { command: "npx", args: ["-y", "seekpack"] };
  const targets: Record<string, { path: string; key: string; extra?: Record<string, unknown> }> = {
    "claude-desktop": { path: claudeDesktopPath(), key: "mcpServers" },
    cursor: { path: join(homedir(), ".cursor/mcp.json"), key: "mcpServers" },
    vscode: { path: join(process.cwd(), ".vscode/mcp.json"), key: "servers", extra: { type: "stdio" } },
  };
  if (client === "claude-code" || !client) {
    process.stdout.write("Claude Code:\n  claude mcp add seekpack -- npx -y seekpack\n\n");
    if (!client) {
      for (const [name, t] of Object.entries(targets)) {
        process.stdout.write(`${name} (${t.path}):\n${JSON.stringify({ [t.key]: { seekpack: { ...t.extra, ...entry } } }, null, 2)}\n\n`);
      }
      process.stdout.write("Run seekpack init <client> --write to add it to that file.\n");
    }
    return;
  }
  const t = targets[client];
  if (!t) throw new Error(`unknown client "${client}". Choose claude-code, claude-desktop, cursor or vscode`);
  const snippet = { [t.key]: { seekpack: { ...t.extra, ...entry } } };
  if (!write) {
    process.stdout.write(`Add this to ${t.path}:\n${JSON.stringify(snippet, null, 2)}\n`);
    return;
  }
  let current: Record<string, Record<string, unknown>> = {};
  if (existsSync(t.path)) {
    try {
      current = JSON.parse(readFileSync(t.path, "utf8"));
    } catch {
      throw new Error(`${t.path} is not valid JSON, so seekpack left it alone`);
    }
  }
  current[t.key] = { ...(current[t.key] ?? {}), seekpack: { ...t.extra, ...entry } };
  mkdirSync(dirname(t.path), { recursive: true });
  writeFileSync(t.path, JSON.stringify(current, null, 2) + "\n");
  process.stdout.write(`Added seekpack to ${t.path}. Restart ${client} to load it.\n`);
}

main().catch((e: Error) => {
  process.stderr.write(`seekpack: ${e.message}\n`);
  process.exit(1);
});
