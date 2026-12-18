import { HttpError } from "../net/http.js";
import type { Http, Response } from "../net/http.js";
import type { PageDoc } from "../types.js";
import { urlId } from "../util/hash.js";
import { canonicalUrl, siteOf } from "../util/url.js";
import { extractHtml } from "./html.js";
import { registryToMarkdown } from "../backends/packages.js";
import { parseDate } from "../util/text.js";

/** Rewrite URLs whose plain HTML is noisy to a cleaner source of the same content. */
export type Registry = "npm" | "pypi" | "crates";

export function rewriteForFetch(url: string): { url: string; accept?: string; api?: boolean; registry?: Registry } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { url };
  }
  if (u.hostname === "github.com") {
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length >= 5 && parts[2] === "blob") {
      const [owner, repo, , ref, ...path] = parts;
      return { url: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path.join("/")}`, accept: "text/plain" };
    }
    if (parts.length === 2) {
      return { url: `https://api.github.com/repos/${parts[0]}/${parts[1]}/readme`, accept: "application/vnd.github.raw", api: true };
    }
  }
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if ((u.hostname === "www.npmjs.com" || u.hostname === "npmjs.com") && parts[0] === "package" && parts[1]) {
    const name = parts[1].startsWith("@") && parts[2] ? `${parts[1]}/${parts[2]}` : parts[1];
    return { url: `https://registry.npmjs.org/${name.replace("/", "%2F")}`, accept: "application/json", api: true, registry: "npm" };
  }
  if (u.hostname === "pypi.org" && parts[0] === "project" && parts[1]) {
    return { url: `https://pypi.org/pypi/${encodeURIComponent(parts[1])}/json`, accept: "application/json", api: true, registry: "pypi" };
  }
  if (u.hostname === "crates.io" && parts[0] === "crates" && parts[1]) {
    return { url: `https://crates.io/api/v1/crates/${encodeURIComponent(parts[1])}`, accept: "application/json", api: true, registry: "crates" };
  }
  if (u.hostname === "arxiv.org" && u.pathname.startsWith("/pdf/")) {
    return { url: `https://arxiv.org/abs/${u.pathname.slice(5).replace(/\.pdf$/, "")}` };
  }
  return { url };
}

export async function pdfToMarkdown(body: Buffer): Promise<{ title?: string; markdown: string }> {
  const { extractText, getDocumentProxy, getMeta } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(body));
  let title: string | undefined;
  try {
    const m = await getMeta(pdf);
    title = (m.info as unknown as Record<string, unknown> | undefined)?.Title as string | undefined;
  } catch {
    title = undefined;
  }
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = (text as string[]).map((t, i) => `## Page ${i + 1}\n\n${t.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()}`);
  return { title, markdown: pages.join("\n\n") };
}

export async function responseToPage(res: Response, requested: string): Promise<PageDoc> {
  const ct = res.contentType;
  const canonical = canonicalUrl(requested) ?? requested;
  const base = {
    id: urlId(canonical),
    url: canonical,
    finalUrl: res.url,
    site: siteOf(canonical),
    fetchedAt: new Date().toISOString(),
    contentType: ct.split(";")[0] || "",
  };
  const isPdf = ct.includes("pdf") || res.body.subarray(0, 5).toString() === "%PDF-";
  if (isPdf) {
    const { title, markdown } = await pdfToMarkdown(res.body);
    const t = title || decodeURIComponent(new URL(canonical).pathname.split("/").pop() || canonical);
    return { ...base, title: t, markdown: `# ${t}\n\n${markdown}` };
  }
  const text = res.text();
  if (ct.includes("html") || /^\s*<(!doctype html|html)/i.test(text)) {
    const ex = extractHtml(text, res.url);
    return { ...base, title: ex.title, markdown: ex.markdown, published: ex.published, byline: ex.byline };
  }
  if (ct.includes("json")) {
    let pretty = text;
    try {
      pretty = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      /* keep raw */
    }
    return { ...base, title: canonical, markdown: "```json\n" + pretty + "\n```" };
  }
  const name = decodeURIComponent(new URL(canonical).pathname.split("/").pop() || canonical);
  const isMd = /\.(md|markdown|mdx|rst|txt)$/i.test(name) || ct.includes("markdown") || canonical.includes("api.github.com");
  const ext = name.match(/\.([a-z0-9]+)$/i)?.[1] ?? "";
  const md = isMd || !ext ? text : "```" + ext + "\n" + text + "\n```";
  const firstHeading = text.match(/^#\s+(.+)$/m)?.[1];
  return { ...base, title: firstHeading ?? name, markdown: md };
}

export interface FetchOptions {
  signal?: AbortSignal;
  /** Try a site's markdown copy of the page first when the site publishes llms.txt. */
  preferMarkdown?: boolean;
  /** Render with a headless browser when the plain fetch gives an empty or script only page. */
  render?: (url: string) => Promise<string | null>;
}

const llmsCache = new Map<string, Promise<boolean>>();

/** Whether an origin publishes /llms.txt, the convention for sites that offer clean markdown to models. Checked once per origin. */
export function hasLlmsTxt(http: Http, origin: string, signal?: AbortSignal): Promise<boolean> {
  let p = llmsCache.get(origin);
  if (!p) {
    p = http
      .request(`${origin}/llms.txt`, { accept: "text/plain, text/markdown", signal, timeoutMs: 4000, maxBytes: 2_000_000, checkRobots: true })
      .then((r) => !r.contentType.includes("html") && /^\s*#\s+\S/.test(r.text()))
      .catch(() => false);
    llmsCache.set(origin, p);
  }
  return p;
}

async function markdownCopy(http: Http, url: string, signal?: AbortSignal): Promise<PageDoc | null> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.pathname === "/" || /\.[a-z0-9]{1,5}$/i.test(u.pathname)) return null;
  if (!(await hasLlmsTxt(http, u.origin, signal))) return null;
  const mdUrl = `${u.origin}${u.pathname.replace(/\/$/, "")}.md`;
  try {
    const res = await http.request(mdUrl, { accept: "text/markdown, text/plain", signal, timeoutMs: 6000, checkRobots: true });
    const text = res.text();
    if (res.contentType.includes("html") || /^\s*</.test(text) || text.length < 80) return null;
    const page = await responseToPage(res, url);
    return { ...page, contentType: "text/markdown" };
  } catch {
    return null;
  }
}

