import type { SearchQuery } from "../types.js";

export function withSiteOperators(q: SearchQuery): string {
  let s = q.query;
  const inc = q.includeDomains ?? [];
  const exc = q.excludeDomains ?? [];
  if (inc.length === 1) s += ` site:${inc[0]}`;
  else if (inc.length > 1) s += " (" + inc.map((d) => `site:${d}`).join(" OR ") + ")";
  for (const d of exc) s += ` -site:${d}`;
  return s;
}

export function stripHtml(s: string | undefined): string {
  if (!s) return "";
  return decodeEntities(s.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

export const qs = (o: Record<string, string | number | undefined>): string =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
