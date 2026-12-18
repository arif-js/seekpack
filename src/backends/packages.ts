import type { Http } from "../net/http.js";
import type { Backend, Hit } from "../types.js";
import { parseDate } from "../util/text.js";
import { qs } from "./common.js";

export function npm(http: Http): Backend {
  return {
    name: "npm",
    kinds: ["packages"],
    unavailable: () => undefined,
    async search(q, signal) {
      const url = "https://registry.npmjs.org/-/v1/search?" + qs({ text: q.query, size: Math.min(q.limit, 20) });
      const res = await http.request(url, { accept: "application/json", signal });
      const data = res.json<{ objects?: Array<{ package: { name: string; version: string; description?: string; date?: string; links?: { npm?: string } }; downloads?: { weekly?: number } }> }>();
      return (data.objects ?? []).map((o, i) => ({
        url: `https://www.npmjs.com/package/${o.package.name}`,
        title: `${o.package.name} ${o.package.version} (npm${o.downloads?.weekly ? `, ${o.downloads.weekly.toLocaleString("en")} weekly downloads` : ""})`,
        snippet: o.package.description ?? "",
        published: parseDate(o.package.date),
        engine: "npm",
        rank: i,
      }));
    },
  };
}

/** Names a query might mean on PyPI: each word, and adjacent words joined, since PyPI has no search API. */
export function pypiCandidates(query: string): string[] {
  const words = query.toLowerCase().replace(/[^a-z0-9._\- ]/g, " ").split(/\s+/).filter((w) => w.length > 1);
  const stop = new Set(["python", "package", "library", "for", "the", "and", "how", "to", "in", "with", "best", "pip", "install", "a", "of", "what", "is"]);
  const keep = words.filter((w) => !stop.has(w));
  const out: string[] = [];
  for (let i = 0; i < keep.length; i++) {
    out.push(keep[i]!);
    if (keep[i + 1]) out.push(`${keep[i]}-${keep[i + 1]}`);
  }
  return [...new Set(out)].slice(0, 6);
}

export function pypi(http: Http): Backend {
  return {
    name: "pypi",
    kinds: ["packages"],
    unavailable: () => undefined,
    async search(q, signal) {
      const found = await Promise.all(
        pypiCandidates(q.query).map(async (name): Promise<Hit | undefined> => {
          try {
            const res = await http.request(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, { accept: "application/json", signal, timeoutMs: 6000 });
            const d = res.json<{ info: { name: string; version: string; summary?: string } ; urls?: Array<{ upload_time_iso_8601?: string }> }>();
            return {
              url: `https://pypi.org/project/${d.info.name}/`,
              title: `${d.info.name} ${d.info.version} (PyPI)`,
              snippet: d.info.summary ?? "",
              published: parseDate(d.urls?.[0]?.upload_time_iso_8601),
              engine: "pypi",
              rank: 0,
            };
          } catch {
            return undefined;
          }
        })
      );
      return found.filter((h): h is Hit => Boolean(h)).map((h, i) => ({ ...h, rank: i }));
    },
  };
}

export function crates(http: Http): Backend {
  return {
    name: "crates",
    kinds: ["packages"],
    unavailable: () => undefined,
    async search(q, signal) {
      const url = "https://crates.io/api/v1/crates?" + qs({ q: q.query, per_page: Math.min(q.limit, 20) });
      const res = await http.request(url, { accept: "application/json", signal });
      const data = res.json<{ crates?: Array<{ name: string; max_version: string; description?: string; updated_at?: string; downloads?: number }> }>();
      return (data.crates ?? []).map((c, i) => ({
        url: `https://crates.io/crates/${c.name}`,
        title: `${c.name} ${c.max_version} (crates.io${c.downloads ? `, ${c.downloads.toLocaleString("en")} downloads` : ""})`,
        snippet: c.description ?? "",
        published: parseDate(c.updated_at),
        engine: "crates",
        rank: i,
      }));
    },
  };
}

/** Turn a registry API response into a readable page: README plus the facts an agent checks first. */
export function registryToMarkdown(kind: "npm" | "pypi" | "crates", json: any): { title: string; markdown: string; published?: string } {
  if (kind === "npm") {
    const latest = json["dist-tags"]?.latest;
    const v = latest ? json.versions?.[latest] ?? {} : {};
    const facts = [
      `- Latest version: ${latest ?? "unknown"}`,
      json.time?.[latest] ? `- Published: ${String(json.time[latest]).slice(0, 10)}` : "",
      v.license || json.license ? `- License: ${v.license ?? json.license}` : "",
      v.engines?.node ? `- Node: ${v.engines.node}` : "",
      v.dependencies ? `- Dependencies: ${Object.keys(v.dependencies).length}` : "- Dependencies: 0",
      v.types || v.typings ? "- Ships TypeScript types" : "",
      json.repository?.url ? `- Repository: ${String(json.repository.url).replace(/^git\+/, "").replace(/\.git$/, "")}` : "",
      json.homepage ? `- Homepage: ${json.homepage}` : "",
      v.deprecated ? `- Deprecated: ${v.deprecated}` : "",
    ].filter(Boolean);
    return {
      title: `${json.name} (npm)`,
      published: json.time?.[latest],
      markdown: [`# ${json.name}`, json.description ?? "", "## Package facts", facts.join("\n"), "## README", json.readme ?? "No README."].join("\n\n"),
    };
  }
  if (kind === "pypi") {
    const i = json.info ?? {};
    const facts = [
      `- Latest version: ${i.version}`,
      i.license ? `- License: ${String(i.license).slice(0, 80)}` : "",
      i.requires_python ? `- Python: ${i.requires_python}` : "",
      i.requires_dist ? `- Dependencies: ${i.requires_dist.filter((d: string) => !d.includes("extra ==")).length}` : "",
      i.project_urls ? Object.entries(i.project_urls).slice(0, 5).map(([k, u]) => `- ${k}: ${u}`).join("\n") : "",
      i.yanked ? "- Yanked" : "",
    ].filter(Boolean);
    const desc = i.description_content_type?.includes("markdown") || !i.description_content_type ? i.description : "```\n" + i.description + "\n```";
    return {
      title: `${i.name} (PyPI)`,
      published: json.urls?.[0]?.upload_time_iso_8601,
      markdown: [`# ${i.name}`, i.summary ?? "", "## Package facts", facts.join("\n"), "## Description", desc || "No description."].join("\n\n"),
    };
  }
  const c = json.crate ?? {};
  const facts = [
    `- Latest version: ${c.max_stable_version ?? c.max_version}`,
    c.downloads ? `- Downloads: ${c.downloads.toLocaleString("en")}` : "",
    c.repository ? `- Repository: ${c.repository}` : "",
    c.documentation ? `- Docs: ${c.documentation}` : "",
    json.versions?.[0]?.license ? `- License: ${json.versions[0].license}` : "",
    json.versions?.[0]?.rust_version ? `- Rust: ${json.versions[0].rust_version}` : "",
  ].filter(Boolean);
  return {
    title: `${c.name} (crates.io)`,
    published: c.updated_at,
    markdown: [`# ${c.name}`, c.description ?? "", "## Package facts", facts.join("\n")].join("\n\n"),
  };
}
