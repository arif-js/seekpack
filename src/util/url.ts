const TRACKING = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|ref_src$|igshid$|si$|spm$|_hs)/i;

/** Normalize a URL so the same page from two engines merges into one source. */
export function canonicalUrl(raw: string): string | undefined {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return undefined;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
  u.hash = "";
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  if (u.hostname.startsWith("m.") && u.hostname.endsWith("wikipedia.org")) u.hostname = u.hostname.slice(2);
  if (u.hostname.endsWith(".m.wikipedia.org")) u.hostname = u.hostname.replace(".m.wikipedia.org", ".wikipedia.org");
  const keep = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k));
  keep.sort(([a], [b]) => a.localeCompare(b));
  u.search = "";
  for (const [k, v] of keep) u.searchParams.append(k, v);
  if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.slice(0, -1);
  if ((u.protocol === "https:" && u.port === "443") || (u.protocol === "http:" && u.port === "80")) u.port = "";
  return u.toString();
}

export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** True when host equals domain or is a subdomain of it. */
export function hostMatches(host: string, domain: string): boolean {
  const d = domain.toLowerCase().replace(/^\*?\./, "").replace(/^www\./, "");
  const h = host.toLowerCase().replace(/^www\./, "");
  return h === d || h.endsWith("." + d);
}
