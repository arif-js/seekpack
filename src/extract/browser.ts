import { assertPublicUrl } from "../net/guard.js";

type Browser = { newContext(o: Record<string, unknown>): Promise<any>; close(): Promise<void> };

let launching: Promise<Browser | null> | undefined;
let lastError: string | undefined;

/** Whether a headless browser can be used: playwright or playwright-core installed with Chromium. */
export async function browserInstalled(): Promise<boolean> {
  for (const name of ["playwright", "playwright-core"]) {
    try {
      await import(name);
      return true;
    } catch {
      /* try next */
    }
  }
  return false;
}

export function browserError(): string | undefined {
  return lastError;
}

async function launch(): Promise<Browser | null> {
  for (const name of ["playwright", "playwright-core"]) {
    try {
      const mod: any = await import(name);
      const chromium = mod.chromium ?? mod.default?.chromium;
      const b = await chromium.launch({ headless: true });
      process.once("exit", () => void b.close().catch(() => {}));
      return b;
    } catch (e) {
      lastError = `${name}: ${(e as Error).message.split("\n")[0]}`;
    }
  }
  return null;
}

export interface RenderOptions {
  userAgent: string;
  allowPrivate: boolean;
  viaProxy: boolean;
  timeoutMs: number;
}

/**
 * Render a page in headless Chromium and return its HTML. Every request the page makes
 * passes the same private network check as normal fetches, and images, media and fonts are skipped.
 */
export async function renderHtml(url: string, o: RenderOptions): Promise<string | null> {
  launching ??= launch();
  const browser = await launching;
  if (!browser) return null;
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const ctx = await browser.newContext({ userAgent: o.userAgent, javaScriptEnabled: true, ...(proxy ? { proxy: { server: proxy } } : {}) });
  try {
    const page = await ctx.newPage();
    await page.route("**/*", async (route: any) => {
      const req = route.request();
      if (["image", "media", "font"].includes(req.resourceType())) return route.abort();
      try {
        await assertPublicUrl(req.url(), { allowPrivate: o.allowPrivate, viaProxy: o.viaProxy });
        return route.continue();
      } catch {
        return route.abort();
      }
    });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: o.timeoutMs });
    await page.waitForLoadState("networkidle", { timeout: Math.min(5000, o.timeoutMs) }).catch(() => {});
    return (await page.content()) as string;
  } finally {
    await ctx.close().catch(() => {});
  }
}