function looksScriptOnly(page: PageDoc, raw: string): boolean {
  if (!page.contentType.includes("html")) return false;
  const textLen = page.markdown.replace(/^#.*$/m, "").trim().length;
  const scripts = (raw.match(/<script\b/gi) ?? []).length;
  return textLen < 400 && (scripts >= 3 || /id=["'](root|app|__next|__nuxt)["']/.test(raw));
}

export async function fetchPage(http: Http, url: string, opts: FetchOptions | AbortSignal = {}): Promise<PageDoc> {
  const o: FetchOptions = opts instanceof AbortSignal ? { signal: opts } : opts;
  const rw = rewriteForFetch(url);
  if (rw.registry) {
    const res = await http.request(rw.url, { accept: rw.accept, signal: o.signal });
    const r = registryToMarkdown(rw.registry, res.json());
    const canonical = canonicalUrl(url) ?? url;
    return {
      id: urlId(canonical), url: canonical, finalUrl: rw.url, site: siteOf(canonical), title: r.title,
      published: parseDate(r.published), fetchedAt: new Date().toISOString(), contentType: "text/markdown", markdown: r.markdown,
    };
  }
  if (o.preferMarkdown !== false && rw.url === url) {
    const md = await markdownCopy(http, url, o.signal);
    if (md) return md;
  }
  const res = await http.request(rw.url, { accept: rw.accept, signal: o.signal, checkRobots: !rw.api });
  let page = await responseToPage(res, url);
  const wall = looksLikeBotWall(page);
  if (o.render && (wall || looksScriptOnly(page, page.contentType.includes("html") ? res.text() : ""))) {
    const html = await o.render(res.url).catch(() => null);
    if (html) {
      const ex = extractHtml(html, res.url);
      const rendered = { ...page, title: ex.title, markdown: ex.markdown, published: ex.published ?? page.published, byline: ex.byline, contentType: "text/html; rendered" };
      if (!looksLikeBotWall(rendered) && rendered.markdown.length > page.markdown.length) page = rendered;
    }
  }
  if (looksLikeBotWall(page)) throw new HttpError(`${page.site} showed a bot check page instead of content`, 403);
  if (!page.contentType.includes("rendered")) {
    const etag = res.headers.get("etag") ?? undefined;
    const lastModified = res.headers.get("last-modified") ?? undefined;
    if (etag || lastModified) page.validators = { url: res.url, etag, lastModified };
  }
  return page;
}

/**
 * Asks the site whether a cached page changed, with If-None-Match and If-Modified-Since.
 * Returns "unchanged" on 304, a new page on 200, or undefined when the answer needs the full fetch path.
 */
export async function revalidatePage(
  http: Http,
  url: string,
  v: { url: string; etag?: string; lastModified?: string },
  signal?: AbortSignal
): Promise<"unchanged" | PageDoc | undefined> {
  const headers: Record<string, string> = {};
  if (v.etag) headers["if-none-match"] = v.etag;
  if (v.lastModified) headers["if-modified-since"] = v.lastModified;
  const res = await http.request(v.url, { headers, signal, checkRobots: true });
  if (res.status === 304) return "unchanged";
  if (res.status !== 200) return undefined;
  const page = await responseToPage(res, url);
  if (looksLikeBotWall(page) || page.markdown.trim().length < 200) return undefined;
  const etag = res.headers.get("etag") ?? undefined;
  const lastModified = res.headers.get("last-modified") ?? undefined;
  if (etag || lastModified) page.validators = { url: res.url, etag, lastModified };
  return page;
}

const WALL_TITLE = /^(client challenge|just a moment|attention required|access denied|are you a robot|security check|verify you are human|captcha|403 forbidden|please wait)/i;
const WALL_TEXT = /(enable javascript and cookies to continue|checking (if the site connection is secure|your browser)|verify you are (a )?human|a required part of this site couldn.t load|unusual traffic from your computer)/i;

export function looksLikeBotWall(page: Pick<PageDoc, "title" | "markdown">): boolean {
  if (page.markdown.length > 3000) return false;
  return WALL_TITLE.test(page.title.trim()) || WALL_TEXT.test(page.markdown);
}
