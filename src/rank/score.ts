import type { Passage, Source } from "../types.js";
import { jaccard, shingles } from "../util/text.js";
import { hostMatches } from "../util/url.js";
import { bm25, coverage } from "./bm25.js";
import { cosine, type Neural } from "./neural.js";

export interface RankOptions {
  boost?: string[];
  neural?: Neural | null;
  freshness?: boolean;
  /** How many top lexical candidates go to the neural models. */
  neuralTopK?: number;
}

const DAY = 86400_000;

export async function rankPassages(query: string, passages: Passage[], sources: Map<string, Source>, opts: RankOptions = {}): Promise<{ ranked: Passage[]; neuralUsed: boolean }> {
  if (!passages.length) return { ranked: [], neuralUsed: false };
  const texts = passages.map((p) => `${p.heading}\n${p.text}`);
  const lex = bm25(query, texts);
  const lexMax = Math.max(...lex, 1e-9);
  const priors = [...sources.values()].map((s) => s.fusedScore);
  const priorMax = Math.max(...priors, 1e-9);
  const now = Date.now();

  const base = passages.map((p, i) => {
    const s = sources.get(p.sourceId);
    const lexN = lex[i]! / lexMax;
    const cov = coverage(query, texts[i]!);
    const titleCov = coverage(query, `${s?.title ?? ""} ${p.heading}`);
    const prior = (s?.fusedScore ?? 0) / priorMax;
    const consensus = Math.min((s?.engines.length ?? 1) - 1, 3) * 0.03;
    let recency = 0;
    if (s?.published) {
      const ageDays = Math.max(0, (now - Date.parse(s.published)) / DAY);
      recency = (opts.freshness ? 0.2 : 0.05) * Math.exp(-ageDays / (opts.freshness ? 30 : 365));
    }
    const boost = s && opts.boost?.some((d) => hostMatches(s.site, d)) ? 0.12 : 0;
    const short = p.tokens < 25 ? 0.6 : 1;
    const snippetOnly = s?.status === "snippet" ? 0.85 : 1;
    const score = (0.5 * lexN + 0.2 * cov + 0.1 * titleCov + 0.12 * prior + consensus + recency + boost) * short * snippetOnly;
    return { p, score, lexN, cov, prior, extra: consensus + recency + boost, short: short * snippetOnly };
  });

  let neuralUsed = false;
  if (opts.neural) {
    const k = Math.min(opts.neuralTopK ?? 40, base.length);
    const top = [...base].sort((a, b) => b.score - a.score).slice(0, k);
    try {
      const [qv, ...pv] = await opts.neural.embed([query, ...top.map((t) => t.p.text.slice(0, 2000))]);
      const cross = await opts.neural.crossScore(query, top.map((t) => `${t.p.heading}\n${t.p.text}`.slice(0, 2000)));
      top.forEach((t, j) => {
        const sem = Math.max(0, cosine(qv!, pv[j]!));
        t.score = (0.45 * cross[j]! + 0.2 * sem + 0.15 * t.lexN + 0.1 * t.prior + t.extra) * t.short;
      });
      const topSet = new Set(top);
      for (const b of base) if (!topSet.has(b)) b.score *= 0.5;
      neuralUsed = true;
    } catch {
      neuralUsed = false;
    }
  }

  base.sort((a, b) => b.score - a.score);
  const kept: Array<{ p: Passage; sh: Set<string> }> = [];
  for (const b of base) {
    const sh = shingles(b.p.text);
    if (kept.some((k) => jaccard(k.sh, sh) > 0.7)) continue;
    b.p.score = Math.round(b.score * 1000) / 1000;
    kept.push({ p: b.p, sh });
  }
  return { ranked: kept.map((k) => k.p), neuralUsed };
}
