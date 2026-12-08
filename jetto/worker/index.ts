// Jetto's Worker. Static files (the game, /privacy, /admin) are served by Cloudflare straight from dist/;
// only /api/* reaches this code (`run_worker_first` in wrangler.jsonc):
//   POST /api/events        the game's anonymous analytics batches (src/analytics.ts) -> D1
//   GET  /api/admin/stats   the /admin report, for a Locato admin holding a token from Locato's admin dashboard
import { verifyAdminToken } from "./auth";
import type { D1Database } from "./db";
import { MAX_BODY_BYTES, parseBatch } from "./events";
import { buildReport, insertStatements } from "./stats";

export interface Env {
  readonly ASSETS: { fetch(request: Request): Promise<Response> };
  readonly DB?: D1Database | undefined;
  /** Shared with Locato's server (JETTO_ADMIN_SECRET there too). Set with `wrangler secret put`. */
  readonly JETTO_ADMIN_SECRET?: string | undefined;
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers },
  });

async function collect(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Use POST." }, 405, { allow: "POST" });
  // Browsers always send Origin on a POST; refuse other sites posting into our numbers.
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return json({ error: "Wrong origin." }, 403);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return json({ error: "Batch too large." }, 413);
  const parsed = parseBatch(await request.text(), Date.now());
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  if (!env.DB) return json({ error: "Analytics storage isn't configured." }, 503);
  await env.DB.batch(insertStatements(env.DB, parsed.rows));
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

async function stats(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Use GET." }, 405, { allow: "GET" });
  const admin = await verifyAdminToken(request.headers.get("authorization"), env.JETTO_ADMIN_SECRET);
  if (!admin) return json({ error: "Open this page from the Locato admin dashboard." }, 401, { "www-authenticate": "Bearer" });
  if (!env.DB) return json({ error: "Analytics storage isn't configured." }, 503);
  const days = Math.min(180, Math.max(1, Math.round(Number(url.searchParams.get("days") ?? 30)) || 30));
  return json({ viewer: admin.name, ...(await buildReport(env.DB, days)) });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/events") return await collect(request, env, url);
      if (url.pathname === "/api/admin/stats") return await stats(request, env, url);
      if (url.pathname.startsWith("/api/")) return json({ error: "Not found." }, 404);
    } catch (err) {
      console.error("jetto worker error", url.pathname, err);
      return json({ error: "Something went wrong." }, 500);
    }
    return env.ASSETS.fetch(request);
  },
};
