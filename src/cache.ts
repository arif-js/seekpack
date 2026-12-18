import { join } from "node:path";
import type { PageDoc } from "./types.js";

export interface Cache {
  getPage(id: string): PageDoc | undefined;
  getPageFresh(id: string, maxAgeSeconds: number): PageDoc | undefined;
  putPage(p: PageDoc): void;
  getSearch<T>(key: string, maxAgeSeconds: number): T | undefined;
  putSearch(key: string, data: unknown): void;
  seen(session: string): Set<string>;
  markSeen(session: string, passageIds: string[]): void;
  /** Full text search over cached pages. `scope` "local" keeps only indexed files, "web" leaves them out. */
  searchPages(query: string, limit: number, scope?: "local" | "web" | "all"): PageDoc[];
  deletePage(id: string): void;
  /** Small key value store for watches and the local file index. */
  kvGet<T>(key: string): T | undefined;
  kvPut(key: string, value: unknown): void;
  kvDelete(key: string): void;
  kvList<T>(prefix: string): Array<{ key: string; value: T }>;
  stats(): { pages: number; searches: number; path: string };
  recentPages(limit: number): Array<{ id: string; url: string; title: string; fetchedAt: string }>;
  clear(): void;
}

const now = () => Math.floor(Date.now() / 1000);

function quietSqliteWarning(): void {
  const orig = process.emitWarning;
  process.emitWarning = function (warning: any, ...rest: any[]) {
    if (String(warning?.message ?? warning).includes("SQLite")) return;
    return (orig as any).call(process, warning, ...rest);
  } as typeof process.emitWarning;
}

export async function openCache(home: string): Promise<Cache> {
  quietSqliteWarning();
  let sqlite: typeof import("node:sqlite");
  try {
    sqlite = await import("node:sqlite");
  } catch {
    return new MemoryCache();
  }
  const path = join(home, "cache.db");
  const db = new sqlite.DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY, url TEXT, final_url TEXT, title TEXT, site TEXT, published TEXT,
      byline TEXT, fetched_at TEXT, fetched_ts INTEGER, content_type TEXT, markdown TEXT
    );
    CREATE TABLE IF NOT EXISTS searches (key TEXT PRIMARY KEY, created INTEGER, data TEXT);
    CREATE TABLE IF NOT EXISTS seen (session TEXT, passage TEXT, created INTEGER, PRIMARY KEY (session, passage));
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
  `);
  let fts = true;
  try {
    db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(id UNINDEXED, title, markdown)`);
  } catch {
    fts = false;
  }
  const row2page = (r: any): PageDoc => ({
    id: r.id, url: r.url, finalUrl: r.final_url, title: r.title, site: r.site, published: r.published ?? undefined,
    byline: r.byline ?? undefined, fetchedAt: r.fetched_at, contentType: r.content_type, markdown: r.markdown,
  });
  const getPage = db.prepare("SELECT * FROM pages WHERE id = ?");
  const putPage = db.prepare(`INSERT OR REPLACE INTO pages VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const delFts = fts ? db.prepare("DELETE FROM pages_fts WHERE id = ?") : undefined;
  const insFts = fts ? db.prepare("INSERT INTO pages_fts (id, title, markdown) VALUES (?,?,?)") : undefined;
  const getSearch = db.prepare("SELECT created, data FROM searches WHERE key = ?");
  const putSearch = db.prepare("INSERT OR REPLACE INTO searches VALUES (?,?,?)");
  const getSeen = db.prepare("SELECT passage FROM seen WHERE session = ?");
  const putSeen = db.prepare("INSERT OR IGNORE INTO seen VALUES (?,?,?)");
  const delPage = db.prepare("DELETE FROM pages WHERE id = ?");
  const recent = db.prepare("SELECT id, url, title, fetched_at FROM pages ORDER BY fetched_ts DESC LIMIT ?");
  const kvGet = db.prepare("SELECT value FROM kv WHERE key = ?");
  const kvPut = db.prepare("INSERT OR REPLACE INTO kv VALUES (?,?)");
  const kvDel = db.prepare("DELETE FROM kv WHERE key = ?");
  const kvList = db.prepare("SELECT key, value FROM kv WHERE key >= ? AND key < ? ORDER BY key");
  const scopeSql = (scope: string | undefined, col: string) =>
    scope === "local" ? ` AND ${col} LIKE 'file:%'` : scope === "web" ? ` AND ${col} NOT LIKE 'file:%'` : "";
  db.exec(`DELETE FROM seen WHERE created < ${now() - 7 * 86400}`);
  return {
    getPage: (id) => {
      const r = getPage.get(id);
      return r ? row2page(r) : undefined;
    },
    getPageFresh: (id, maxAge) => {
      const r: any = getPage.get(id);
      return r && now() - Number(r.fetched_ts) <= maxAge ? row2page(r) : undefined;
    },
    putPage: (p) => {
      putPage.run(p.id, p.url, p.finalUrl, p.title, p.site, p.published ?? null, p.byline ?? null, p.fetchedAt, now(), p.contentType, p.markdown);
      delFts?.run(p.id);
      insFts?.run(p.id, p.title, p.markdown);
    },
    getSearch: <T>(key: string, maxAge: number) => {
      const r: any = getSearch.get(key);
      return r && now() - Number(r.created) <= maxAge ? (JSON.parse(r.data) as T) : undefined;
    },
    putSearch: (key, data) => {
      putSearch.run(key, now(), JSON.stringify(data));
    },
    seen: (session) => new Set((getSeen.all(session) as any[]).map((r) => r.passage)),
    markSeen: (session, ids) => {
      const t = now();
      for (const id of ids) putSeen.run(session, id, t);
    },
    searchPages: (query, limit, scope = "all") => {
      const terms = query.match(/[\p{L}\p{N}]{2,}/gu) ?? [];
      if (!terms.length) return [];
      if (fts) {
        const match = terms.map((t) => `"${t.replace(/"/g, "")}"`).join(" OR ");
        const rows = db.prepare(`SELECT p.* FROM pages_fts f JOIN pages p ON p.id = f.id WHERE pages_fts MATCH ?${scopeSql(scope, "p.url")} ORDER BY bm25(pages_fts) LIMIT ?`).all(match, limit);
        return rows.map(row2page);
      }
      const like = db.prepare(`SELECT * FROM pages WHERE markdown LIKE ?${scopeSql(scope, "url")} LIMIT ?`);
      return like.all(`%${terms[0]}%`, limit).map(row2page);
    },
    deletePage: (id) => {
      delPage.run(id);
      delFts?.run(id);
    },
    kvGet: <T>(key: string) => {
      const r: any = kvGet.get(key);
      return r ? (JSON.parse(r.value) as T) : undefined;
    },
    kvPut: (key, value) => {
      kvPut.run(key, JSON.stringify(value));
    },
    kvDelete: (key) => {
      kvDel.run(key);
    },
    kvList: <T>(prefix: string) =>
      (kvList.all(prefix, prefix + "\uffff") as any[]).map((r) => ({ key: r.key as string, value: JSON.parse(r.value) as T })),
    recentPages: (limit) => (recent.all(limit) as any[]).map((r) => ({ id: r.id, url: r.url, title: r.title, fetchedAt: r.fetched_at })),
    stats: () => ({
      pages: Number((db.prepare("SELECT count(*) AS n FROM pages").get() as any).n),
      searches: Number((db.prepare("SELECT count(*) AS n FROM searches").get() as any).n),
      path,
    }),
    clear: () => {
      db.exec("DELETE FROM pages; DELETE FROM searches; DELETE FROM seen; DELETE FROM kv;" + (fts ? " DELETE FROM pages_fts;" : ""));
    },
  };
}

