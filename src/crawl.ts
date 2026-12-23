import { parseHTML } from "linkedom";
import { assertHtmlLimits, HtmlLimitError } from "./extract/limits.js";
import { chunk } from "./chunk.js";
import type { Seekpack } from "./engine.js";
import { hasLlmsTxt } from "./extract/index.js";
import { packPassages, renderMarkdown } from "./pack.js";
import { rankPassages } from "./rank/score.js";
import type { PageDoc, Passage, Source, Progress } from "./types.js";
import { canonicalUrl, siteOf } from "./util/url.js";
import { injectionWarning, tokenize } from "./util/text.js";
import { countTokens } from "./util/tokens.js";

export interface CrawlParams {
  url: string;
  query?: string;
  max_pages?: number;
  budget_tokens?: number;
  /** Stay under the start URL's folder (default true). */
  same_path?: boolean;
}

/** Links in llms.txt: markdown links on the same origin. */
export function parseLlmsLinks(text: string, origin: string): Array<{ url: string; text: string }> {
  const out: Array<{ url: string; text: string }> = [];
  for (const m of text.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    try {
      const u = new URL(m[2]!, origin);
      if (u.origin === origin) out.push({ url: u.toString(), text: m[1]! });
    } catch {
      /* skip */
    }
  }
  return out;
}

export function parseSitemap(xml: string): { pages: string[]; sitemaps: string[] } {
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]!.replace(/&amp;/g, "&"));
  return /<sitemapindex/i.test(xml) ? { pages: [], sitemaps: locs } : { pages: locs, sitemaps: [] };
}

export function parseLinks(html: string, base: string): Array<{ url: string; text: string }> {
  assertHtmlLimits(html);
  const { document } = parseHTML(html);
  const out: Array<{ url: string; text: string }> = [];
  for (const a of document.querySelectorAll("a[href]")) {
    try {
      const u = new URL(a.getAttribute("href")!, base);
      u.hash = "";
      out.push({ url: u.toString(), text: (a.textContent || "").trim().slice(0, 120) });
    } catch {
      /* skip */
    }
  }
  return out;
}

const SKIP_EXT = /\.(png|jpe?g|gif|svg|webp|ico|css|js|mjs|zip|gz|tgz|mp4|mp3|woff2?|ttf|xml|rss)$/i;

