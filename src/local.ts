import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { Cache } from "./cache.js";
import { extractHtml } from "./extract/html.js";
import { pdfToMarkdown } from "./extract/index.js";
import type { PageDoc } from "./types.js";
import { urlId } from "./util/hash.js";

const TEXT = new Set([".md", ".mdx", ".markdown", ".txt", ".rst", ".org", ".adoc", ".tex", ".csv", ".json", ".yaml", ".yml", ".toml"]);
const CODE = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs", ".java", ".kt", ".swift", ".rb", ".php", ".c", ".h", ".cpp", ".hpp", ".cs", ".sh", ".sql", ".dart", ".scala", ".lua"]);
const HTML = new Set([".html", ".htm"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", "target", "vendor", "__pycache__", ".venv", "venv", ".next", ".cache", "coverage"]);
const LANG: Record<string, string> = { ".ts": "ts", ".tsx": "tsx", ".js": "js", ".jsx": "jsx", ".mjs": "js", ".cjs": "js", ".py": "python", ".go": "go", ".rs": "rust", ".java": "java", ".kt": "kotlin", ".swift": "swift", ".rb": "ruby", ".php": "php", ".c": "c", ".h": "c", ".cpp": "cpp", ".hpp": "cpp", ".cs": "csharp", ".sh": "bash", ".sql": "sql", ".dart": "dart", ".scala": "scala", ".lua": "lua" };

export interface LocalOptions {
  maxFileBytes?: number;
  maxFiles?: number;
  code?: boolean;
}

export interface IndexReport {
  roots: string[];
  scanned: number;
  added: number;
  updated: number;
  removed: number;
  skipped: number;
  errors: string[];
  ms: number;
}

interface FileState {
  mtime: number;
  size: number;
  id: string;
}

export function expandHome(p: string): string {
  return resolve(p.startsWith("~") ? join(homedir(), p.slice(1)) : p);
}

export function fileUrl(path: string): string {
  return pathToFileURL(path).href;
}

export function isFileUrl(url: string): boolean {
  return url.startsWith("file:");
}

async function* walk(dir: string, depth = 0): AsyncGenerator<string> {
  if (depth > 12) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith(".") && e.name !== ".github") continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) yield* walk(full, depth + 1);
    } else if (e.isFile()) yield full;
  }
}

export function wantsFile(path: string, code: boolean): boolean {
  const ext = extname(path).toLowerCase();
  return TEXT.has(ext) || HTML.has(ext) || ext === ".pdf" || (code && CODE.has(ext));
}

export async function fileToPage(path: string, root: string, mtime: number): Promise<PageDoc> {
  const ext = extname(path).toLowerCase();
  const url = fileUrl(path);
  const rel = relative(root, path) || basename(path);
  let title = rel;
  let markdown: string;
  if (ext === ".pdf") {
    const r = await pdfToMarkdown(await readFile(path));
    markdown = r.markdown;
    if (r.title) title = `${r.title} (${rel})`;
  } else {
    const raw = await readFile(path, "utf8");
    if (HTML.has(ext)) {
      const x = extractHtml(raw, url);
      markdown = x.markdown;
      if (x.title) title = `${x.title} (${rel})`;
    } else if (CODE.has(ext)) {
      markdown = "```" + (LANG[ext] ?? "") + "\n" + raw.replace(/```/g, "ʼʼʼ") + "\n```";
    } else {
      markdown = raw;
      const h1 = raw.match(/^#\s+(.+)$/m);
      if (h1 && /\.(md|mdx|markdown)$/i.test(ext)) title = `${h1[1]!.trim()} (${rel})`;
    }
  }
  if (!markdown.replace(/^#{1,6}\s.*$/gm, "").trim() && markdown.trim()) markdown = markdown.replace(/^#{1,6}\s+/gm, "");
  return {
    id: urlId(url),
    url,
    finalUrl: url,
    title,
    site: "local",
    published: new Date(mtime).toISOString(),
    fetchedAt: new Date().toISOString(),
    contentType: ext === ".pdf" ? "application/pdf" : "text/plain",
    markdown,
  };
}

/** Index files under the given folders into the cache, skipping files that have not changed since the last run. */
export async function indexLocal(cache: Cache, roots: string[], opts: LocalOptions = {}): Promise<IndexReport> {
  const started = Date.now();
  const maxBytes = opts.maxFileBytes ?? 2_000_000;
  const maxFiles = opts.maxFiles ?? 20_000;
  const code = opts.code ?? false;
  const report: IndexReport = { roots: [], scanned: 0, added: 0, updated: 0, removed: 0, skipped: 0, errors: [], ms: 0 };
  const seen = new Set<string>();
  for (const r of roots) {
    const root = expandHome(r);
    report.roots.push(root);
    try {
      if (!(await stat(root)).isDirectory()) throw new Error("not a folder");
    } catch (e) {
      report.errors.push(`${root}: ${(e as Error).message}`);
      continue;
    }
    for await (const path of walk(root)) {
      if (report.scanned >= maxFiles) break;
      if (!wantsFile(path, code)) continue;
      report.scanned++;
      seen.add(path);
      try {
        const st = await stat(path);
        if (st.size > maxBytes || st.size === 0) {
          report.skipped++;
          continue;
        }
        const key = `local:${path}`;
        const prev = cache.kvGet<FileState>(key);
        if (prev && prev.mtime === st.mtimeMs && prev.size === st.size) continue;
        const page = await fileToPage(path, root, st.mtimeMs);
        cache.putPage(page);
        cache.kvPut(key, { mtime: st.mtimeMs, size: st.size, id: page.id } satisfies FileState);
        if (prev) report.updated++;
        else report.added++;
      } catch (e) {
        report.errors.push(`${path}: ${(e as Error).message}`);
      }
    }
  }
  const capped = report.scanned >= maxFiles;
  if (capped) report.errors.push(`Stopped at ${maxFiles} files. Index a narrower folder to cover the rest.`);
  const under = (path: string, root: string) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
  for (const { key, value } of capped ? [] : cache.kvList<FileState>("local:")) {
    const path = key.slice(6);
    if (!report.roots.some((r) => under(path, r))) continue;
    if (seen.has(path)) continue;
    cache.deletePage(value.id);
    cache.kvDelete(key);
    report.removed++;
  }
  report.ms = Date.now() - started;
  return report;
}

export function localFileCount(cache: Cache): number {
  return cache.kvList("local:").length;
}
