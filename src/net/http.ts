import { EnvHttpProxyAgent, setGlobalDispatcher } from "undici";
import type { Config } from "../config.js";
import { assertPublicUrl, BlockedUrlError } from "./guard.js";
import { isAllowed, parseRobots, type RobotsRules } from "./robots.js";

const proxyEnv = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
let proxyInstalled = false;
function installProxy(): void {
  if (proxyInstalled || !proxyEnv) return;
  setGlobalDispatcher(new EnvHttpProxyAgent());
  proxyInstalled = true;
}

export class HttpError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = "HttpError";
  }
}

export class RobotsDeniedError extends Error {
  constructor(url: string) {
    super(`robots.txt asks crawlers not to fetch ${url}`);
    this.name = "RobotsDeniedError";
  }
}

export interface Response {
  url: string;
  status: number;
  contentType: string;
  headers: Headers;
  body: Buffer;
  text(): string;
  json<T = unknown>(): T;
}

export interface RequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  accept?: string;
  signal?: AbortSignal;
  maxBytes?: number;
  /** API endpoints skip robots.txt; page fetches respect it. */
  checkRobots?: boolean;
  timeoutMs?: number;
  /** Allow private-network access for a trusted configured backend. */
  allowPrivate?: boolean;
}

type Fetch = typeof globalThis.fetch;

export class Http {
  private hosts = new Map<string, { active: number; last: number; waiters: Array<() => void> }>();
  private robots = new Map<string, Promise<RobotsRules | null>>();
  readonly viaProxy = Boolean(proxyEnv);

  constructor(private cfg: Config, private fetchImpl: Fetch = globalThis.fetch) {
    if (fetchImpl === globalThis.fetch) installProxy();
  }

  async request(url: string, opts: RequestOptions = {}): Promise<Response> {
    let current = url;
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? this.cfg.timeoutMs);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    for (let hop = 0; hop <= 5; hop++) {
      const u = await assertPublicUrl(current, { allowPrivate: opts.allowPrivate ?? this.cfg.allowPrivateNetwork, viaProxy: this.viaProxy });
      if (opts.checkRobots && this.cfg.respectRobots && !(await this.robotsAllow(u, signal))) throw new RobotsDeniedError(current);
      const res = await this.withHostSlot(u.host, () =>
        this.fetchImpl(u, {
          method: opts.method ?? "GET",
          headers: {
            "user-agent": this.cfg.userAgent,
            accept: opts.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf;q=0.8,*/*;q=0.5",
            "accept-language": "en;q=0.9,*;q=0.5",
            ...opts.headers,
          },
          body: opts.body,
          redirect: "manual",
          signal,
        })
      ).catch((e: Error & { cause?: Error }) => {
        if (e.name === "AbortError" || e.name === "TimeoutError") throw new HttpError(`Timed out fetching ${u.host}`);
        throw new HttpError(`Could not reach ${u.host}: ${e.cause?.message ?? e.message}`);
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        current = new URL(res.headers.get("location")!, u).toString();
        await res.body?.cancel().catch(() => {});
        continue;
      }
      const body = await readCapped(res, opts.maxBytes ?? this.cfg.maxPageBytes);
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      const out: Response = {
        url: current,
        status: res.status,
        contentType,
        headers: res.headers,
        body,
        text: () => decode(body, contentType),
        json: <T>() => JSON.parse(decode(body, contentType)) as T,
      };
      if (res.status >= 400) {
        const hint = res.status === 429 ? " (rate limited)" : res.status === 403 ? " (refused, often a bot wall)" : "";
        throw new HttpError(`HTTP ${res.status}${hint} from ${u.host}`, res.status);
      }
      return out;
    }
    throw new HttpError(`Too many redirects from ${url}`);
  }

  private async robotsAllow(u: URL, signal: AbortSignal): Promise<boolean> {
    const origin = u.origin;
    let p = this.robots.get(origin);
    if (!p) {
      p = this.request(origin + "/robots.txt", { accept: "text/plain", signal, maxBytes: 500_000, timeoutMs: 5000 })
        .then((r) => parseRobots(r.text()))
        .catch(() => null);
      this.robots.set(origin, p);
    }
    const rules = await p;
    return rules ? isAllowed(rules, u.pathname + u.search) : true;
  }

  private async withHostSlot<T>(host: string, fn: () => Promise<T>): Promise<T> {
    let s = this.hosts.get(host);
    if (!s) {
      s = { active: 0, last: 0, waiters: [] };
      this.hosts.set(host, s);
    }
    while (s.active >= this.cfg.perHostConcurrency) await new Promise<void>((r) => s!.waiters.push(r));
    s.active++;
    const wait = s.last + this.cfg.perHostDelayMs - Date.now();
    s.last = Math.max(Date.now(), s.last + this.cfg.perHostDelayMs);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await fn();
    } finally {
      s.active--;
      s.waiters.shift()?.();
    }
  }
}

async function readCapped(res: globalThis.Response, max: number): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      break;
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

function decode(body: Buffer, contentType: string): string {
  const cs = contentType.match(/charset=([\w-]+)/i)?.[1]?.toLowerCase();
  try {
    return new TextDecoder(cs || "utf-8").decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

export { BlockedUrlError };
