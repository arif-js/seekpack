import { coverage } from "./rank/bm25.js";
import type { Passage } from "./types.js";
import { tokenize } from "./util/text.js";

export interface ShortAnswer {
  text: string;
  passage_id: string;
  source_id: string;
  citation: number;
  agreeing_sources: number;
  confidence: "high" | "medium" | "low";
}

const WANTS_FIGURE = /\b(how (many|much|long|old|big|fast)|what (port|version|year|size|percentage|number)|when|which year|default)\b/i;
const NUM = /\d[\d,.]*/;

export function splitSentences(text: string): string[] {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\|.*\|$/gm, " ")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^[-*>#\s]+/, "").trim())
    .filter((s) => s.length >= 20 && s.length <= 420 && !/\?$/.test(s));
}

function keyFacts(s: string): string[] {
  return [...new Set([...(s.match(/\d[\d,.]*\d|\d/g) ?? []), ...tokenize(s).filter((w) => w.length > 5)])];
}

/**
 * Picks the one sentence among the top passages that best answers the query, so an agent can
 * read the answer first and the evidence after. Extractive only: the sentence is quoted as it
 * stands, with its citation. Returns nothing when no sentence covers enough of the query.
 */
export function shortAnswer(query: string, chosen: Passage[], citationOf: (sourceId: string) => number): ShortAnswer | undefined {
  if (!chosen.length) return undefined;
  const top = [...chosen].sort((a, b) => b.score - a.score).slice(0, 5);
  const maxScore = Math.max(...top.map((p) => p.score), 1e-9);
  const figure = WANTS_FIGURE.test(query);
  let best: { s: string; p: Passage; v: number; c: number } | undefined;
  for (const p of top) {
    for (const s of splitSentences(p.text)) {
      const c = coverage(query, s);
      if (c < 0.34) continue;
      let v = c * 0.65 + (p.score / maxScore) * 0.35;
      if (figure && NUM.test(s)) v += 0.15;
      if (s.length > 260) v -= 0.1;
      if (!best || v > best.v) best = { s, p, v, c };
    }
  }
  if (!best || best.c < 0.4) return undefined;
  const facts = keyFacts(best.s);
  const agreeing = new Set<string>();
  for (const p of chosen) {
    if (p.sourceId === best.p.sourceId) continue;
    const t = new Set(keyFacts(p.text));
    const shared = facts.filter((f) => t.has(f)).length;
    if (facts.length && shared / facts.length >= 0.5) agreeing.add(p.sourceId);
  }
  const confidence = best.c >= 0.75 && agreeing.size >= 1 ? "high" : best.c >= 0.55 ? "medium" : "low";
  return {
    text: best.s,
    passage_id: best.p.id,
    source_id: best.p.sourceId,
    citation: citationOf(best.p.sourceId),
    agreeing_sources: agreeing.size,
    confidence,
  };
}

export function renderAnswer(a: ShortAnswer): string {
  const agree = a.agreeing_sources ? `, ${a.agreeing_sources} other source${a.agreeing_sources > 1 ? "s agree" : " agrees"}` : "";
  return `**Short answer** (${a.confidence} confidence${agree}): ${a.text} [${a.citation}] (${a.passage_id})`;
}
