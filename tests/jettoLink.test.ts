import { describe, expect, it } from "vitest";
import type { AdminService } from "../server/admin/AdminService";
import { setEventSink } from "../server/admin/events";
import { JETTO_TOKEN_TTL_SECONDS, jettoAdminLink, jettoConfigFromEnv } from "../server/admin/jettoLink";
import { handleAdminRoutes } from "../server/admin/routes";
import type { AuthUser } from "../server/auth/types";
// Jetto's own check: the token format is a contract between the two apps, so test them together.
// jetto/ is not in the game's Docker image, so tsconfig.json excludes this file from the build's typecheck; vitest runs it in CI.
import { verifyAdminToken } from "../jetto/worker/auth";

const SECRET = "test-secret-for-jetto-links";
const admin = { id: "u1", displayName: "Tate" };
const config = { url: "https://jetto.locato.quest", secret: SECRET };
const tokenOf = (url: string) => decodeURIComponent(new URL(url).hash.replace(/^#token=/, ""));

describe("Jetto admin links", () => {
  it("open Jetto's /admin with a token Jetto accepts", async () => {
    const now = Date.now();
    const { url, expiresAt } = jettoAdminLink(config, admin, now);
    expect(url.startsWith("https://jetto.locato.quest/admin#token=adm.")).toBe(true);
    expect(expiresAt).toBe((Math.floor(now / 1000) + JETTO_TOKEN_TTL_SECONDS) * 1000);
    expect(await verifyAdminToken(`Bearer ${tokenOf(url)}`, SECRET)).toEqual({ id: "u1", name: "Tate" });
  });

  it("stop working once expired, or against another secret", async () => {
    const old = jettoAdminLink(config, admin, Date.now() - (JETTO_TOKEN_TTL_SECONDS + 60) * 1000);
    expect(await verifyAdminToken(`Bearer ${tokenOf(old.url)}`, SECRET)).toBeNull();
    const fresh = jettoAdminLink(config, admin);
    expect(await verifyAdminToken(`Bearer ${tokenOf(fresh.url)}`, "the-promo-secret")).toBeNull();
  });

  it("need JETTO_ADMIN_SECRET; JETTO_URL is optional", () => {
    expect(jettoConfigFromEnv({})).toBeNull();
    expect(jettoConfigFromEnv({ JETTO_ADMIN_SECRET: " s " })).toEqual({ url: "https://jetto.locato.quest", secret: "s" });
    expect(jettoConfigFromEnv({ JETTO_ADMIN_SECRET: "s", JETTO_URL: "http://127.0.0.1:8791/" })).toEqual({ url: "http://127.0.0.1:8791", secret: "s" });
  });

  it("come from POST /api/admin/jetto-link, which says when it isn't configured", async () => {
    setEventSink(() => undefined);
    const actor = { id: "u1", displayName: "Tate", email: "t@example.com" } as AuthUser;
    const call = (jetto: typeof config | null) => {
      const url = new URL("https://locato.quest/api/admin/jetto-link");
      return handleAdminRoutes(new Request(url, { method: "POST" }), url, { service: {} as AdminService, jetto }, actor);
    };
    const ok = await call(config);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    const body = (await ok.json()) as { url: string };
    expect(await verifyAdminToken(`Bearer ${tokenOf(body.url)}`, SECRET)).toEqual({ id: "u1", name: "Tate" });
    const off = await call(null);
    expect(off.status).toBe(404);
    expect(((await off.json()) as { error: string }).error).toMatch(/JETTO_ADMIN_SECRET/);
  });
});
