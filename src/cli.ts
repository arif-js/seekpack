import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Seekpack, type SearchParams } from "./engine.js";
import { bench, type BenchCase } from "./bench.js";
import { indexSummary, serve } from "./http-server.js";
import { parseEvery, startWatchLoop } from "./schedule.js";
import { openApiSpec } from "./openapi.js";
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
  seekpack verify <claim>       check a claim: supports, contradicts, verdict
  seekpack extract <urls...> -f price,license
                                pull named fields from pages (or --query to search first)
  seekpack crawl <url>          read a docs site (add --query to search across it)
  seekpack watch [url]          snapshot a page, later show what changed (no url: recheck all)
  seekpack index [folders...]   index your own files for the "local" source
  seekpack openapi              print the OpenAPI spec of the serve JSON API
  seekpack bench [cases.json]   measure answer recall, tokens and speed
  seekpack status               backends, ranking and cache
  seekpack doctor               check that search and fetch work from this machine
  seekpack init <client>        print setup for claude-code, claude-desktop, cursor, vscode, codex
                                add --write to update that client's config file

Search options
  -b, --budget <tokens>   token budget (default 2000)
  -m, --mode <mode>       quick | balanced | deep
  -s, --sources <list>    web,news,code,docs,papers,qa,wiki,packages,local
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
  --rounds <n>            follow up research rounds for thin sub-questions (1 to 3)

Extract options
  -f, --fields <list>     fields to pull, comma separated
  --query <text>          search first and extract from the top pages
  --no-answer             leave the short answer off a search

Watch and index options
  --focus <text>          only watch passages about this topic
  --list                  list watched pages
  --remove                stop watching the url
  --every <interval>      keep running and recheck all watched pages, like 30m or 6h
  --webhook <url>         POST changes found by --every to this url
  --code                  also index source code files

Serve options
  -p, --port <n>  --host <address>   (set SEEKPACK_TOKEN before binding beyond localhost)

