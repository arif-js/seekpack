import { HttpError } from "../net/http.js";
import type { Http, Response } from "../net/http.js";
import type { PageDoc } from "../types.js";
import { urlId } from "../util/hash.js";
import { canonicalUrl, siteOf } from "../util/url.js";
import { extractHtml } from "./html.js";

/** Rewrite URLs whose plain HTML is noisy to a cleaner source of the same content. */
export function rewriteForFetch(url: string): { url: string; accept?: string; api?: boolean } {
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
  if (u.hostname === "arxiv.org" && u.pathname.startsWith("/pdf/")) {
    return { url: `https://arxiv.org/abs/${u.pathname.slice(5).replace(/\.pdf$/, "")}` };
  }
  return { url };
}

async function pdfToMarkdown(body: Buffer): Promise<{ title?: string; markdown: string }> {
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

export async function fetchPage(http: Http, url: string, signal?: AbortSignal): Promise<PageDoc> {
  const rw = rewriteForFetch(url);
  const res = await http.request(rw.url, { accept: rw.accept, signal, checkRobots: !rw.api });
  const page = await responseToPage(res, url);
  if (looksLikeBotWall(page)) throw new HttpError(`${page.site} showed a bot check page instead of content`, 403);
  return page;
}

const WALL_TITLE = /^(client challenge|just a moment|attention required|access denied|are you a robot|security check|verify you are human|captcha|403 forbidden|please wait)/i;
const WALL_TEXT = /(enable javascript and cookies to continue|checking (if the site connection is secure|your browser)|verify you are (a )?human|a required part of this site couldn.t load|unusual traffic from your computer)/i;

export function looksLikeBotWall(page: Pick<PageDoc, "title" | "markdown">): boolean {
  if (page.markdown.length > 3000) return false;
  return WALL_TITLE.test(page.title.trim()) || WALL_TEXT.test(page.markdown);
}
