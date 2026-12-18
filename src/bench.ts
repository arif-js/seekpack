import type { Seekpack } from "./engine.js";
import type { Mode, SourceKind } from "./types.js";

export interface BenchCase {
  query: string;
  /** Words or phrases a good answer contains. Recall is the share found in the returned passages. */
  expect: string[];
  sources?: SourceKind[];
}

export const DEFAULT_CASES: BenchCase[] = [
  { query: "what port does PostgreSQL listen on by default", expect: ["5432"] },
  { query: "who created the Rust programming language", expect: ["Graydon Hoare"], sources: ["web", "wiki"] },
  { query: "HTTP status code for too many requests", expect: ["429"] },
  { query: "what does the CAP theorem say", expect: ["consistency", "availability", "partition"] },
  { query: "python library for parsing HTML", expect: ["beautifulsoup"], sources: ["web", "packages"] },
  { query: "attention is all you need transformer paper authors", expect: ["Vaswani"], sources: ["web", "papers"] },
  { query: "how to undo the last git commit but keep changes", expect: ["git reset", "--soft"], sources: ["web", "qa"] },
  { query: "what is the speed of light in vacuum in meters per second", expect: ["299792458", "299,792,458"] },
  { query: "Model Context Protocol transports", expect: ["stdio", "http"], sources: ["web", "code"] },
  { query: "Redis default eviction policy", expect: ["noeviction"] },
];

export interface BenchRow {
  query: string;
  ms: number;
  tokens: number;
  sources: number;
  recall: number;
  found: string[];
  missing: string[];
  /** True when the short answer holds an expected fact, false when it misses, null when no short answer was given. */
  answer_hit: boolean | null;
  error?: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s,]+/g, " ");

/** Run each case and score how many expected facts made it into the evidence pack, and whether the short answer holds one. */
export async function bench(sp: Seekpack, opts: { cases?: BenchCase[]; budget?: number; mode?: Mode; onRow?: (r: BenchRow) => void } = {}) {
  const cases = opts.cases ?? DEFAULT_CASES;
  const rows: BenchRow[] = [];
  for (const c of cases) {
    const t0 = Date.now();
    try {
      const r = await sp.search({ query: c.query, sources: c.sources, budget_tokens: opts.budget ?? 1500, mode: opts.mode ?? "balanced" });
      const text = norm(r.data.passages.map((p) => p.text).join(" "));
      const hits = c.expect.filter((e) => text.includes(norm(e)));
      const anyOf = c.expect.length > 1 && c.expect.every((e) => /^[\d,]+$/.test(e));
      const recall = anyOf ? (hits.length ? 1 : 0) : hits.length / c.expect.length;
      const ans = r.data.answer ? norm(r.data.answer.text) : undefined;
      const answer_hit = ans === undefined ? null : c.expect.some((e) => ans.includes(norm(e)));
      const row: BenchRow = { query: c.query, ms: Date.now() - t0, tokens: r.data.used_tokens, sources: new Set(r.data.passages.map((p) => p.sourceId)).size, recall, found: hits, missing: c.expect.filter((e) => !hits.includes(e)), answer_hit };
      rows.push(row);
      opts.onRow?.(row);
    } catch (e) {
      const row: BenchRow = { query: c.query, ms: Date.now() - t0, tokens: 0, sources: 0, recall: 0, found: [], missing: c.expect, answer_hit: null, error: (e as Error).message };
      rows.push(row);
      opts.onRow?.(row);
    }
  }
  const avg = (f: (r: BenchRow) => number) => (rows.length ? rows.reduce((n, r) => n + f(r), 0) / rows.length : 0);
  const sorted = rows.map((r) => r.ms).sort((a, b) => a - b);
  const answered = rows.filter((r) => r.answer_hit !== null);
  const summary = {
    cases: rows.length,
    recall: Number(avg((r) => r.recall).toFixed(3)),
    avg_tokens: Math.round(avg((r) => r.tokens)),
    p50_ms: sorted[Math.floor(sorted.length / 2)] ?? 0,
    p90_ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] ?? 0,
    errors: rows.filter((r) => r.error).length,
    /** Share of cases with a short answer whose answer holds an expected fact. */
    answer_precision: answered.length ? Number((answered.filter((r) => r.answer_hit).length / answered.length).toFixed(3)) : 0,
    /** Share of all cases that got a short answer. */
    answer_rate: rows.length ? Number((answered.length / rows.length).toFixed(3)) : 0,
  };
  return { summary, rows };
}