Environment
  SEEKPACK_SEARXNG_URL, BRAVE_API_KEY, TAVILY_API_KEY, EXA_API_KEY, GITHUB_TOKEN,
  SEEKPACK_HOME, SEEKPACK_BUDGET, SEEKPACK_MODE, SEEKPACK_RERANK, SEEKPACK_PROFILE, SEEKPACK_TOKEN,
  SEEKPACK_BROWSER, SEEKPACK_LOCAL_PATHS, SEEKPACK_LOCAL_CODE, SERPER_API_KEY, JINA_API_KEY,
  SEEKPACK_WATCH_EVERY, SEEKPACK_WATCH_WEBHOOK (serve rechecks watched pages on that schedule)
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
      rounds: { type: "string" },
      fields: { type: "string", short: "f" },
      "no-answer": { type: "boolean" },
      list: { type: "boolean" },
      remove: { type: "boolean" },
      code: { type: "boolean" },
      every: { type: "string" },
      webhook: { type: "string" },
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
      const host = values.host;
      if (host && !/^(127\.0\.0\.1|localhost|::1)$/.test(host) && !process.env.SEEKPACK_TOKEN) {
        process.stderr.write(`Warning: listening on ${host} without SEEKPACK_TOKEN lets anyone who can reach this port use the server.\n`);
      }
      const { url } = await serve(sp, { port: values.port ? Number(values.port) : undefined, host });
      process.stderr.write(`seekpack listening on ${url} (MCP at ${url}/mcp, API at ${url}/api/*, spec at ${url}/openapi.json)\n`);
      if (sp.cfg.watchEvery) {
        startWatchLoop(sp, parseEvery(sp.cfg.watchEvery), {
          webhook: sp.cfg.watchWebhook,
          onRun: (r) => r.changed.length && process.stderr.write(`watch: ${r.changed.length} of ${r.checked} pages changed\n`),
          onError: (e) => process.stderr.write(`watch check failed: ${e.message}\n`),
        });
        process.stderr.write(`Rechecking watched pages every ${sp.cfg.watchEvery}.\n`);
      }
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
        answer: values["no-answer"] ? false : undefined,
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
        max_rounds: values.rounds ? Number(values.rounds) : undefined,
        session_id: values.session,
      }));
    }
    case "verify": {
      const claim = rest.join(" ").trim();
      if (!claim) throw new Error("give a claim, for example: seekpack verify \"PostgreSQL listens on port 5432 by default\"");
      return out(await new Seekpack().verify({
        claim,
        budget_tokens: budget,
        mode: values.mode as Mode | undefined,
        sources: list(values.sources) as SourceKind[] | undefined,
        include_domains: list(values.include),
        exclude_domains: list(values.exclude),
      }));
    }
    case "extract": {
      const fields = list(values.fields);
      if (!fields?.length) throw new Error("give fields with -f, for example: seekpack extract https://example.com/pricing -f \"price,free tier\"");
      return out(await new Seekpack().extract({
        fields,
        url: rest.length ? rest : undefined,
        query: values.query,
        sources: list(values.sources) as SourceKind[] | undefined,
        max_pages: values.pages ? Number(values.pages) : undefined,
        budget_tokens: budget,
      }));
    }
    case "watch": {
      if (values.every) {
        const sp = new Seekpack();
        const ms = parseEvery(values.every);
        const webhook = values.webhook ?? sp.cfg.watchWebhook;
        process.stderr.write(`Rechecking watched pages every ${values.every}${webhook ? `, posting changes to the webhook` : ""}. Press Ctrl+C to stop.\n`);
        startWatchLoop(sp, ms, {
          webhook,
          onRun: (r) => {
            process.stderr.write(`${r.at.slice(0, 16).replace("T", " ")} UTC: checked ${r.checked}, ${r.changed.length} changed${r.webhook ? `, webhook ${r.webhook.ok ? "ok" : `failed (${r.webhook.error ?? r.webhook.status})`}` : ""}\n`);
            if (r.changed.length) process.stdout.write(r.markdown + "\n\n");
          },
          onError: (e) => process.stderr.write(`watch check failed: ${e.message}\n`),
        });
        await new Promise(() => {});
      }
      const action = values.list ? "list" : values.remove ? "remove" : "check";
      return out(await new Seekpack().watch({ url: rest[0], action, focus: values.focus, budget_tokens: budget }));
    }
    case "index": {
      const sp = new Seekpack(values.code ? { localCode: true } : {});
      const r = await sp.indexLocal(rest.length ? { paths: rest } : { force: true });
      if (!r) throw new Error("give one or more folders, or set localPaths in config (or SEEKPACK_LOCAL_PATHS)");
      if (values.json) return out({ markdown: "", data: r });
      process.stdout.write(indexSummary(r) + "\n");
      if (rest.length && !sp.cfg.localPaths.length) process.stdout.write("Search them with -s local. To refresh them on every search, add the folders to localPaths in config or SEEKPACK_LOCAL_PATHS.\n");
      return;
    }
    case "openapi":
      return void process.stdout.write(JSON.stringify(openApiSpec(), null, 2) + "\n");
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
        onRow: (row) => process.stderr.write(`${row.error ? "✗" : row.recall === 1 ? "✓" : "~"} ${(row.recall * 100).toFixed(0).padStart(3)}%  ${String(row.ms).padStart(6)} ms  ${String(row.tokens).padStart(5)} tok  ${row.answer_hit === null ? "  " : row.answer_hit ? "A" : "a"}  ${row.query}${row.error ? `  (${row.error})` : row.missing.length ? `  missing: ${row.missing.join(", ")}` : ""}\n`),
      });
      if (values.json) return out({ markdown: "", data: r });
      const s = r.summary;
      process.stdout.write(`\nrecall ${(s.recall * 100).toFixed(1)}%  ·  avg ${s.avg_tokens} tokens  ·  p50 ${s.p50_ms} ms  ·  p90 ${s.p90_ms} ms  ·  ${s.errors} errors over ${s.cases} cases\nshort answer given ${(s.answer_rate * 100).toFixed(0)}% of the time, right ${(s.answer_precision * 100).toFixed(0)}% of those\n`);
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
  if (client === "codex") {
    const path = join(homedir(), ".codex/config.toml");
    const block = `[mcp_servers.seekpack]\ncommand = "npx"\nargs = ["-y", "seekpack"]\n`;
    if (!write) return void process.stdout.write(`Add this to ${path}:\n\n${block}`);
    const current = existsSync(path) ? readFileSync(path, "utf8") : "";
    if (/^\[mcp_servers\.seekpack\]/m.test(current)) return void process.stdout.write(`${path} already has seekpack.\n`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, (current && !current.endsWith("\n") ? current + "\n" : current) + (current ? "\n" : "") + block);
    return void process.stdout.write(`Added seekpack to ${path}. Restart Codex to load it.\n`);
  }
  if (client === "claude-code" || !client) {
    process.stdout.write("Claude Code:\n  claude mcp add seekpack -- npx -y seekpack\n\n");
    if (!client) {
      for (const [name, t] of Object.entries(targets)) {
        process.stdout.write(`${name} (${t.path}):\n${JSON.stringify({ [t.key]: { seekpack: { ...t.extra, ...entry } } }, null, 2)}\n\n`);
      }
      process.stdout.write(`codex (~/.codex/config.toml):\n[mcp_servers.seekpack]\ncommand = "npx"\nargs = ["-y", "seekpack"]\n\n`);
      process.stdout.write("Run seekpack init <client> --write to add it to that file.\n");
    }
    return;
  }
  const t = targets[client];
  if (!t) throw new Error(`unknown client "${client}". Choose claude-code, claude-desktop, cursor, vscode or codex`);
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
