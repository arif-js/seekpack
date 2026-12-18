import { parseHTML } from "linkedom";
import type { Config } from "../config.js";
import type { Http } from "../net/http.js";
import type { Backend, Hit, SearchQuery } from "../types.js";
import { parseDate } from "../util/text.js";
import { qs, stripHtml, withSiteOperators } from "./common.js";

const SEARX_CATEGORY: Record<string, string> = { web: "general", docs: "general", news: "news", code: "it", papers: "science", qa: "it", wiki: "general" };

export function searxng(http: Http, cfg: Config): Backend {
  return {
    name: "searxng",
    kinds: ["web", "news", "docs", "code"],
    unavailable: () => (cfg.searxngUrl ? undefined : "no SearXNG URL set (SEEKPACK_SEARXNG_URL)"),
    async search(q, signal) {
      const url = `${cfg.searxngUrl}/search?` + qs({
        q: withSiteOperators(q),
        format: "json",
        pageno: 1,
        language: q.lang,
        time_range: q.timeRange,
        categories: SEARX_CATEGORY[q.kind] ?? "general",
      });
      const res = await http.request(url, { accept: "application/json", signal, maxBytes: 3_000_000, allowPrivate: true });
      if (!res.contentType.includes("json")) throw new Error("SearXNG did not return JSON. Turn on the json format under search.formats in settings.yml");
      const data = res.json<{ results?: Array<{ url: string; title: string; content?: string; publishedDate?: string; engines?: string[] }> }>();
      return (data.results ?? []).slice(0, q.limit).map((r, i) => ({
        url: r.url,
        title: r.title,
        snippet: stripHtml(r.content),
        published: parseDate(r.publishedDate),
        engine: "searxng" + (r.engines?.length ? `:${r.engines.join("+")}` : ""),
        rank: i,
      }));
    },
  };
}

const DDG_DF: Record<string, string> = { day: "d", week: "w", month: "m", year: "y" };

