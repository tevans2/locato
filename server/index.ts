import { existsSync, statSync } from "node:fs";
import { adminContentSecurityPolicy, promoConfigFromEnv } from "./admin/promoToken";
import { jettoConfigFromEnv } from "./admin/jettoLink";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { indexCountries, rawCountries, validateCountries } from "../src/core/countries";
import { RoomManager, type MultiplayerConnection } from "./rooms/RoomManager";
import { AuthService, bunPasswordHasher, handleAuthRequest, ipBanResponse, readSessionToken, type AuthUser } from "./auth";
import { openDatabase, SqliteUserStore } from "./db/database";
import { SocialHub, type SocialConnection } from "./social/SocialHub";
import { StreetViewLocationPool } from "./streetview";
import { createMapTapRoundResponse, validateMapTapGuessResponse } from "./maptap";
import { AdminService } from "./admin/AdminService";
import { logEvent, setEventSink } from "./admin/events";
import { panoramaResolver } from "./ranked/panoramas";
import { buildFlyoverCountries, countryContainsPoint } from "../src/core/flyover";
import { projectWorldMapPosition } from "../src/core/map";
import { rankedWorld } from "./ranked/assets";
import { serveGameAsset } from "./ranked/GameAssets";
import { AnalyticsService } from "./analytics/AnalyticsService";
import { SqliteAnalyticsStore } from "./analytics/sqliteStore";
import { createIpCountryRecorder } from "./admin/ipCountryRecorder";
import { handleAnalyticsEvents } from "./analytics/routes";
import { clientIp, cloudflareCountry } from "./clientIp";
import { renderPageMeta } from "./pageMeta";
import { robotsTxt, sitemapXml } from "./seo";
import { compressBody, createStaticFiles, etagMatches, NO_CACHE, weakEtag } from "./staticFiles";

interface WebSocketData {
  // Resolved once at upgrade time from the session cookie; immutable for the socket's lifetime.
  readonly user: AuthUser | null;
  readonly kind: "room" | "social";
}

const DEFAULT_PORT = 3000;
const TICK_INTERVAL_MS = 250;
const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(SERVER_DIR, "..");
const DIST_DIR = resolve(PROJECT_ROOT, "dist");


function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

function readIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

function allowedOrigins(): ReadonlySet<string> | null {
  const raw = process.env.ALLOWED_ORIGINS;
  if (!raw) return null;
  return new Set(raw.split(",").map((origin) => origin.trim()).filter(Boolean));
}

function isAllowedOrigin(request: Request, origins: ReadonlySet<string> | null): boolean {
  if (!origins) {
    const origin = request.headers.get("origin");
    return origin !== null && [new URL(request.url).origin, new URL(baseUrl).origin].includes(origin);
  }
  const origin = request.headers.get("origin");
  return origin !== null && origins.has(origin);
}

function safeStaticPath(pathname: string): string | null {
  const normalized = pathname === "/" ? "/index.html" : pathname;
  const full = join(DIST_DIR, normalized);
  if (!full.startsWith(DIST_DIR)) return null;
  try {
    const stat = existsSync(full) ? statSync(full) : null;
    return stat?.isFile() ? full : null;
  } catch {
    return null;
  }
}

const staticFiles = createStaticFiles(DIST_DIR);
// Staging sets SEARCH_INDEXING=off so only the real site shows up in search results.
const searchIndexing = process.env.SEARCH_INDEXING !== "off";

// The app shell, with link-preview tags for the URL being opened (server/pageMeta.ts). Browsers
// revalidate it on every visit (no-cache) so a deploy shows at once; the ETag makes that a 304.
function serveIndex(request: Request, url: URL): Response {
  const shell = staticFiles.indexHtml();
  if (shell === null) return new Response("Not found", { status: 404 });
  const html = renderPageMeta(shell, url, new URL(baseUrl).origin);
  const etag = weakEtag(html);
  const headers = new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": NO_CACHE, etag, vary: "Accept-Encoding" });
  if (!searchIndexing) headers.set("x-robots-tag", "noindex, nofollow");
  if (etagMatches(request.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers });
  const { body, encoding } = compressBody(html, request.headers.get("accept-encoding"));
  if (encoding) headers.set("content-encoding", encoding);
  return new Response(body, { headers });
}

