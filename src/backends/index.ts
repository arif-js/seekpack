import type { Config } from "../config.js";
import type { Http } from "../net/http.js";
import type { Backend, BackendReport, Hit, SearchQuery, SourceKind } from "../types.js";
import { canonicalUrl } from "../util/url.js";
import { crates, npm, pypi } from "./packages.js";
import { arxiv, github, hackernews, stackexchange, wikipedia } from "./sources.js";
import { brave, duckduckgo, exa, jina, searxng, serper, tavily } from "./web.js";

export function createBackends(http: Http, cfg: Config): Backend[] {
  return [
    searxng(http, cfg), brave(http, cfg), serper(http, cfg), tavily(http, cfg), exa(http, cfg), jina(http, cfg), duckduckgo(http),
    wikipedia(http), github(http, cfg), stackexchange(http), arxiv(http), hackernews(http),
    npm(http), pypi(http), crates(http),
  ];
}

const WEB_ENGINES = ["searxng", "brave", "serper", "tavily", "exa", "jina"];

export interface FusedHit {
  url: string;
  title: string;
  snippet?: string;
  published?: string;
  content?: string;
  engines: string[];
  score: number;
}

interface Task {
  backend: Backend;
  q: SearchQuery;
}

export class BackendRunner {
  private failures = new Map<string, { count: number; openUntil: number }>();

  constructor(private backends: Backend[], private cfg: Config) {}

  list(): Array<{ name: string; kinds: SourceKind[]; available: boolean; reason?: string }> {
    return this.backends.map((b) => {
      const reason = this.skipReason(b);
      return { name: b.name, kinds: b.kinds, available: !reason, reason };
    });
  }

  private skipReason(b: Backend): string | undefined {
    if (this.cfg.disable.includes(b.name)) return "disabled in config";
    const un = b.unavailable();
    if (un) return un;
    const f = this.failures.get(b.name);
    if (f && f.openUntil > Date.now()) return `paused after ${f.count} failures in a row, retrying in ${Math.ceil((f.openUntil - Date.now()) / 1000)}s`;
    return undefined;
  }

  private get(name: string): Backend | undefined {
    return this.backends.find((b) => b.name === name);
  }

  private plan(kinds: SourceKind[], queries: string[], base: Omit<SearchQuery, "query" | "kind">): Task[] {
    const tasks: Task[] = [];
    const seen = new Set<string>();
    const add = (name: string, kind: SourceKind, query: string) => {
      const b = this.get(name);
      if (!b || this.skipReason(b)) return;
      const key = `${name}|${kind === "docs" ? "web" : kind}|${query}`;
      if (seen.has(key)) return;
      seen.add(key);
      tasks.push({ backend: b, q: { ...base, query, kind } });
    };
    const webNames = () => {
      const names = WEB_ENGINES.filter((n) => {
        const b = this.get(n);
        return b && !this.skipReason(b);
      });
      if (!names.includes("searxng")) names.push("duckduckgo");
      return names;
    };
    for (const query of queries) {
      for (const kind of kinds) {
        if (kind === "web" || kind === "docs") webNames().forEach((n) => add(n, kind, query));
        if (kind === "news") {
          webNames().forEach((n) => add(n, "news", query));
          add("hackernews", "news", query);
        }
        if (kind === "code") {
          add("github", "code", query);
          add("stackexchange", "code", query);
          if (!kinds.includes("web")) webNames().forEach((n) => add(n, "code", query));
        }
        if (kind === "qa") add("stackexchange", "qa", query);
        if (kind === "papers") {
          add("arxiv", "papers", query);
          if (this.get("exa") && !this.skipReason(this.get("exa")!)) add("exa", "papers", query);
        }
        if (kind === "wiki") add("wikipedia", "wiki", query);
        if (kind === "packages") ["npm", "pypi", "crates"].forEach((n) => add(n, "packages", query));
      }
    }
    return tasks;
  }

  async run(kinds: SourceKind[], queries: string[], base: Omit<SearchQuery, "query" | "kind">, signal: AbortSignal): Promise<{ hits: FusedHit[]; reports: BackendReport[] }> {
    const tasks = this.plan(kinds, queries, base);
    const reports = new Map<string, BackendReport>();
    const results: Hit[][] = [];
    const exec = async (t: Task) => {
      const started = Date.now();
      const rep = reports.get(t.backend.name) ?? { name: t.backend.name, ok: true, results: 0, ms: 0 };
      reports.set(t.backend.name, rep);
      try {
        const hits = await t.backend.search(t.q, signal);
        results.push(hits);
        rep.results += hits.length;
        this.failures.delete(t.backend.name);
      } catch (e) {
        rep.ok = rep.results > 0;
        rep.error = (e as Error).message;
        const f = this.failures.get(t.backend.name) ?? { count: 0, openUntil: 0 };
        f.count++;
        if (f.count >= 3) f.openUntil = Date.now() + 60_000;
        this.failures.set(t.backend.name, f);
      } finally {
        rep.ms = Math.max(rep.ms, Date.now() - started);
      }
    };
    await Promise.all(tasks.map(exec));

    const webKinds = kinds.some((k) => k === "web" || k === "docs" || k === "news" || k === "code");
    const webGot = [...reports.values()].filter((r) => WEB_ENGINES.includes(r.name)).reduce((n, r) => n + r.results, 0);
    if (webKinds && webGot === 0 && !reports.has("duckduckgo")) {
      const ddg = this.get("duckduckgo");
      if (ddg && !this.skipReason(ddg)) {
        const kind = kinds.find((k) => k === "web" || k === "docs" || k === "news" || k === "code")!;
        await Promise.all(queries.map((query) => exec({ backend: ddg, q: { ...base, query, kind } })));
      }
    }

    for (const b of this.backends) {
      if (!reports.has(b.name) && tasks.length && this.skipReason(b) && b.kinds.some((k) => kinds.includes(k))) {
        reports.set(b.name, { name: b.name, ok: false, results: 0, ms: 0, skipped: this.skipReason(b) });
      }
    }
    return { hits: fuse(results), reports: [...reports.values()] };
  }
}

/** Reciprocal rank fusion. Pages that several engines agree on rise. */
export function fuse(lists: Hit[][], k = 60): FusedHit[] {
  const byUrl = new Map<string, FusedHit>();
  for (const list of lists) {
    for (const h of list) {
      const url = canonicalUrl(h.url);
      if (!url) continue;
      let f = byUrl.get(url);
      if (!f) {
        f = { url, title: h.title, snippet: h.snippet, published: h.published, content: h.content, engines: [], score: 0 };
        byUrl.set(url, f);
      }
      f.score += 1 / (k + h.rank + 1);
      const base = h.engine.split(":")[0]!;
      if (!f.engines.includes(h.engine)) f.engines.push(h.engine);
      if ((h.title?.length ?? 0) > (f.title?.length ?? 0) && base !== "github") f.title = h.title;
      if ((h.snippet?.length ?? 0) > (f.snippet?.length ?? 0)) f.snippet = h.snippet;
      f.published ??= h.published;
      if (h.content && (h.content.length > (f.content?.length ?? 0))) f.content = h.content;
    }
  }
  return [...byUrl.values()].sort((a, b) => b.score - a.score);
}