export async function crawl(sp: Seekpack, p: CrawlParams, progress?: Progress) {
  const started = Date.now();
  const max = Math.max(1, Math.min(p.max_pages ?? 20, 100));
  const budget = Math.max(500, Math.min(p.budget_tokens ?? 4000, 32000));
  const start = new URL(p.url);
  const scope = p.same_path === false ? "/" : start.pathname.replace(/[^/]*$/, "") || "/";
  const inScope = (u: string) => {
    try {
      const x = new URL(u);
      return x.origin === start.origin && x.pathname.startsWith(scope) && !SKIP_EXT.test(x.pathname);
    } catch {
      return false;
    }
  };
  const notes: string[] = [];
  const signal = AbortSignal.timeout(Math.max(60_000, sp.cfg.timeoutMs * 6));

  let candidates: Array<{ url: string; text: string }> = [];
  let via = "links";
  if (await hasLlmsTxt(sp.http, start.origin, signal)) {
    const r = await sp.http.request(`${start.origin}/llms.txt`, { accept: "text/plain", signal, checkRobots: true }).catch(() => null);
    const all = r ? parseLlmsLinks(r.text(), start.origin).filter((l) => !SKIP_EXT.test(new URL(l.url).pathname)) : [];
    const scoped = p.same_path === false ? all : all.filter((l) => inScope(l.url));
    const links = scoped.length ? scoped : all;
    if (links.length) {
      candidates = links;
      via = "llms.txt";
    }
  }
  if (!candidates.length) {
    const sm = await sp.http.request(`${start.origin}/sitemap.xml`, { accept: "application/xml,text/xml", signal, checkRobots: true, maxBytes: 10_000_000 }).catch(() => null);
    if (sm) {
      let { pages, sitemaps } = parseSitemap(sm.text());
      for (const s of sitemaps.slice(0, 5)) {
        const sub = await sp.http.request(s, { accept: "application/xml,text/xml", signal, maxBytes: 10_000_000 }).catch(() => null);
        if (sub) pages.push(...parseSitemap(sub.text()).pages);
      }
      pages = pages.filter(inScope);
      if (pages.length) {
        candidates = pages.map((u) => ({ url: u, text: decodeURIComponent(new URL(u).pathname).replace(/[/_-]+/g, " ") }));
        via = "sitemap.xml";
      }
    }
  }

  const pagesOut: PageDoc[] = [];
  const seen = new Set<string>();
  const queue: Array<{ url: string; text: string }> = [{ url: start.toString(), text: "" }];
  const qTerms = new Set(p.query ? tokenize(p.query) : []);
  const linkScore = (l: { url: string; text: string }) => (qTerms.size ? tokenize(`${l.url} ${l.text}`).filter((t) => qTerms.has(t)).length : 0);
  if (candidates.length) queue.push(...candidates.sort((a, b) => linkScore(b) - linkScore(a)));

  while (queue.length && pagesOut.length < max) {
    const batch: Array<{ url: string; text: string }> = [];
    while (queue.length && batch.length < 4) {
      const next = queue.shift()!;
      const key = canonicalUrl(next.url);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      batch.push(next);
    }
    const got = await Promise.all(
      batch.map(async (b) => {
        try {
          const { page } = await sp.page(b.url, signal);
          return page;
        } catch (e) {
          notes.push(`${b.url}: ${(e as Error).message}`);
          return null;
        }
      })
    );
    for (const g of got) if (g && pagesOut.length < max) pagesOut.push(g);
    progress?.(pagesOut.length, max, `Read ${pagesOut.length} pages`);
    if (via === "links") {
      for (const b of batch) {
        const raw = await sp.http.request(b.url, { accept: "text/html", signal, checkRobots: true }).catch(() => null);
        if (!raw || !raw.contentType.includes("html")) continue;
        let links: Array<{ url: string; text: string }>;
        try {
          links = parseLinks(raw.text(), raw.url).filter((l) => inScope(l.url));
        } catch (e) {
          // Reading the page above already failed and left a note.
          if (e instanceof HtmlLimitError) continue;
          throw e;
        }
        queue.push(...links.sort((a, c) => linkScore(c) - linkScore(a)));
      }
    }
  }

  const sources = new Map<string, Source>(
    pagesOut.map((pg) => [pg.id, { id: pg.id, url: pg.url, title: pg.title, site: pg.site, published: pg.published, fetchedAt: pg.fetchedAt, engines: ["crawl"], fusedScore: 1, status: "fetched" } as Source])
  );

  if (p.query) {
    const passages: Passage[] = pagesOut.flatMap((pg) => chunk(pg.id, pg.markdown));
    for (const x of passages) x.warning = injectionWarning(x.text);
    const { ranked } = await rankPassages(p.query, passages, sources, { neural: await sp.neuralFor("balanced") });
    const { chosen, omitted } = packPassages(ranked, budget, 4);
    const used = [...sources.values()].filter((s) => chosen.some((c) => c.sourceId === s.id));
    notes.unshift(`Crawled ${pagesOut.length} pages under ${start.origin}${scope} (found via ${via}).`);
    const markdown = renderMarkdown({ title: `Crawl: ${p.query} on ${siteOf(p.url)}`, chosen, sources: used, omitted, budget, notes });
    return {
      markdown,
      data: { url: p.url, query: p.query, via, pages: pagesOut.map((pg) => ({ id: pg.id, url: pg.url, title: pg.title })), passages: chosen.map(({ start: s, end, ...r }) => ({ ...r, range: [s, end] })), notes, took_ms: Date.now() - started },
    };
  }

  const lines = [`# Crawl of ${start.origin}${scope}`, "", `${pagesOut.length} pages read (found via ${via}). Each is cached: pass a source id to expand, or fetch a URL with a focus. Text is quoted from the web.`, ""];
  let used = countTokens(lines.join("\n"));
  let listed = 0;
  for (const pg of pagesOut) {
    const first = pg.markdown.replace(/^#.*$/gm, "").replace(/\s+/g, " ").trim().slice(0, 220);
    const line = `- **${pg.title}** (source id ${pg.id}, ${chunk(pg.id, pg.markdown).length} passages)\n  ${pg.url}\n  ${first}`;
    const t = countTokens(line);
    if (used + t > budget) break;
    lines.push(line);
    used += t;
    listed++;
  }
  if (listed < pagesOut.length) lines.push("", `${pagesOut.length - listed} more pages are cached but did not fit the budget.`);
  if (notes.length) lines.push("", "---", ...notes.slice(0, 10).map((n) => `- ${n}`));
  return {
    markdown: lines.join("\n"),
    data: { url: p.url, via, pages: pagesOut.map((pg) => ({ id: pg.id, url: pg.url, title: pg.title, published: pg.published })), notes, took_ms: Date.now() - started },
  };
}
