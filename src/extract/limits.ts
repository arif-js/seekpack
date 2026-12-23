import { Parser } from "htmlparser2";

/**
 * Bounds on untrusted markup. The DOM, Readability and Turndown steps cost depth times size, so a
 * small hostile page could hang the process. Real pages stay far below these.
 */
export const HTML_LIMITS = { maxDepth: 256, maxElements: 300_000, maxListOrQuoteDepth: 32 } as const;

/** Lists and quotes prefix every line once per level, so they get a tighter limit. */
const PREFIXED = new Set(["blockquote", "ul", "ol"]);

export class HtmlLimitError extends Error {
  constructor(what: string) {
    super(`page skipped: ${what}`);
    this.name = "HtmlLimitError";
  }
}

/**
 * Throws HtmlLimitError when markup exceeds HTML_LIMITS. Runs before linkedom builds a DOM, on the
 * same tokenizer with the same options, so both agree on what is nested.
 */
export function assertHtmlLimits(html: string): void {
  let depth = 0;
  let elements = 0;
  let prefixed = 0;
  const parser = new Parser(
    {
      onopentagname(name) {
        if (++elements > HTML_LIMITS.maxElements) throw new HtmlLimitError(`more than ${HTML_LIMITS.maxElements} HTML elements`);
        if (++depth > HTML_LIMITS.maxDepth) throw new HtmlLimitError(`HTML nested more than ${HTML_LIMITS.maxDepth} levels deep`);
        if (PREFIXED.has(name) && ++prefixed > HTML_LIMITS.maxListOrQuoteDepth) {
          throw new HtmlLimitError(`lists or quotes nested more than ${HTML_LIMITS.maxListOrQuoteDepth} levels deep`);
        }
      },
      onclosetag(name) {
        depth--;
        if (PREFIXED.has(name)) prefixed--;
      },
    },
    { lowerCaseAttributeNames: false, decodeEntities: true, xmlMode: false }
  );
  parser.write(html);
  parser.end();
}

/** Shortens whitespace runs far longer than any real indent; several regexes are quadratic in their length. */
export function capWhitespace(text: string): string {
  return text.replace(/\s{400,}/g, (run) => run.slice(0, 200));
}
