import type { Seekpack } from "./engine.js";
import type { WatchChange } from "./watch.js";

/** Parses an interval like 90s, 30m, 6h or 1d into milliseconds. */
export function parseEvery(s: string): number {
  const m = s.trim().match(/^(\d+(?:\.\d+)?)\s*(s|m|h|d)?$/i);
  if (!m) throw new Error(`can't read the interval "${s}". Use a number with s, m, h or d, like 30m or 6h`);
  const n = Number(m[1]) * { s: 1e3, m: 60e3, h: 3600e3, d: 86400e3 }[(m[2] ?? "m").toLowerCase() as "s" | "m" | "h" | "d"];
  if (n < 60e3) throw new Error("the shortest interval is 1 minute");
  return n;
}

export interface WatchRun {
  at: string;
  checked: number;
  changed: WatchChange[];
  markdown: string;
  webhook?: { ok: boolean; status?: number; error?: string };
}

/** Rechecks every watched page once; posts to the webhook when something changed. */
export async function runWatchOnce(sp: Seekpack, webhook?: string): Promise<WatchRun> {
  const r = await sp.watch({ budget_tokens: 6000 });
  const all = ((r.data as { changes?: WatchChange[] }).changes ?? []) as WatchChange[];
  const changed = all.filter((c) => c.status === "changed");
  const run: WatchRun = { at: new Date().toISOString(), checked: all.length, changed, markdown: r.markdown };
  if (webhook && changed.length) {
    try {
      const res = await fetch(webhook, {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": sp.cfg.userAgent },
        body: JSON.stringify({ source: "seekpack", at: run.at, changed, markdown: r.markdown }),
        signal: AbortSignal.timeout(15000),
      });
      run.webhook = { ok: res.ok, status: res.status };
    } catch (e) {
      run.webhook = { ok: false, error: (e as Error).message };
    }
  }
  return run;
}

/** Runs runWatchOnce on a timer. The first run starts right away. Returns a function that stops it. */
export function startWatchLoop(sp: Seekpack, everyMs: number, opts: { webhook?: string; onRun?: (r: WatchRun) => void; onError?: (e: Error) => void } = {}): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const tick = async () => {
    if (stopped) return;
    try {
      opts.onRun?.(await runWatchOnce(sp, opts.webhook));
    } catch (e) {
      opts.onError?.(e as Error);
    }
    if (!stopped) timer = setTimeout(tick, everyMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
