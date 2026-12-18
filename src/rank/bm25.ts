import { tokenize } from "../util/text.js";

/** Okapi BM25 over an in-memory set of documents. */
export function bm25(query: string, docs: string[], k1 = 1.2, b = 0.75): number[] {
  const q = [...new Set(tokenize(query))];
  if (!q.length || !docs.length) return docs.map(() => 0);
  const toks = docs.map((d) => tokenize(d));
  const avg = toks.reduce((n, t) => n + t.length, 0) / toks.length || 1;
  const df = new Map<string, number>();
  for (const t of toks) for (const w of new Set(t)) df.set(w, (df.get(w) ?? 0) + 1);
  const N = docs.length;
  return toks.map((t) => {
    const tf = new Map<string, number>();
    for (const w of t) tf.set(w, (tf.get(w) ?? 0) + 1);
    let s = 0;
    for (const w of q) {
      const f = tf.get(w);
      if (!f) continue;
      const n = df.get(w) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * t.length) / avg)));
    }
    return s;
  });
}

/** Share of distinct query terms that appear in the text, 0 to 1. */
export function coverage(query: string, text: string): number {
  const q = [...new Set(tokenize(query))];
  if (!q.length) return 0;
  const t = new Set(tokenize(text));
  return q.filter((w) => t.has(w)).length / q.length;
}