function serveStatic(request: Request, url: URL): Response {
  if (url.pathname !== "/" && url.pathname !== "/index.html") {
    const file = staticFiles.serve(request, url.pathname);
    if (file) return file;
    // A bundle that isn't there (an old tab asking for last deploy's hash) must fail as a 404,
    // not come back as HTML the browser then refuses to run as a script.
    if (url.pathname.startsWith("/assets/")) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  return serveIndex(request, url);
}

const countryIndex = indexCountries(rawCountries);
const validation = validateCountries(countryIndex);
if (!validation.valid) throw new Error(validation.issues.map((issue) => issue.message).join("\n"));

const roomManager = new RoomManager({
  countryIndex,
  onGameComplete: (userId, result) => { authService.recordGame(userId, result); },
  getRating: (userId, game) => authService.getRating(userId, game),
  rateGame: (game, standings) => authService.rateGame(game, standings),
  maxPlayersPerRoom: readIntegerEnv("MAX_PLAYERS_PER_ROOM", 8),
  maxRooms: readIntegerEnv("MAX_ROOMS", 500),
  roomTtlMs: readIntegerEnv("ROOM_TTL_SECONDS", 7200) * 1000,
  answerRateLimitPerSecond: readIntegerEnv("ANSWER_RATE_LIMIT_PER_SECOND", 5),
});

const origins = allowedOrigins();
setInterval(() => roomManager.sweep(Date.now()), TICK_INTERVAL_MS).unref?.();

const SESSION_TTL_MS = readIntegerEnv("SESSION_TTL_DAYS", 30) * 24 * 60 * 60 * 1000;
const databasePath = process.env.DATABASE_PATH ?? resolve(PROJECT_ROOT, ".data/locato.db");
const database = openDatabase(databasePath);
const userStore = new SqliteUserStore(database);
const analyticsService = new AnalyticsService(new SqliteAnalyticsStore(database));
const recordIpCountry = createIpCountryRecorder(userStore);
// Ranked verification is mandatory. Optional legacy telemetry cannot authorize results.
const enforceRunAudit = process.env.RUN_AUDIT_ENFORCE === "1";
const authService = new AuthService(userStore, bunPasswordHasher, { sessionTtlMs: SESSION_TTL_MS, enforceRunAudit,
  ranked: {
    ...(process.env.RANKED_CHALLENGE_SECRET ? { challengeSecret: process.env.RANKED_CHALLENGE_SECRET } : {}),
    streetRounds: (userId) => streetViewPool.createRounds(5, userId),
    resolvePanorama: panoramaResolver(process.env.GOOGLE_MAPS_STREETVIEW_METADATA_API_KEY ?? process.env.GOOGLE_MAPS_STREETVIEW_STATIC_API_KEY ?? process.env.GOOGLE_MAPS_API_KEY ?? ""),
  },
});
const cookieOptions = { secure: process.env.NODE_ENV === "production" };
const promoConfig = promoConfigFromEnv();
const jettoConfig = jettoConfigFromEnv();
const baseUrl = process.env.BASE_URL ?? `http://localhost:${readIntegerEnv("PORT", DEFAULT_PORT)}`;
// Our own accounts, comma-separated: devices signed in to them are left out of Growth analytics.
const analyticsExcludedEmails = new Set((process.env.ANALYTICS_EXCLUDE_EMAILS ?? "").split(",").map((email) => email.trim().toLowerCase()).filter(Boolean));
// Accounts that are always admins, comma-separated. Further admins are granted from the console.
const adminEmails = (process.env.ADMIN_EMAILS ?? "").split(",").map((email) => email.trim()).filter(Boolean);
// Presence + friend/invite push hub, backed by the persistent /social socket.
const socialHub = new SocialHub((userId) => authService.friendIds(userId));
let streetViewCountries: Map<string, ReturnType<typeof buildFlyoverCountries>[number]> | undefined;
const streetViewPool = new StreetViewLocationPool({
  storagePath: process.env.STREETVIEW_POOL_PATH ?? resolve(databasePath === ":memory:" ? resolve(PROJECT_ROOT, ".data") : dirname(databasePath), "streetview-country-pool.json"),
  metadataApiKey: process.env.GOOGLE_MAPS_STREETVIEW_METADATA_API_KEY ?? process.env.GOOGLE_MAPS_STREETVIEW_STATIC_API_KEY ?? process.env.GOOGLE_MAPS_API_KEY ?? "",
  maxEntries: readIntegerEnv("STREETVIEW_POOL_MAX_ENTRIES", 500),
  dailyGenerateCount: readIntegerEnv("STREETVIEW_DAILY_GENERATE_COUNT", 50),
  refreshHours: readIntegerEnv("STREETVIEW_REFRESH_HOURS", 24),
  metadataRadiusMeters: readIntegerEnv("STREETVIEW_METADATA_RADIUS_METERS", 1000),
  containsLocation: (countryCode, lat, lng) => {
    streetViewCountries ??= new Map(buildFlyoverCountries(rankedWorld()).map((country) => [country.code, country]));
    const country = streetViewCountries.get(countryCode);
    return Boolean(country && countryContainsPoint(country, ...projectWorldMapPosition([lng, lat])));
  },
});
streetViewPool.warm();

// Structured log lines also land in the admin event log, since Fly keeps only a short stdout tail.
setEventSink((event) => userStore.recordEvent(event));
const EVENT_RETENTION_DAYS = readIntegerEnv("ADMIN_EVENT_RETENTION_DAYS", 90);
// Raw product events; visitors and their active days (what retention needs) are kept regardless.
const ANALYTICS_RETENTION_DAYS = readIntegerEnv("ANALYTICS_EVENT_RETENTION_DAYS", 400);
const serverStartedAt = Date.now();
const adminService = new AdminService(userStore, { rooms: roomManager, presence: socialHub, adminEmails });

function fileSize(path: string): number {
  try {
    return existsSync(path) ? statSync(path).size : 0;
  } catch {
    return 0;
  }
}

async function systemSnapshot(): Promise<Record<string, unknown>> {
  const memory = process.memoryUsage();
  return {
    startedAt: serverStartedAt,
    uptimeSeconds: Math.round((Date.now() - serverStartedAt) / 1000),
    runtime: { bun: process.versions.bun ?? null, nodeEnv: process.env.NODE_ENV ?? "development", platform: process.platform },
    host: { app: process.env.FLY_APP_NAME ?? null, region: process.env.FLY_REGION ?? null, machineId: process.env.FLY_MACHINE_ID ?? null, image: process.env.FLY_IMAGE_REF ?? null },
    memory: { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, heapTotalBytes: memory.heapTotal },
    database: { path: databasePath, sizeBytes: fileSize(databasePath), walBytes: fileSize(`${databasePath}-wal`) },
    rooms: roomManager.stats(),
    limits: {
      maxRooms: readIntegerEnv("MAX_ROOMS", 500),
      maxPlayersPerRoom: readIntegerEnv("MAX_PLAYERS_PER_ROOM", 8),
      roomTtlSeconds: readIntegerEnv("ROOM_TTL_SECONDS", 7200),
      sessionTtlDays: readIntegerEnv("SESSION_TTL_DAYS", 30),
      eventRetentionDays: EVENT_RETENTION_DAYS,
      analyticsRetentionDays: ANALYTICS_RETENTION_DAYS,
    },
    features: {
      githubOAuth: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
      googleOAuth: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      allowedOrigins: origins ? [...origins] : null,
      runAuditEnforced: enforceRunAudit,
    },
    streetview: await streetViewPool.stats(),
  };
}

// Hourly cleanup of expired session rows and aged-out admin events; cheap and keeps both tables bounded.
setInterval(() => {
  authService.pruneExpiredSessions();
  userStore.pruneEvents(Date.now() - EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  analyticsService.pruneEvents(Date.now() - ANALYTICS_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}, 60 * 60 * 1000).unref?.();

// The admin console page. It holds no data: /api/admin/* only answers an admin account's session.
function serveAdminPage(): Response {
  const path = safeStaticPath("/admin.html");
  if (!path) return new Response("Not found", { status: 404 });
  return new Response(Bun.file(path), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "content-security-policy": adminContentSecurityPolicy(promoConfig),
    },
  });
}

// Map each Bun socket to a stable connection object so RoomManager can use it as a Map key
// across open/message/close callbacks. The socket itself changes identity on each callback
// reference, so we need one wrapper that lives for the socket's full lifetime.
const connectionMap = new WeakMap<Bun.ServerWebSocket<WebSocketData>, MultiplayerConnection>();
const socialConnectionMap = new WeakMap<Bun.ServerWebSocket<WebSocketData>, SocialConnection>();

const server = Bun.serve<WebSocketData>({
  hostname: "0.0.0.0",
  port: readIntegerEnv("PORT", DEFAULT_PORT),
  async fetch(request, serverInstance) {
    const url = new URL(request.url);
    const { method } = request;

    if (url.pathname === "/robots.txt") {
      const body = searchIndexing ? robotsTxt(new URL(baseUrl).origin) : "User-agent: *\nDisallow: /\n";
      return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
    }
    if (url.pathname === "/sitemap.xml" && searchIndexing) {
      return new Response(sitemapXml(new URL(baseUrl).origin), { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
    }
    if (url.pathname === "/health") return new Response("ok", { headers: { "content-type": "text/plain; charset=utf-8" } });
    // Banned addresses: before the sockets and API routes below (handleAuthRequest checks again).
    const ipBlocked = ipBanResponse(request, url, authService);
    if (ipBlocked) return ipBlocked;
    recordIpCountry(request);
    if (/^\/api\/game-assets\/[a-f0-9]{48}$/.test(url.pathname) && method === "GET") {
      try { return await serveGameAsset(url); } catch { return json({ error: "Game artwork unavailable." }, 503); }
    }
    // Assets are referenced relatively (vite base "./"), so the page must live at /admin, not /admin/.
    if (url.pathname === "/admin/" || url.pathname === "/admin.html") return new Response(null, { status: 301, headers: { Location: "/admin" } });
    if (url.pathname === "/admin") return serveAdminPage();

    if (url.pathname === "/ws") {
      if (!isAllowedOrigin(request, origins)) return new Response("Forbidden", { status: 403 });
      // Authenticate the upgrade from the session cookie so the socket carries the real identity.
      const user = authService.authenticate(readSessionToken(request));
      const upgraded = serverInstance.upgrade(request, { data: { user, kind: "room" } });
      return upgraded ? undefined : new Response("Upgrade failed", { status: 400 });
    }
    if (url.pathname === "/social") {
      if (!isAllowedOrigin(request, origins)) return new Response("Forbidden", { status: 403 });
      // The social channel is for signed-in users only — presence makes no sense for guests.
      const user = authService.authenticate(readSessionToken(request));
      if (!user) return new Response("Unauthorized", { status: 401 });
      const upgraded = serverInstance.upgrade(request, { data: { user, kind: "social" } });
      return upgraded ? undefined : new Response("Upgrade failed", { status: 400 });
    }


    if (url.pathname === "/api/events" && method === "POST") {
      if (!isAllowedOrigin(request, origins)) return new Response("Forbidden", { status: 403 });
      const user = authService.authenticate(readSessionToken(request));
      return handleAnalyticsEvents(request, analyticsService, {
        user: user ? { id: user.id, createdAt: user.createdAt } : null,
        excludedUser: user !== null && analyticsExcludedEmails.has(user.email.toLowerCase()),
        ip: clientIp(request),
        userAgent: request.headers.get("user-agent"),
        country: cloudflareCountry(request),
      });
    }

    if (url.pathname === "/api/maptap/round" && method === "GET") {
      return createMapTapRoundResponse(url);
    }

    if (url.pathname === "/api/maptap/guess" && method === "POST") {
      return validateMapTapGuessResponse(request);
    }

    if (url.pathname === "/api/streetview-country/round" && method === "GET") {
      try {
        return json(await streetViewPool.createRound());
      } catch (error) {
        logEvent("warn", "streetview.round.failed", { error: error instanceof Error ? error.message : String(error) });
        return json({ error: "Street View round unavailable." }, 503);
      }
    }

    if (url.pathname === "/api/streetview-country/rounds" && method === "GET") {
      try {
        const fallbackCount = readIntegerEnv("STREETVIEW_CLIENT_CACHE_SIZE", 5);
        const parsedCount = Number.parseInt(url.searchParams.get("count") ?? String(fallbackCount), 10);
        const count = Number.isFinite(parsedCount) ? parsedCount : fallbackCount;
        return json(await streetViewPool.createRounds(count));
      } catch (error) {
        logEvent("warn", "streetview.rounds.failed", { error: error instanceof Error ? error.message : String(error) });
        return json({ error: "Street View rounds unavailable." }, 503);
      }
    }

    if (url.pathname === "/api/streetview-country/stats" && method === "GET") {
      return json(await streetViewPool.stats());
    }

    const authResponse = await handleAuthRequest(request, url, authService, cookieOptions, baseUrl, socialHub, { service: adminService, system: systemSnapshot, analytics: analyticsService, promo: promoConfig, jetto: jettoConfig });
    if (authResponse) return authResponse;

    return serveStatic(request, url);
  },
  websocket: {
    open(socket) {
      if (socket.data.kind === "social") {
        const user = socket.data.user;
        if (!user) { socket.close(1008, "unauthorized"); return; }
        const connection: SocialConnection = { userId: user.id, send: (data) => socket.send(data) };
        socialConnectionMap.set(socket, connection);
        socialHub.attach(connection);
        return;
      }
      const connection: MultiplayerConnection = {
        send: (msg) => socket.send(msg),
        close: (code, reason) => socket.close(code, reason),
        authenticatedName: socket.data.user?.displayName ?? null,
        authenticatedAvatar: socket.data.user?.avatarEmoji ?? null,
        authenticatedUserId: socket.data.user?.id ?? null,
      };
      connectionMap.set(socket, connection);
      roomManager.attach(connection);
    },
    message(socket, message) {
      // The social channel is server-push only; clients only send heartbeats, which we ignore.
      if (socket.data.kind === "social") return;
      const connection = connectionMap.get(socket);
      if (connection) roomManager.handleRawMessage(connection, message);
    },
    close(socket) {
      if (socket.data.kind === "social") {
        const connection = socialConnectionMap.get(socket);
        if (connection) socialHub.detach(connection);
        socialConnectionMap.delete(socket);
        return;
      }
      const connection = connectionMap.get(socket);
      if (connection) roomManager.detach(connection);
      connectionMap.delete(socket);
    },
  },
});

console.info(`locato server listening on ${server.hostname}:${server.port}`);
