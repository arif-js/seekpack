export type SourceKind = "web" | "news" | "code" | "docs" | "papers" | "qa" | "wiki" | "packages" | "local";
export type Mode = "quick" | "balanced" | "deep";
export type TimeRange = "day" | "week" | "month" | "year";

export interface SearchQuery {
  query: string;
  limit: number;
  includeDomains?: string[];
  excludeDomains?: string[];
  timeRange?: TimeRange;
  lang?: string;
  region?: string;
  kind: SourceKind;
}

/** One hit from one backend, before fusion. */
export interface Hit {
  url: string;
  title: string;
  snippet?: string;
  published?: string;
  engine: string;
  rank: number;
  /** Text the backend already gave us (some APIs return page content). */
  content?: string;
}

export interface BackendReport {
  name: string;
  ok: boolean;
  results: number;
  ms: number;
  error?: string;
  skipped?: string;
}

export interface Backend {
  name: string;
  kinds: SourceKind[];
  /** Why the backend can't run right now, or undefined when it can. */
  unavailable(): string | undefined;
  search(q: SearchQuery, signal: AbortSignal): Promise<Hit[]>;
}

export interface Source {
  id: string;
  url: string;
  title: string;
  site: string;
  published?: string;
  fetchedAt?: string;
  engines: string[];
  snippet?: string;
  fusedScore: number;
  status: "fetched" | "cached" | "snippet" | "failed" | "blocked";
  error?: string;
}

export interface Passage {
  id: string;
  sourceId: string;
  index: number;
  heading: string;
  text: string;
  start: number;
  end: number;
  tokens: number;
  score: number;
  warning?: string;
}

export interface PageDoc {
  id: string;
  url: string;
  finalUrl: string;
  title: string;
  site: string;
  published?: string;
  byline?: string;
  fetchedAt: string;
  markdown: string;
  contentType: string;
  /** HTTP validators from the response, used to ask the site whether the page changed. Not stored in the page row. */
  validators?: { url: string; etag?: string; lastModified?: string };
}

export interface EvidencePack {
  query: string | string[];
  mode: Mode;
  budget_tokens: number;
  used_tokens: number;
  answer?: import("./answer.js").ShortAnswer;
  passages: Array<Omit<Passage, "start" | "end"> & { range: [number, number] }>;
  sources: Source[];
  omitted: Array<{ id: string; tokens: number; score: number }>;
  backends: BackendReport[];
  notes: string[];
  took_ms: number;
}

/** Reports progress of a long call: steps done, total when known, and a short message. */
export type Progress = (done: number, total: number | undefined, message: string) => void;
