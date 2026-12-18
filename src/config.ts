import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Mode } from "./types.js";

export interface Profile {
  /** Domains to rank higher, e.g. ["developer.mozilla.org", "docs.python.org"]. */
  boost?: string[];
  /** Domains never to return. */
  block?: string[];
  /** Default sources for searches that name none. */
  sources?: string[];
}

export interface Config {
  home: string;
  userAgent: string;
  searxngUrl?: string;
  keys: { brave?: string; tavily?: string; exa?: string; github?: string; jina?: string; serper?: string };
  /** Backends to leave out, by name. */
  disable: string[];
  defaultBudget: number;
  defaultMode: Mode;
  /** "auto" uses local neural models when @huggingface/transformers is installed. */
  rerank: "auto" | "neural" | "lexical";
  respectRobots: boolean;
  /** "auto" renders script only pages in headless Chromium when playwright is installed. */
  browser: "auto" | "off";
  /** Fetch a site's markdown copy of a page when the site publishes llms.txt. */
  preferMarkdown: boolean;
  allowPrivateNetwork: boolean;
  /** Folders searched by the "local" source. */
  localPaths: string[];
  /** Also index source code files in those folders, not only documents. */
  localCode: boolean;
  /** How often serve rechecks watched pages, like 30m or 6h. Unset means never. */
  watchEvery?: string;
  /** URL that gets a JSON POST when a scheduled watch check finds a change. */
  watchWebhook?: string;
  timeoutMs: number;
  maxPageBytes: number;
  perHostConcurrency: number;
  perHostDelayMs: number;
  cacheTtl: { searchSeconds: number; pageSeconds: number };
  profile: string;
  profiles: Record<string, Profile>;
}

const DEFAULT_PROFILES: Record<string, Profile> = {
  default: { block: [] },
  dev: {
    boost: [
      "github.com", "stackoverflow.com", "developer.mozilla.org", "docs.python.org", "nodejs.org",
      "typescriptlang.org", "go.dev", "doc.rust-lang.org", "learn.microsoft.com", "postgresql.org",
    ],
    sources: ["web", "code", "qa"],
  },
  research: { boost: ["arxiv.org", "wikipedia.org", "nature.com", "acm.org", "nih.gov"], sources: ["web", "wiki", "papers"] },
  news: { sources: ["news", "web"] },
};

export function seekpackHome(): string {
  return process.env.SEEKPACK_HOME || join(homedir(), ".seekpack");
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const home = overrides.home ?? seekpackHome();
  let file: Partial<Config> & { keys?: Config["keys"] } = {};
  const path = join(home, "config.json");
  if (existsSync(path)) {
    try {
      file = JSON.parse(readFileSync(path, "utf8"));
    } catch (e) {
      throw new Error(`Can't read ${path}: ${(e as Error).message}`);
    }
  }
  const env = process.env;
  const cfg: Config = {
    home,
    userAgent: env.SEEKPACK_USER_AGENT || file.userAgent || "seekpack/0.3 (+https://github.com/arif-js/seekpack)",
    searxngUrl: env.SEEKPACK_SEARXNG_URL || env.SEARXNG_URL || file.searxngUrl,
    keys: {
      brave: env.BRAVE_API_KEY || file.keys?.brave,
      tavily: env.TAVILY_API_KEY || file.keys?.tavily,
      exa: env.EXA_API_KEY || file.keys?.exa,
      github: env.GITHUB_TOKEN || file.keys?.github,
      jina: env.JINA_API_KEY || file.keys?.jina,
      serper: env.SERPER_API_KEY || file.keys?.serper,
    },
    disable: (env.SEEKPACK_DISABLE?.split(",").map((s) => s.trim()).filter(Boolean)) ?? file.disable ?? [],
    defaultBudget: Number(env.SEEKPACK_BUDGET) || file.defaultBudget || 2000,
    defaultMode: (env.SEEKPACK_MODE as Mode) || file.defaultMode || "balanced",
    rerank: (env.SEEKPACK_RERANK as Config["rerank"]) || file.rerank || "auto",
    respectRobots: file.respectRobots ?? true,
    browser: (env.SEEKPACK_BROWSER as Config["browser"]) || file.browser || "auto",
    preferMarkdown: file.preferMarkdown ?? true,
    allowPrivateNetwork: env.SEEKPACK_ALLOW_PRIVATE === "1" || file.allowPrivateNetwork || false,
    localPaths: env.SEEKPACK_LOCAL_PATHS?.split(/[,;]/).map((s) => s.trim()).filter(Boolean) ?? file.localPaths ?? [],
    localCode: env.SEEKPACK_LOCAL_CODE === "1" || file.localCode || false,
    watchEvery: env.SEEKPACK_WATCH_EVERY || file.watchEvery || undefined,
    watchWebhook: env.SEEKPACK_WATCH_WEBHOOK || file.watchWebhook || undefined,
    timeoutMs: file.timeoutMs ?? 12000,
    maxPageBytes: file.maxPageBytes ?? 5_000_000,
    perHostConcurrency: file.perHostConcurrency ?? 2,
    perHostDelayMs: file.perHostDelayMs ?? 500,
    cacheTtl: { searchSeconds: 3600, pageSeconds: 86400, ...(file.cacheTtl ?? {}) },
    profile: env.SEEKPACK_PROFILE || file.profile || "default",
    profiles: { ...DEFAULT_PROFILES, ...(file.profiles ?? {}) },
    ...overrides,
  };
  if (cfg.searxngUrl) cfg.searxngUrl = cfg.searxngUrl.replace(/\/+$/, "");
  return cfg;
}

export function ensureHome(cfg: Config): void {
  if (!existsSync(cfg.home)) mkdirSync(cfg.home, { recursive: true });
}

export function activeProfile(cfg: Config, name?: string): Profile {
  return cfg.profiles[name ?? cfg.profile] ?? cfg.profiles.default ?? {};
}
