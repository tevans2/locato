import { logEvent } from "./events";
import type { AdminService } from "./AdminService";
import type { AnalyticsService } from "../analytics/AnalyticsService";
import type { AuthUser } from "../auth/types";
import { clientIp } from "../clientIp";
import { mintPromoToken, type PromoConfig } from "./promoToken";
import { jettoAdminLink, type JettoConfig } from "./jettoLink";

export interface AdminRouteContext {
  readonly service: AdminService;
  // Host/process snapshot (uptime, memory, database, pools). Supplied by the Bun entrypoint.
  readonly system?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
  // First-party visitor analytics (retention, sources, games) behind the Growth view.
  readonly analytics?: AnalyticsService;
  // The promo service (separate Worker): the admin gets short-lived tokens to call it from the browser.
  readonly promo?: PromoConfig | null;
  // Jetto (separate static site): the admin gets a signed link to its analytics page.
  readonly jetto?: JettoConfig | null;
}

function json(data: unknown, status = 200): Response {
  // Admin payloads carry emails and moderation state, so keep them out of every cache.
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

function ip(request: Request): string {
  return clientIp(request);
}

function intParam(url: URL, name: string): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body !== null && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return null;
  }
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Routes for an already-authorized admin request. The admin check lives in handleAuthRequest,
// which only delegates here once the caller's session belongs to an admin (`actor`).
export async function handleAdminRoutes(request: Request, url: URL, context: AdminRouteContext, actor: AuthUser): Promise<Response> {
  const { pathname } = url;
  const { method } = request;
  const { service } = context;
  // Every admin action records which admin took it.
  const audit = (action: string, details: Record<string, unknown>) => logEvent("info", action, { ip: ip(request), adminId: actor.id, adminName: actor.displayName, ...details });

  if (pathname === "/api/admin/session" && method === "GET") {
    return json({ user: { id: actor.id, email: actor.email, displayName: actor.displayName, avatarEmoji: actor.avatarEmoji }, access: service.adminAccess(actor) });
  }

  if (pathname === "/api/admin/overview" && method === "GET") return json(service.overview());

  if (pathname === "/api/admin/growth" && method === "GET") {
    if (!context.analytics) return json({ error: "Analytics is not configured." }, 404);
    return json(context.analytics.report(intParam(url, "days")));
  }

  if (pathname === "/api/admin/promo-token" && method === "POST") {
    if (!context.promo) return json({ error: "The promo service isn't configured (set PROMO_API_URL and PROMO_ADMIN_SECRET)." }, 404);
    const minted = mintPromoToken(context.promo.secret, actor);
    return json({ token: minted.token, expiresAt: minted.expiresAt, apiUrl: context.promo.apiUrl });
  }

  if (pathname === "/api/admin/jetto-link" && method === "POST") {
    if (!context.jetto) return json({ error: "Jetto's admin isn't configured (set JETTO_ADMIN_SECRET)." }, 404);
    audit("admin.jetto.open", {});
    return json(jettoAdminLink(context.jetto, actor));
  }

  if (pathname === "/api/admin/system" && method === "GET") return json(context.system ? await context.system() : {});

  if (pathname === "/api/admin/events" && method === "GET") {
    return json({
      events: service.events({
        level: url.searchParams.get("level"),
        action: url.searchParams.get("action"),
        ip: url.searchParams.get("ip"),
        userId: url.searchParams.get("userId"),
        before: intParam(url, "before"),
        limit: intParam(url, "limit"),
      }),
    });
  }

  if (pathname === "/api/admin/ip-countries" && method === "GET") return json({ countries: service.ipCountries(url.searchParams.get("ips")) });

  // --- Users ---
  if (pathname === "/api/admin/users" && method === "GET") {
    return json(service.listUsers({ q: url.searchParams.get("q") ?? undefined, limit: intParam(url, "limit"), offset: intParam(url, "offset") }));
  }

  const userMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (userMatch) {
    const id = decodeURIComponent(userMatch[1]!);
    if (method === "GET") {
      const detail = service.getUserDetail(id);
      return detail ? json(detail) : json({ error: "User not found." }, 404);
    }
    if (method === "PATCH") {
      const body = await readJsonBody(request);
      if (!body) return json({ error: "Invalid request body." }, 400);
      const result = service.updateUser(id, body);
      if (!result.ok) return json({ error: result.error }, result.status);
      audit("admin.user.update", { targetUserId: id, displayName: body.displayName ?? null, clearAvatar: body.clearAvatar === true });
      return json({ user: result.value });
    }
    if (method === "DELETE") {
      const deleted = service.deleteUser(id);
      audit("admin.user.delete", { targetUserId: id, deleted });
      return deleted ? json({ ok: true, deleted: id }) : json({ error: "User not found." }, 404);
    }
  }

  const adminMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/admin$/);
  if (adminMatch && method === "PUT") {
    const id = decodeURIComponent(adminMatch[1]!);
    const body = await readJsonBody(request);
    if (!body) return json({ error: "Invalid request body." }, 400);
    const result = service.setAdmin(actor.id, id, body.admin);
    if (!result.ok) return json({ error: result.error }, result.status);
    audit(body.admin === true ? "admin.user.grant_admin" : "admin.user.revoke_admin", { targetUserId: id });
    return json({ admin: result.value });
  }

  const banMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/ban$/);
  if (banMatch && (method === "PUT" || method === "DELETE")) {
    const id = decodeURIComponent(banMatch[1]!);
    if (method === "DELETE") {
      const result = service.unbanUser(id);
      if (!result.ok) return json({ error: result.error }, result.status);
      audit("admin.user.unban", { targetUserId: id });
      return json({ ban: null });
    }
    const body = await readJsonBody(request);
    if (!body) return json({ error: "Invalid request body." }, 400);
    const result = service.banUser(actor.id, id, body.reason);
    if (!result.ok) return json({ error: result.error }, result.status);
    audit("admin.user.ban", { targetUserId: id, reason: result.value.reason });
    return json({ ban: result.value });
  }

  // --- Bans ---
  if (pathname === "/api/admin/bans" && method === "GET") return json(service.listBans());

  if (pathname === "/api/admin/bans/ips" && method === "POST") {
    const body = await readJsonBody(request);
    if (!body) return json({ error: "Invalid request body." }, 400);
    const result = service.banIp(actor.id, ip(request), body);
    if (!result.ok) return json({ error: result.error }, result.status);
    audit("admin.ip.ban", { bannedIp: result.value.ip, reason: result.value.reason, expiresAt: result.value.expiresAt });
    return json({ ban: result.value });
  }

  const ipBanMatch = pathname.match(/^\/api\/admin\/bans\/ips\/([^/]+)$/);
  if (ipBanMatch && method === "DELETE") {
    const bannedIp = decodeURIComponent(ipBanMatch[1]!);
    const removed = service.unbanIp(bannedIp);
    audit("admin.ip.unban", { bannedIp, removed });
    return removed ? json({ ok: true }) : json({ error: "That address isn't banned." }, 404);
  }

  const sessionsMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/sessions$/);
  if (sessionsMatch && method === "DELETE") {
    const id = decodeURIComponent(sessionsMatch[1]!);
    const revoked = service.revokeUserSessions(id);
    audit("admin.user.logout", { targetUserId: id, revoked });
    return json({ ok: true, revoked });
  }

  const statsMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/stats$/);
  if (statsMatch && method === "DELETE") {
    const id = decodeURIComponent(statsMatch[1]!);
    const reset = service.resetUserStats(id);
    audit("admin.user.reset_stats", { targetUserId: id, reset });
    return reset ? json({ ok: true }) : json({ error: "User not found." }, 404);
  }

  // --- Run audit ---
  if (pathname === "/api/admin/runs" && method === "GET") return json({ runs: service.flaggedRuns(intParam(url, "limit")) });

  // --- Leaderboards ---
  if (pathname === "/api/admin/leaderboards/meta" && method === "GET") return json(service.leaderboardMeta());

  if (pathname === "/api/admin/leaderboards" && method === "GET") {
    const result = service.leaderboard({ mode: url.searchParams.get("mode"), variant: url.searchParams.get("variant") ?? "", limit: intParam(url, "limit") });
    return result.ok ? json({ metric: result.value.metric, entries: result.value.entries }) : json({ error: result.error }, result.status);
  }

  const bestTimeMatch = pathname.match(/^\/api\/admin\/leaderboards\/([^/]+)$/);
  if (bestTimeMatch && method === "DELETE") {
    const userId = decodeURIComponent(bestTimeMatch[1]!);
    const mode = url.searchParams.get("mode") ?? "";
    const variant = url.searchParams.get("variant") ?? "";
    const removed = service.removeBoardEntry(userId, mode, variant);
    audit("admin.leaderboard.delete", { targetUserId: userId, mode, variant, deleted: removed !== null, removed: removed?.removed ?? null, revertedTo: removed?.revertedTo?.value ?? null });
    return removed ? json({ ok: true, removed: removed.removed, revertedTo: removed.revertedTo }) : json({ error: "Leaderboard entry not found." }, 404);
  }

  if (pathname === "/api/admin/daily" && method === "GET") {
    const date = url.searchParams.get("date") ?? "";
    if (!DATE_PATTERN.test(date)) return json({ error: "Invalid daily challenge date." }, 400);
    return json({ entries: service.daily(date) });
  }

  const dailyVisibility = pathname.match(/^\/api\/admin\/daily\/([^/]+)\/(\d{4}-\d{2}-\d{2})\/visibility$/);
  if (dailyVisibility && method === "PUT") {
    const body = await readJsonBody(request);
    if (!body || typeof body.hidden !== "boolean") return json({ error: "Send { hidden: true | false }." }, 400);
    const userId = decodeURIComponent(dailyVisibility[1]!);
    const date = dailyVisibility[2]!;
    const changed = service.setDailyHidden(userId, date, body.hidden);
    audit(body.hidden ? "admin.daily.hide" : "admin.daily.show", { targetUserId: userId, date, changed });
    return changed ? json({ ok: true }) : json({ error: "Daily result not found." }, 404);
  }

  const dailyMatch = pathname.match(/^\/api\/admin\/daily\/([^/]+)\/(\d{4}-\d{2}-\d{2})$/);
  if (dailyMatch && method === "DELETE") {
    const userId = decodeURIComponent(dailyMatch[1]!);
    const date = dailyMatch[2]!;
    const deleted = service.deleteDailyResult(userId, date);
    audit("admin.daily.delete", { targetUserId: userId, date, deleted });
    return deleted ? json({ ok: true }) : json({ error: "Daily result not found." }, 404);
  }

  // --- Live state ---
  if (pathname === "/api/admin/rooms" && method === "GET") return json({ rooms: service.rooms(), online: service.onlineUsers() });

  const roomMatch = pathname.match(/^\/api\/admin\/rooms\/([^/]+)$/);
  if (roomMatch && method === "DELETE") {
    const code = decodeURIComponent(roomMatch[1]!);
    const closed = service.closeRoom(code);
    audit("admin.room.close", { roomCode: code, closed });
    return closed ? json({ ok: true }) : json({ error: "Room not found." }, 404);
  }

  return json({ error: "Unknown admin route." }, 404);
}