export class MemoryCache implements Cache {
  private pages = new Map<string, { p: PageDoc; t: number }>();
  private searches = new Map<string, { d: unknown; t: number }>();
  private sessions = new Map<string, Set<string>>();
  private kv = new Map<string, string>();
  getPage(id: string) {
    return this.pages.get(id)?.p;
  }
  getPageFresh(id: string, maxAge: number) {
    const e = this.pages.get(id);
    return e && now() - e.t <= maxAge ? e.p : undefined;
  }
  putPage(p: PageDoc) {
    this.pages.set(p.id, { p, t: now() });
  }
  getSearch<T>(key: string, maxAge: number) {
    const e = this.searches.get(key);
    return e && now() - e.t <= maxAge ? (e.d as T) : undefined;
  }
  putSearch(key: string, d: unknown) {
    this.searches.set(key, { d, t: now() });
  }
  seen(s: string) {
    return new Set(this.sessions.get(s) ?? []);
  }
  markSeen(s: string, ids: string[]) {
    const set = this.sessions.get(s) ?? new Set<string>();
    ids.forEach((i) => set.add(i));
    this.sessions.set(s, set);
  }
  searchPages(query: string, limit: number, scope: "local" | "web" | "all" = "all") {
    const terms = (query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []);
    const inScope = (p: PageDoc) => (scope === "all" ? true : scope === "local" ? p.url.startsWith("file:") : !p.url.startsWith("file:"));
    const count = (p: PageDoc) => {
      const text = `${p.title}\n${p.markdown}`.toLowerCase();
      return terms.reduce((n, t) => n + (text.includes(t) ? 1 : 0), 0);
    };
    return [...this.pages.values()]
      .map((e) => e.p)
      .filter((p) => inScope(p))
      .map((p) => ({ p, n: count(p) }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, limit)
      .map((x) => x.p);
  }
  deletePage(id: string) {
    this.pages.delete(id);
  }
  kvGet<T>(key: string) {
    const v = this.kv.get(key);
    return v === undefined ? undefined : (JSON.parse(v) as T);
  }
  kvPut(key: string, value: unknown) {
    this.kv.set(key, JSON.stringify(value));
  }
  kvDelete(key: string) {
    this.kv.delete(key);
  }
  kvList<T>(prefix: string) {
    return [...this.kv.entries()].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => ({ key, value: JSON.parse(v) as T }));
  }
  recentPages(limit: number) {
    return [...this.pages.values()]
      .sort((a, b) => b.t - a.t)
      .slice(0, limit)
      .map(({ p }) => ({ id: p.id, url: p.url, title: p.title, fetchedAt: p.fetchedAt }));
  }
  stats() {
    return { pages: this.pages.size, searches: this.searches.size, path: "memory" };
  }
  clear() {
    this.pages.clear();
    this.searches.clear();
    this.sessions.clear();
    this.kv.clear();
  }
}
