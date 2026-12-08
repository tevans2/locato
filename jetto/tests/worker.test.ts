import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EVENT_NAMES } from "../src/analyticsEvents";
import { verifyAdminToken } from "../worker/auth";
import { MAX_EVENTS, parseBatch } from "../worker/events";
import worker, { type Env } from "../worker/index";
import { buildReport, insertStatements } from "../worker/stats";
import { memoryD1 } from "./support/d1";

const SECRET = "test-secret-for-jetto-admin";
const DAY = 86_400_000;
const T0 = Date.parse("2026-12-14T09:00:00Z"); // launch day

/** Locato's minting, re-done here (Locato's own tests check its real mint against verifyAdminToken). */
function mint(secret: string, exp = Math.floor(Date.now() / 1000) + 600, name = "Tate"): string {
  const payload = Buffer.from(JSON.stringify({ sub: "u1", name, exp })).toString("base64url");
  return `adm.${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}

const batch = (visitor: string, events: { name: string; props?: Record<string, unknown> }[]) =>
  JSON.stringify({ visitor, game: "jetto", events: events.map((e, i) => ({ ts: T0 + i, ...e })) });

async function record(db: ReturnType<typeof memoryD1>, at: number, visitor: string, events: { name: string; props?: Record<string, unknown> }[]) {
  const parsed = parseBatch(batch(visitor, events), at);
  if (!parsed.ok) throw new Error(parsed.error);
  await db.batch(insertStatements(db, parsed.rows));
}

const completed = (puzzle: string, won: boolean, extra: Record<string, unknown> = {}) => ({
  name: "game_completed",
  props: { puzzle, mode: puzzle.startsWith("jetto-daily") ? "daily" : "free", won, flights: won ? 3 : 5, par: 3, grade: won ? "Captain" : null, holds: 0, hints: 1, wrong: 2, duration_s: 90, device: "mobile", ...extra },
});

describe("analytics batches", () => {
  it("accept what the game sends and derive the queryable columns", () => {
    const r = parseBatch(batch("8b3f0c2e-aaaa-bbbb", [
      { name: "daily_game_started", props: { puzzle: "jetto-daily-001", device: "mobile", utm_source: "instagram" } },
      { name: "practice_game_started", props: { puzzle: "h-abc123", device: "desktop", ref: "share" } },
    ]), T0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows[0]).toMatchObject({ day: "2026-12-14", name: "daily_game_started", mode: "daily", puzzle: "jetto-daily-001", device: "mobile", source: "instagram" });
    expect(r.rows[1]).toMatchObject({ mode: "free", source: "ref=share" });
  });

  it("refuse anything malformed, unknown or oversized", () => {
    const ok = { name: "game_page_view", props: {} };
    expect(parseBatch("nope", T0).ok).toBe(false);
    expect(parseBatch(JSON.stringify({ visitor: "8b3f0c2e-aaaa", game: "other", events: [ok] }), T0).ok).toBe(false);
    expect(parseBatch(batch("short", [ok]), T0).ok).toBe(false);
    expect(parseBatch(batch("8b3f0c2e-aaaa", [{ name: "drop_table" }]), T0).ok).toBe(false);
    expect(parseBatch(batch("8b3f0c2e-aaaa", [{ name: "game_page_view", props: { nested: { a: 1 } } }]), T0).ok).toBe(false);
    expect(parseBatch(batch("8b3f0c2e-aaaa", [{ name: "game_page_view", props: { "Bad-Key": 1 } }]), T0).ok).toBe(false);
    expect(parseBatch(batch("8b3f0c2e-aaaa", Array.from({ length: MAX_EVENTS + 1 }, () => ok)), T0).ok).toBe(false);
    expect(parseBatch(batch("8b3f0c2e-aaaa", []), T0).ok).toBe(false);
  });

  it("know every event the game can send", () => {
    for (const name of EVENT_NAMES) expect(parseBatch(batch("8b3f0c2e-aaaa", [{ name }]), T0).ok, name).toBe(true);
  });
});

describe("admin tokens", () => {
  it("accept a fresh token signed with the shared secret", async () => {
    expect(await verifyAdminToken(`Bearer ${mint(SECRET)}`, SECRET)).toEqual({ id: "u1", name: "Tate" });
  });
  it("refuse expired, forged, wrongly signed or missing tokens", async () => {
    expect(await verifyAdminToken(`Bearer ${mint(SECRET, Math.floor(Date.now() / 1000) - 1)}`, SECRET)).toBeNull();
    expect(await verifyAdminToken(`Bearer ${mint("another-secret")}`, SECRET)).toBeNull();
    const [, , sig] = mint(SECRET).split(".");
    const forged = `adm.${Buffer.from(JSON.stringify({ sub: "x", name: "Mallory", exp: 9_999_999_999 })).toString("base64url")}.${sig}`;
    expect(await verifyAdminToken(`Bearer ${forged}`, SECRET)).toBeNull();
    expect(await verifyAdminToken(`Bearer ${mint(SECRET)}.extra`, SECRET)).toBeNull();
    expect(await verifyAdminToken(null, SECRET)).toBeNull();
    expect(await verifyAdminToken(`Bearer ${mint(SECRET)}`, undefined)).toBeNull();
  });
});

describe("admin report", () => {
  it("counts visitors, plays, wins, shares, sources and per-puzzle results from real SQL", async () => {
    const db = memoryD1();
    // Day 1: A wins the daily via Instagram and shares; B loses it; C only looks.
    await record(db, T0, "visitor-aaaa", [
      { name: "game_page_view", props: { device: "mobile", utm_source: "instagram" } },
      { name: "daily_game_started", props: { puzzle: "jetto-daily-001", device: "mobile", utm_source: "instagram" } },
      completed("jetto-daily-001", true, { utm_source: "instagram" }),
      { name: "game_won", props: { puzzle: "jetto-daily-001", mode: "daily" } },
      { name: "result_shared", props: { method: "text-share", mode: "daily" } },
      { name: "practice_game_started", props: { puzzle: "h-abc123" } },
      completed("h-abc123", false),
    ]);
    await record(db, T0 + 60_000, "visitor-bbbb", [
      { name: "game_page_view", props: { device: "desktop" } },
      { name: "daily_game_started", props: { puzzle: "jetto-daily-001", device: "desktop" } },
      completed("jetto-daily-001", false, { holds: 1, device: "desktop" }),
      { name: "game_lost", props: { puzzle: "jetto-daily-001", mode: "daily" } },
    ]);
    await record(db, T0 + 120_000, "visitor-cccc", [{ name: "game_page_view", props: { device: "mobile", ref: "share" } }]);
    // Day 2: A comes back (D1 retention), plays the next daily.
    await record(db, T0 + DAY, "visitor-aaaa", [{ name: "daily_game_started", props: { puzzle: "jetto-daily-002" } }]);

    const r = await buildReport(db, 7, T0 + 3 * DAY);
    expect(r.from).toBe("2026-12-11");
    expect(r.to).toBe("2026-12-17");
    expect(r.daily).toHaveLength(7);
    expect(r.totals).toMatchObject({ visitors: 3, newVisitors: 3, players: 2, completers: 2, gamesCompleted: 3, wins: 1, sharers: 1, replayers: 1, medianDurationS: 90 });
    expect(r.daily.find((d) => d.day === "2026-12-14")).toMatchObject({ visitors: 3, newVisitors: 3, players: 2, gamesCompleted: 3, wins: 1, sharers: 1 });
    expect(r.daily.find((d) => d.day === "2026-12-15")).toMatchObject({ visitors: 1, newVisitors: 0, players: 1 });

    const p1 = r.puzzles.find((p) => p.puzzle === "jetto-daily-001")!;
    expect(p1).toMatchObject({ starters: 2, games: 2, wins: 1, captains: 1, avgWinFlights: 3, avgHolds: 0.5, avgHints: 1, avgWrong: 2 });
    expect(r.puzzles.find((p) => p.puzzle === "jetto-daily-002")).toMatchObject({ starters: 1, games: 0 });
    expect(r.free).toEqual([{ level: "h", games: 1, wins: 0, avgFlights: 5 }]);
    expect(r.sources).toEqual(expect.arrayContaining([
      { source: "instagram", visitors: 1, players: 1, completers: 1 },
      { source: "ref=share", visitors: 1, players: 0, completers: 0 },
    ]));
    expect(r.devices).toEqual(expect.arrayContaining([{ device: "mobile", visitors: 2 }]));
    // Cohort of the 14th: 3 visitors, A came back on the 15th; the 21st hasn't happened yet.
    expect(r.retention).toEqual([{ cohort: "2026-12-14", size: 3, d1: 1, d7: null }]);
    expect(r.events.find((e) => e.name === "game_completed")?.count).toBe(3);
    expect(r.lastEventAt).toBe(T0 + DAY);
  });

  it("is empty, not broken, before any events arrive", async () => {
    const r = await buildReport(memoryD1(), 30, T0);
    expect(r.totals.visitors).toBe(0);
    expect(r.totals.medianDurationS).toBeNull();
    expect(r.lastEventAt).toBeNull();
    expect(r.daily).toHaveLength(30);
  });
});

describe("worker routes", () => {
  const env = (over: Partial<Env> = {}): Env => ({ ASSETS: { fetch: async () => new Response("static") }, DB: memoryD1(), JETTO_ADMIN_SECRET: SECRET, ...over });
  const post = (body: string, origin = "https://jetto.locato.quest") =>
    new Request("https://jetto.locato.quest/api/events", { method: "POST", body, headers: { origin, "content-type": "application/json" } });

  it("stores a batch from the site and refuses other origins", async () => {
    const e = env();
    expect((await worker.fetch(post(batch("visitor-aaaa", [{ name: "game_page_view" }])), e)).status).toBe(204);
    expect((await worker.fetch(post(batch("visitor-aaaa", [{ name: "game_page_view" }]), "https://evil.example"), e)).status).toBe(403);
    expect((await worker.fetch(post("{}"), e)).status).toBe(400);
    expect((await worker.fetch(new Request("https://jetto.locato.quest/api/events"), e)).status).toBe(405);
  });

  it("serves the report only to a Locato admin", async () => {
    const e = env();
    const url = "https://jetto.locato.quest/api/admin/stats?days=7";
    expect((await worker.fetch(new Request(url), e)).status).toBe(401);
    expect((await worker.fetch(new Request(url, { headers: { authorization: `Bearer ${mint("wrong")}` } }), e)).status).toBe(401);
    const ok = await worker.fetch(new Request(url, { headers: { authorization: `Bearer ${mint(SECRET)}` } }), e);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.json()).toMatchObject({ viewer: "Tate", days: 7 });
  });

  it("says so when storage isn't set up, and leaves everything else to the static files", async () => {
    expect((await worker.fetch(post(batch("visitor-aaaa", [{ name: "game_page_view" }])), env({ DB: undefined }))).status).toBe(503);
    expect((await worker.fetch(new Request("https://jetto.locato.quest/api/nope"), env())).status).toBe(404);
    expect(await (await worker.fetch(new Request("https://jetto.locato.quest/admin"), env())).text()).toBe("static");
  });
});
