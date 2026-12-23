import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import { parseDate } from "../util/text.js";
import { assertHtmlLimits, capWhitespace } from "./limits.js";

export interface Extracted {
  title: string;
  markdown: string;
  published?: string;
  byline?: string;
  canonical?: string;
  lang?: string;
}

const HIDDEN = [
  "script", "style", "noscript", "template", "iframe", "object", "embed", "svg", "canvas", "form", "button",
  "[hidden]", "[aria-hidden='true']", "[style*='display:none']", "[style*='display: none']",
  "[style*='visibility:hidden']", "[style*='visibility: hidden']", "[style*='font-size:0']", "[style*='font-size: 0']",
  ".sr-only", ".visually-hidden", ".screen-reader-text",
].join(",");

function meta(doc: Document, sel: string): string | undefined {
  return doc.querySelector(sel)?.getAttribute("content")?.trim() || undefined;
}

function jsonLdDate(doc: Document): string | undefined {
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    const m = (s.textContent || "").match(/"datePublished"\s*:\s*"([^"]+)"/);
    if (m) return m[1];
  }
  return undefined;
}

let turndown: TurndownService | undefined;
function td(): TurndownService {
  if (turndown) return turndown;
  const t = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-", emDelimiter: "_" });
  t.use(gfm);
  t.remove(["img", "picture", "video", "audio", "figure"] as any);
  t.addRule("plainLinks", {
    filter: "a",
    replacement: (content) => content,
  });
  t.addRule("fencedWithLang", {
    filter: (node) => node.nodeName === "PRE" && !!node.firstChild && node.firstChild.nodeName === "CODE",
    replacement: (_c, node) => {
      const code = node.firstChild as HTMLElement;
      const cls = code.getAttribute("class") || (node as HTMLElement).getAttribute("class") || "";
      const lang = cls.match(/(?:language|lang)-([\w+#-]+)/)?.[1] ?? "";
      const text = (code.textContent || "").replace(/\n$/, "");
      const fence = text.includes("```") ? "~~~~" : "```";
      return `\n\n${fence}${lang}\n${text}\n${fence}\n\n`;
    },
  });
  turndown = t;
  return t;
}

/** Caps whitespace after parsing, so runs written as entities are covered too. */
function capTextNodes(doc: Document): void {
  // The tokenizer emits every entity as its own text node; merge them or a run stays invisible.
  doc.normalize();
  const walker = doc.createTreeWalker(doc, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.nodeValue ?? "";
    if (text.length >= 400) {
      const capped = capWhitespace(text);
      if (capped !== text) n.nodeValue = capped;
    }
  }
}

export function htmlToMarkdown(html: string): string {
  return tidy(td().turndown(html));
}

function tidy(md: string): string {
  return md
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractHtml(html: string, url: string): Extracted {
  assertHtmlLimits(html);
  const { document } = parseHTML(html);
  const doc = document as unknown as Document;
  capTextNodes(doc);
  const title =
    meta(doc, 'meta[property="og:title"]') || doc.querySelector("title")?.textContent?.trim() || doc.querySelector("h1")?.textContent?.trim() || url;
  const published = parseDate(
    meta(doc, 'meta[property="article:published_time"]') ||
      meta(doc, 'meta[name="date"]') ||
      meta(doc, 'meta[name="pubdate"]') ||
      meta(doc, 'meta[itemprop="datePublished"]') ||
      meta(doc, 'meta[name="dc.date"]') ||
      jsonLdDate(doc) ||
      doc.querySelector("time[datetime]")?.getAttribute("datetime") ||
      undefined
  );
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute("href") || undefined;
  const lang = doc.documentElement?.getAttribute("lang") || undefined;
  for (const el of doc.querySelectorAll(HIDDEN)) el.remove();

  let contentHtml: string | undefined;
  let byline: string | undefined;
  try {
    const art = new Readability(doc.cloneNode(true) as Document, { charThreshold: 300, keepClasses: true }).parse();
    if (art?.content && (art.textContent?.trim().length ?? 0) > 200) {
      contentHtml = art.content;
      byline = art.byline ?? undefined;
    }
  } catch {
    /* fall back below */
  }
  if (!contentHtml) {
    const main = doc.querySelector("main, article, [role=main], #content, .content") ?? doc.body;
    for (const el of main?.querySelectorAll("nav, header, footer, aside, [role=navigation], .sidebar, .menu, .cookie, .advert") ?? []) el.remove();
    contentHtml = main?.innerHTML ?? "";
  }
  let markdown = htmlToMarkdown(contentHtml);
  const h1 = title.replace(/\s+/g, " ").trim();
  if (h1 && !markdown.startsWith("# ")) markdown = `# ${h1}\n\n${markdown}`;
  let canon: string | undefined;
  try {
    canon = canonical ? new URL(canonical, url).toString() : undefined;
  } catch {
    canon = undefined;
  }
  return { title: h1, markdown, published, byline, canonical: canon, lang };
}
