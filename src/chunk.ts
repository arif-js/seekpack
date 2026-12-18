import type { Passage } from "./types.js";
import { countTokens } from "./util/tokens.js";

interface Block {
  text: string;
  start: number;
  end: number;
  heading: string;
  atomic: boolean;
}

/** Split markdown into blocks: fenced code, tables, lists and paragraphs, each tagged with its heading path. */
export function toBlocks(md: string): Block[] {
  const lines = md.split("\n");
  const offs: number[] = [];
  let pos = 0;
  for (const l of lines) {
    offs.push(pos);
    pos += l.length + 1;
  }
  const stack: string[] = [];
  const blocks: Block[] = [];
  let i = 0;
  const headingPath = () => stack.filter(Boolean).join(" > ");
  const push = (from: number, to: number, atomic: boolean) => {
    const text = lines.slice(from, to).join("\n").trim();
    if (!text) return;
    blocks.push({ text, start: offs[from]!, end: offs[to - 1]! + lines[to - 1]!.length, heading: headingPath(), atomic });
  };
  while (i < lines.length) {
    const line = lines[i]!;
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) {
      const level = h[1]!.length;
      stack.length = level - 1;
      stack[level - 1] = h[2]!.replace(/[*_`]/g, "").trim();
      i++;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      let j = i + 1;
      while (j < lines.length && !lines[j]!.trimStart().startsWith(fence[1]!)) j++;
      push(i, Math.min(j + 1, lines.length), true);
      i = j + 1;
      continue;
    }
    if (/^\s*\|/.test(line)) {
      let j = i;
      while (j < lines.length && /^\s*\|/.test(lines[j]!)) j++;
      push(i, j, true);
      i = j;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j]!.trim() && !/^(#{1,6})\s/.test(lines[j]!) && !/^\s*(`{3,}|~{3,})/.test(lines[j]!) && !/^\s*\|/.test(lines[j]!)) j++;
    push(i, j, false);
    i = j;
  }
  return blocks;
}

function splitLarge(b: Block, max: number): Block[] {
  const parts = b.atomic ? b.text.split("\n") : b.text.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[])/);
  const out: Block[] = [];
  let cur = "";
  let start = b.start;
  const joiner = b.atomic ? "\n" : " ";
  for (const p of parts) {
    const next = cur ? cur + joiner + p : p;
    if (cur && countTokens(next) > max) {
      out.push({ ...b, text: cur, start, end: start + cur.length });
      start = start + cur.length + 1;
      cur = p;
    } else cur = next;
  }
  if (cur) out.push({ ...b, text: cur, start, end: b.end });
  if (b.atomic && out.length > 1) {
    const fenceLine = b.text.split("\n")[0]!;
    if (/^\s*(`{3,}|~{3,})/.test(fenceLine)) {
      const fence = fenceLine.trim().match(/^(`{3,}|~{3,})/)![1]!;
      return out.map((o, k) => ({
        ...o,
        text: (k === 0 ? "" : fenceLine + "\n") + o.text + (k === out.length - 1 ? "" : "\n" + fence),
      }));
    }
  }
  return out;
}

/** Group blocks into passages of about `target` tokens, never past `max`, keeping one heading per passage. */
export function chunk(pageId: string, md: string, target = 380, max = 650): Passage[] {
  const blocks = toBlocks(md).flatMap((b) => (countTokens(b.text) > max ? splitLarge(b, max) : [b]));
  const out: Passage[] = [];
  let cur: Block[] = [];
  const flush = () => {
    if (!cur.length) return;
    const text = cur
      .map((b, k) => {
        if (k === 0 || b.heading === cur[k - 1]!.heading || !b.heading) return b.text;
        const last = b.heading.split(" > ").pop();
        return `**${last}**\n\n${b.text}`;
      })
      .join("\n\n");
    out.push({
      id: `${pageId}.${out.length}`,
      sourceId: pageId,
      index: out.length,
      heading: cur[0]!.heading,
      text,
      start: cur[0]!.start,
      end: cur[cur.length - 1]!.end,
      tokens: countTokens(text),
      score: 0,
    });
    cur = [];
  };
  for (const b of blocks) {
    if (!cur.length) {
      cur.push(b);
      continue;
    }
    const curTokens = countTokens(cur.map((x) => x.text).join("\n\n"));
    const sameSection = b.heading === cur[0]!.heading;
    const tiny = curTokens < 80;
    if ((sameSection || tiny) && curTokens + countTokens(b.text) <= target) {
      cur.push(b);
    } else {
      flush();
      cur.push(b);
    }
  }
  flush();
  return out;
}
