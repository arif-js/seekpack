import { DOMParser } from "linkedom";
import type { Config } from "../config.js";
import type { Http } from "../net/http.js";
import type { Backend, Hit } from "../types.js";
import { parseDate } from "../util/text.js";
import { decodeEntities, qs, stripHtml } from "./common.js";

export function wikipedia(http: Http): Backend {
  return {
    name: "wikipedia",
    kinds: ["wiki", "web"],
    unavailable: () => undefined,
    async search(q, signal) {
      const lang = (q.lang || "en").slice(0, 2).toLowerCase();
      const url = `https://${lang}.wikipedia.org/w/api.php?` + qs({ action: "query", list: "search", srsearch: q.query, format: "json", srlimit: Math.min(q.limit, 10), utf8: 1 });
      const res = await http.request(url, { accept: "application/json", signal });
      const data = res.json<{ query?: { search?: Array<{ title: string; snippet: string }> } }>();
      return (data.query?.search ?? []).map((r, i) => ({
        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, "_"))}`,
        title: r.title,
        snippet: stripHtml(r.snippet),
        engine: "wikipedia",
        rank: i,
      }));
    },
  };
}

export function github(http: Http, cfg: Config): Backend {
  return {
    name: "github",
    kinds: ["code"],
    unavailable: () => undefined,
    async search(q, signal) {
      const url = "https://api.github.com/search/repositories?" + qs({ q: q.query, per_page: Math.min(q.limit, 10) });
      const headers: Record<string, string> = { "x-github-api-version": "2022-11-28" };
      if (cfg.keys.github) headers.authorization = `Bearer ${cfg.keys.github}`;
      const res = await http.request(url, { accept: "application/vnd.github+json", headers, signal });
      const data = res.json<{ items?: any[] }>();
      return (data.items ?? []).map((r, i) => ({
        url: r.html_url,
        title: `${r.full_name} (${r.stargazers_count} stars)`,
        snippet: r.description ?? "",
        published: parseDate(r.pushed_at),
        engine: "github",
        rank: i,
      }));
    },
  };
}

export function stackexchange(http: Http): Backend {
  return {
    name: "stackexchange",
    kinds: ["qa", "code"],
    unavailable: () => undefined,
    async search(q, signal) {
      const url = "https://api.stackexchange.com/2.3/search/advanced?" + qs({ order: "desc", sort: "relevance", q: q.query, site: "stackoverflow", pagesize: Math.min(q.limit, 10) });
      const res = await http.request(url, { accept: "application/json", signal });
      const data = res.json<{ items?: any[] }>();
      return (data.items ?? []).map((r, i) => ({
        url: r.link,
        title: decodeEntities(r.title ?? ""),
        snippet: `${r.is_answered ? "Answered" : "Unanswered"}, score ${r.score}, tags: ${(r.tags ?? []).join(", ")}`,
        published: r.creation_date ? new Date(r.creation_date * 1000).toISOString() : undefined,
        engine: "stackexchange",
        rank: i,
      }));
    },
  };
}

export function parseArxiv(xml: string): Hit[] {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const out: Hit[] = [];
  for (const e of doc.querySelectorAll("entry")) {
    const id = e.querySelector("id")?.textContent?.trim();
    if (!id) continue;
    out.push({
      url: id.replace(/^http:/, "https:").replace(/v\d+$/, ""),
      title: (e.querySelector("title")?.textContent ?? "").replace(/\s+/g, " ").trim(),
      snippet: (e.querySelector("summary")?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 400),
      published: parseDate(e.querySelector("published")?.textContent),
      engine: "arxiv",
      rank: out.length,
    });
  }
  return out;
}

export function arxiv(http: Http): Backend {
  return {
    name: "arxiv",
    kinds: ["papers"],
    unavailable: () => undefined,
    async search(q, signal) {
      const terms = q.query.split(/\s+/).filter(Boolean).map((w) => `all:${w.replace(/[^\p{L}\p{N}-]/gu, "")}`).filter((t) => t !== "all:");
      const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(terms.join(" AND "))}&max_results=${Math.min(q.limit, 10)}&sortBy=relevance`;
      const res = await http.request(url, { accept: "application/atom+xml", signal });
      return parseArxiv(res.text());
    },
  };
}

export function hackernews(http: Http): Backend {
  return {
    name: "hackernews",
    kinds: ["news"],
    unavailable: () => undefined,
    async search(q, signal) {
      const url = "https://hn.algolia.com/api/v1/search?" + qs({ query: q.query, tags: "story", hitsPerPage: Math.min(q.limit, 10) });
      const res = await http.request(url, { accept: "application/json", signal });
      const data = res.json<{ hits?: any[] }>();
      return (data.hits ?? []).map((h, i) => ({
        url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
        title: h.title ?? "",
        snippet: `${h.points ?? 0} points, ${h.num_comments ?? 0} comments on Hacker News`,
        published: parseDate(h.created_at),
        engine: "hackernews",
        rank: i,
      }));
    },
  };
}
