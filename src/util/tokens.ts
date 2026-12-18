/**
 * Token estimate without shipping a tokenizer. Close to BPE counts for English
 * prose and code: about 4 characters per token, with words and symbols counted
 * so short dense text is not undercounted.
 */
export function countTokens(text: string): number {
  if (!text) return 0;
  const chars = text.length;
  const words = text.match(/[\p{L}\p{N}_]+/gu)?.length ?? 0;
  const symbols = text.match(/[^\s\p{L}\p{N}_]/gu)?.length ?? 0;
  return Math.max(1, Math.round(Math.max(chars / 4, words * 1.25 + symbols * 0.5)));
}

/** Cut text to roughly `tokens` tokens at a word boundary. */
export function truncateToTokens(text: string, tokens: number): string {
  if (countTokens(text) <= tokens) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (countTokens(text.slice(0, mid)) <= tokens) lo = mid;
    else hi = mid - 1;
  }
  const cut = text.slice(0, lo);
  const sp = cut.lastIndexOf(" ");
  return (sp > lo * 0.8 ? cut.slice(0, sp) : cut).trimEnd() + " …";
}