export function parseDuckDuckGo(html: string, limit: number): Hit[] {
  const { document } = parseHTML(html);
  if (document.querySelector(".anomaly-modal__modal, #challenge-form") || /anomaly-modal|Unfortunately, bots use DuckDuckGo/i.test(html)) {
    throw new Error("DuckDuckGo showed a bot check and returned no results");
  }
  const out: Hit[] = [];
  for (const el of document.querySelectorAll(".result")) {
    if (el.classList.contains("result--ad")) continue;
    const a = el.querySelector("a.result__a");
    if (!a) continue;
    let href = a.getAttribute("href") || "";
    if (href.startsWith("//")) href = "https:" + href;
    try {
      const u = new URL(href, "https://duckduckgo.com");
      const real = u.searchParams.get("uddg");
      if (real) href = real;
    } catch {
      continue;
    }
    if (!/^https?:/.test(href) || /duckduckgo\.com\/y\.js/.test(href)) continue;
    out.push({
      url: href,
      title: (a.textContent || "").trim(),
      snippet: (el.querySelector(".result__snippet")?.textContent || "").replace(/\s+/g, " ").trim(),
      engine: "duckduckgo",
      rank: out.length,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function duckduckgo(http: Http): Backend {
  return {
    name: "duckduckgo",
    kinds: ["web", "news", "docs", "code"],
    unavailable: () => undefined,
    async search(q, signal) {
      const res = await http.request("https://html.duckduckgo.com/html/", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: qs({ q: withSiteOperators(q), kl: q.region ?? "", df: q.timeRange ? DDG_DF[q.timeRange] : "" }),
        signal,
        maxBytes: 2_000_000,
      });
      return parseDuckDuckGo(res.text(), q.limit);
    },
  };
}

const BRAVE_FRESH: Record<string, string> = { day: "pd", week: "pw", month: "pm", year: "py" };

export function brave(http: Http, cfg: Config): Backend {
  return {
    name: "brave",
    kinds: ["web", "news", "docs", "code"],
    unavailable: () => (cfg.keys.brave ? undefined : "no BRAVE_API_KEY"),
    async search(q, signal) {
      const news = q.kind === "news";
      const url = `https://api.search.brave.com/res/v1/${news ? "news" : "web"}/search?` + qs({
        q: withSiteOperators(q),
        count: Math.min(q.limit, 20),
        freshness: q.timeRange ? BRAVE_FRESH[q.timeRange] : undefined,
        search_lang: q.lang,
        country: q.region,
      });
      const res = await http.request(url, { accept: "application/json", headers: { "x-subscription-token": cfg.keys.brave! }, signal });
      const data = res.json<any>();
      const list: any[] = news ? data.results ?? [] : data.web?.results ?? [];
      return list.slice(0, q.limit).map((r, i) => ({
        url: r.url,
        title: stripHtml(r.title),
        snippet: stripHtml(r.description),
        published: parseDate(r.page_age),
        engine: "brave",
        rank: i,
      }));
    },
  };
}

export function tavily(http: Http, cfg: Config): Backend {
  return {
    name: "tavily",
    kinds: ["web", "news", "docs", "code"],
    unavailable: () => (cfg.keys.tavily ? undefined : "no TAVILY_API_KEY"),
    async search(q, signal) {
      const res = await http.request("https://api.tavily.com/search", {
        method: "POST",
        accept: "application/json",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.keys.tavily}` },
        body: JSON.stringify({
          query: q.query,
          max_results: Math.min(q.limit, 20),
          topic: q.kind === "news" ? "news" : "general",
          time_range: q.timeRange,
          include_domains: q.includeDomains,
          exclude_domains: q.excludeDomains,
        }),
        signal,
      });
      const data = res.json<any>();
      return (data.results ?? []).map((r: any, i: number) => ({
        url: r.url,
        title: r.title,
        snippet: r.content,
        published: parseDate(r.published_date),
        engine: "tavily",
        rank: i,
      }));
    },
  };
}

const RANGE_DAYS: Record<string, number> = { day: 1, week: 7, month: 31, year: 366 };

export function exa(http: Http, cfg: Config): Backend {
  return {
    name: "exa",
    kinds: ["web", "news", "docs", "code", "papers"],
    unavailable: () => (cfg.keys.exa ? undefined : "no EXA_API_KEY"),
    async search(q, signal) {
      const start = q.timeRange ? new Date(Date.now() - RANGE_DAYS[q.timeRange]! * 86400_000).toISOString() : undefined;
      const res = await http.request("https://api.exa.ai/search", {
        method: "POST",
        accept: "application/json",
        headers: { "content-type": "application/json", "x-api-key": cfg.keys.exa! },
        body: JSON.stringify({
          query: q.query,
          numResults: Math.min(q.limit, 25),
          includeDomains: q.includeDomains,
          excludeDomains: q.excludeDomains,
          startPublishedDate: start,
          contents: { text: { maxCharacters: 6000 } },
        }),
        signal,
      });
      const data = res.json<any>();
      return (data.results ?? []).map((r: any, i: number) => ({
        url: r.url,
        title: r.title ?? r.url,
        snippet: typeof r.text === "string" ? r.text.slice(0, 300) : undefined,
        content: typeof r.text === "string" ? r.text : undefined,
        published: parseDate(r.publishedDate),
        engine: "exa",
        rank: i,
      }));
    },
  };
}

const SERPER_TBS: Record<string, string> = { day: "qdr:d", week: "qdr:w", month: "qdr:m", year: "qdr:y" };

export function serper(http: Http, cfg: Config): Backend {
  return {
    name: "serper",
    kinds: ["web", "news", "docs", "code"],
    unavailable: () => (cfg.keys.serper ? undefined : "no SERPER_API_KEY"),
    async search(q, signal) {
      const news = q.kind === "news";
      const res = await http.request(`https://google.serper.dev/${news ? "news" : "search"}`, {
        method: "POST",
        accept: "application/json",
        headers: { "content-type": "application/json", "x-api-key": cfg.keys.serper! },
        body: JSON.stringify({ q: withSiteOperators(q), num: Math.min(q.limit, 20), hl: q.lang, gl: q.region?.toLowerCase(), tbs: q.timeRange ? SERPER_TBS[q.timeRange] : undefined }),
        signal,
      });
      const data = res.json<any>();
      const rows: any[] = (news ? data.news : data.organic) ?? [];
      return rows.slice(0, q.limit).map((r, i) => ({
        url: r.link,
        title: r.title ?? r.link,
        snippet: r.snippet,
        published: parseDate(r.date),
        engine: "serper",
        rank: i,
      }));
    },
  };
}

export function jina(http: Http, cfg: Config): Backend {
  return {
    name: "jina",
    kinds: ["web", "docs", "code"],
    unavailable: () => (cfg.keys.jina ? undefined : "no JINA_API_KEY"),
    async search(q, signal) {
      const res = await http.request(`https://s.jina.ai/?` + qs({ q: withSiteOperators(q) }), {
        accept: "application/json",
        headers: { authorization: `Bearer ${cfg.keys.jina!}`, "x-retain-images": "none" },
        signal,
        maxBytes: 6_000_000,
      });
      const data = res.json<any>();
      return ((data.data ?? []) as any[]).slice(0, q.limit).map((r, i) => ({
        url: r.url,
        title: r.title ?? r.url,
        snippet: r.description,
        content: typeof r.content === "string" && r.content.length > 200 ? r.content : undefined,
        published: parseDate(r.date ?? r.publishedTime),
        engine: "jina",
        rank: i,
      }));
    },
  };
}
