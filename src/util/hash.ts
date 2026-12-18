import { createHash } from "node:crypto";

/** Short, stable id for a canonical URL. Same URL, same id, every run. */
export function urlId(url: string): string {
  const h = createHash("sha256").update(url).digest();
  return h.readUIntBE(0, 5).toString(36).padStart(6, "0").slice(0, 7);
}

export function keyOf(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
}
