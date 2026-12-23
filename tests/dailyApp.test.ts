// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app/App";
import { indexCountries, rawCountries } from "../src/core/countries";
import { createDailyChallenge, createDailyChallengeWithoutOverland, createMixedThemeDailyChallenge, getLocalDailyDate, scoreDailyRound, type DailyRoundResult } from "../src/core/dailyChallenge";
import { createOverlandRound, guessOverland, overlandGraph, type OverlandRound, type OverlandRoute } from "../src/core/overland";
import type { OverlandScreenOptions } from "../src/ui/screens/OverlandScreen";
import { createDailyResultSave, readDailyProgress, readDailyResult, saveDailyProgress, saveDailyResult } from "../src/storage/dailySave";
import { createGameEngine } from "../src/core/game";
import { streetViewRoundId } from "../src/core/streetview";
import { DAILY_STREET_VIEW_ROTATION_START } from "../src/core/streetview/dailyRotation";
import { createSoloSave } from "../src/storage/localSave";
import type { SoloGameScreenOptions } from "../src/ui/screens/SoloGameScreen";
import type { MapTapScreenOptions } from "../src/ui/screens/MapTapScreen";
import type { StreetViewCountryScreenOptions } from "../src/ui/screens/StreetViewCountryScreen";
import { AuthService } from "../server/auth/AuthService";
import { createMemoryUserStore } from "../server/auth/memoryStore";
import { handleAuthRequest } from "../server/auth/routes";
import { SESSION_COOKIE_NAME } from "../server/auth/cookies";
import type { AuthUser } from "../server/auth/types";

const captured = vi.hoisted(() => ({ user: null as AuthUser | null, solo: [] as SoloGameScreenOptions[], map: [] as MapTapScreenOptions[], street: [] as StreetViewCountryScreenOptions[], overland: [] as OverlandScreenOptions[] }));
vi.mock("../src/ui/components/AuthPanel", () => ({ createAuthControls: (options: { onAuthChange: (state: { user: AuthUser | null; stats: null }) => void }) => {
  queueMicrotask(() => options.onAuthChange({ user: captured.user, stats: null }));
  return { trigger: document.createElement("button"), panel: document.createElement("div"), getUser: () => captured.user, refreshStats: vi.fn(), openPanel: vi.fn() };
} }));
vi.mock("../src/core/map", async (importOriginal) => ({ ...await importOriginal<typeof import("../src/core/map")>(), loadWorldCountryFeatures: async () => [] }));
vi.mock("../src/ui/screens/LandingScreen", () => ({ createLandingScreen: () => ({ element: document.createElement("section"), destroy: vi.fn() }) }));
vi.mock("../src/ui/screens/SoloGameScreen", () => ({ createSoloGameScreen: (options: SoloGameScreenOptions) => { captured.solo.push(options); return { element: document.createElement("section"), destroy: vi.fn() }; } }));
vi.mock("../src/ui/screens/MapTapScreen", () => ({ createMapTapScreen: (options: MapTapScreenOptions) => { captured.map.push(options); return { element: document.createElement("section"), destroy: vi.fn() }; } }));
vi.mock("../src/ui/screens/OverlandScreen", () => ({ createOverlandScreen: (options: OverlandScreenOptions) => { captured.overland.push(options); return { element: document.createElement("section"), destroy: vi.fn() }; } }));
vi.mock("../src/ui/screens/StreetViewCountryScreen", () => ({ createStreetViewCountryScreen: (options: StreetViewCountryScreenOptions) => { captured.street.push(options); return { element: document.createElement("section"), destroy: vi.fn() }; } }));

const index = indexCountries(rawCountries);
beforeEach(() => {
  captured.solo.length = captured.map.length = captured.street.length = captured.overland.length = 0;
  captured.user = null;
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ entries: [], summary: null }), { status: 200 })));
});
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** A route played perfectly: a shortest route's countries, in order. */
function solve(route: OverlandRoute): OverlandRound {
  const graph = overlandGraph();
  return graph.shortestRoute(route.start, route.end)!.slice(1, -1).reduce((round, code) => (guessOverland(graph, round, code) as { round: OverlandRound }).round, createOverlandRound(route));
}

function setup() {
  const root = document.createElement("div"); root.id = "app"; document.body.append(root);
  return { root, app: createApp({ root, countryIndex: index, storage: window.localStorage }) };
}

async function signIn() {
  const service = new AuthService(createMemoryUserStore(), { hash: async (p) => p, verify: async (p, h) => p === h }, { sessionTtlMs: 3600000 });
  const registration = await service.register({ email: "daily@locato.test", password: "daily-test-password", displayName: "DailyTest" });
  if (!registration.ok) throw new Error(registration.error);
  captured.user = registration.user;
  const requests: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, window.location.href);
    requests.push(url.pathname);
    // The unrelated server imagery service is unavailable. Original Daily must still play.
    if (url.pathname.startsWith("/api/ranked/")) return new Response(JSON.stringify({ error: "Street View is unavailable. Please try again later." }), { status: 503 });
    const request = new Request(url, init);
    // Happy DOM strips the forbidden Cookie header; emulate the browser's session transport.
    const get = request.headers.get.bind(request.headers);
    vi.spyOn(request.headers, "get").mockImplementation((name) => name === "cookie" ? `${SESSION_COOKIE_NAME}=${registration.session.id}` : get(name));
    return await handleAuthRequest(request, url, service, { secure: false }, window.location.origin)
      ?? new Response(JSON.stringify({ entries: [], summary: null }));
  }));
  return { service, userId: registration.user.id, requests };
}

describe("daily app orchestration", () => {
  it.each([false, true])("shows the original intro, resumes and saves ten rounds (signed in: %s)", async (signedIn) => {
    vi.setSystemTime(new Date(`${DAILY_STREET_VIEW_ROTATION_START}T12:00:00`));
    const account = signedIn ? await signIn() : null;
    const userId = account?.userId ?? null;
    const { root, app } = setup();
    const challenge = createDailyChallenge(index);
    app.navigate({ type: "daily-challenge" });
    await vi.waitFor(() => expect(root.querySelector("#daily-intro")).not.toBeNull());
    expect(captured.solo).toHaveLength(0);
    root.querySelector<HTMLButtonElement>('[data-action="start-daily"]')!.click();
    await vi.waitFor(() => expect(captured.solo).toHaveLength(1));
    const first = captured.solo[0]!;
    const rounds: DailyRoundResult[] = [];
    const marks: ("correct" | "hint")[] = [];
    challenge.promptSlots!.slice(0, 2).forEach((slot, i) => {
      const country = index.byId[slot.countryId]!;
      first.engine.dispatch({ type: "SUBMIT_GUESS", value: country.name, now: Date.now() });
      rounds.push({ categoryId: slot.categoryId, countryCode: country.code, points: i === 0 ? 7 : 10, hintsUsed: i === 0 ? 1 : 0, wrongGuesses: 0, missed: false });
      marks.push(i === 0 ? "hint" : "correct");
    });
    first.dailyChallenge!.onProgress!({ score: 17, hintsUsed: 1, marks, rounds, roundHintsUsed: 0, roundWrongGuesses: 0 });
    expect(readDailyProgress(window.localStorage, challenge.date, challenge.seed, userId)?.rounds).toEqual(rounds);
    expect(readDailyProgress(window.localStorage, challenge.date, challenge.seed, userId)).toMatchObject({ themeScoped: true, streetViewRotation: true });
    app.navigate({ type: "landing" });
    app.navigate({ type: "daily-challenge" });
    await vi.waitFor(() => expect(root.querySelector("#daily-intro")).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-action="start-daily"]')!.click();
    await vi.waitFor(() => expect(captured.solo).toHaveLength(2));
    const resumed = captured.solo[1]!;
    expect(resumed.engine.getState().currentCategoryId).toBe("capitals");
    expect(resumed.dailyChallenge!.initialProgress!.rounds).toEqual(rounds);
    for (const slot of challenge.promptSlots!.slice(2)) rounds.push({ categoryId: slot.categoryId, countryCode: index.byId[slot.countryId]!.code, points: 10, hintsUsed: 0, wrongGuesses: 0, missed: false });
    resumed.dailyChallenge!.onComplete({ score: 67, timeMs: 50_000, hintsUsed: 1, marks: ["hint", ...Array(6).fill("correct")], rounds });
    // Round 8: link two of the theme's countries by land.
    await vi.waitFor(() => expect(captured.overland).toHaveLength(1));
    expect(readDailyProgress(window.localStorage, challenge.date, challenge.seed, userId)).toMatchObject({ stage: "overland", roundIndex: 7, score: 67, overlandRound: true });
    const overland = captured.overland[0]!.dailyChallenge!;
    expect(overland.route).toEqual(challenge.overlandRoute);
    expect(overland.progress).toEqual({ round: 8, total: 10, points: rounds.map((round) => round.points) });
    overland.onResult!(solve(overland.route));
    expect(readDailyProgress(window.localStorage, challenge.date, challenge.seed, userId)).toMatchObject({ stage: "map-tap", roundIndex: 8, score: 77 });
    overland.onComplete(solve(overland.route));
    await vi.waitFor(() => expect(captured.map).toHaveLength(1));
    const pin = { target: (await import("../src/core/maptap/locations")).findMapTapLocation(challenge.mapTapTargetId)!, guess: { lat: 0, lng: 0 }, distanceKm: 1000, score: 2500, maxScore: 5000, decayKm: 1000, toleranceKm: 0 };
    captured.map[0]!.dailyChallenge!.onResult!(pin);
    expect(readDailyProgress(window.localStorage, challenge.date, challenge.seed, userId)).toMatchObject({ stage: "street-view", roundIndex: 9, score: 82 });
    captured.map[0]!.dailyChallenge!.onComplete(pin);
    expect(captured.street).toHaveLength(1);
    expect(captured.street[0]!.ranked).toBeUndefined();
    expect(captured.street[0]!.dailyChallenge!.round).toEqual(challenge.streetViewRound);
    captured.street[0]!.dailyChallenge!.onResult!({ missed: false, wrongGuesses: 1 });
    expect(readDailyProgress(window.localStorage, challenge.date, challenge.seed, userId)).toMatchObject({ roundIndex: 10, score: 90 });
    // Refreshing after the answer was shown goes to results, without replaying the finale.
    app.navigate({ type: "landing" });
    app.navigate({ type: "daily-challenge" });
    await vi.waitFor(() => expect(root.querySelector("#daily-result")).not.toBeNull());
    expect(captured.street).toHaveLength(1);
    const result = readDailyResult(window.localStorage, challenge.date, userId)!;
    expect(result.score).toBe(90);
    expect(result.rounds).toHaveLength(10);
    expect(result.rounds?.at(-1)?.targetId).toBe(streetViewRoundId(challenge.streetViewRound!));
    expect(result.rounds!.map((round) => round.points)).toEqual([7, 10, 10, 10, 10, 10, 10, 10, 5, 8]);
    expect(root.querySelectorAll(".daily-recap-row")).toHaveLength(10);
    expect(readDailyProgress(window.localStorage, challenge.date, challenge.seed, userId)).toBeNull();
    if (account) {
      await vi.waitFor(() => expect(account.service.getDailyResult(userId!, challenge.date)).toMatchObject({ score: 90, challengeVersion: 2, rounds: result.rounds }));
      expect(account.requests).toContain("/api/daily");
      expect(account.requests.some((path) => path.startsWith("/api/ranked/"))).toBe(false);
      app.navigate({ type: "landing" });
      app.navigate({ type: "daily-challenge" });
      await vi.waitFor(() => expect(root.querySelector("#daily-result")).not.toBeNull());
      expect(captured.solo).toHaveLength(2);
      expect(root.querySelectorAll(".daily-recap-row")).toHaveLength(10);
    }
  });

  it("syncs an account's earlier locally completed daily without starting another game", async () => {
    const account = await signIn();
    const challenge = createDailyChallenge(index);
    const result = createDailyResultSave({ date: challenge.date, seed: challenge.seed, score: 80, timeMs: 120_000, hintsUsed: 0, marks: [...Array(8).fill("correct"), "miss", "miss"] });
    saveDailyResult(window.localStorage, result, account.userId);
    window.history.replaceState(null, "", "/?view=daily-challenge");
    const { root, app } = setup();
    app.start();
    await vi.waitFor(() => expect(account.service.getDailyResult(account.userId, challenge.date)?.score).toBe(80));
    expect(root.querySelector("#daily-result")).not.toBeNull();
    expect(captured.solo).toHaveLength(0);
    expect(account.requests.some((path) => path.startsWith("/api/ranked/"))).toBe(false);
  });

  it("moves dailies played as a guest to the account that signs in", async () => {
    const account = await signIn();
    const marks = [...Array(8).fill("correct"), "miss", "miss"] as const;
    const older = createDailyResultSave({ date: "2026-10-01", seed: "daily:2026-10-01", score: 80, timeMs: 120_000, hintsUsed: 0, marks: [...marks] });
    const challenge = createDailyChallenge(index);
    const today = createDailyResultSave({ date: challenge.date, seed: challenge.seed, score: 70, timeMs: 90_000, hintsUsed: 0, marks: [...Array(7).fill("correct"), "miss", "miss", "miss"] });
    saveDailyResult(window.localStorage, older);
    saveDailyResult(window.localStorage, today);
    const { app } = setup();
    app.start();
    await vi.waitFor(() => expect(account.service.getDailyResult(account.userId, "2026-10-01")?.score).toBe(80));
    await vi.waitFor(() => expect(account.service.getDailyResult(account.userId, challenge.date)?.score).toBe(70));
    expect(readDailyResult(window.localStorage, challenge.date, account.userId)?.score).toBe(70);
    // The guest copies are gone, so another account signing in here can't claim them.
    expect(readDailyResult(window.localStorage, challenge.date)).toBeNull();
    expect(readDailyResult(window.localStorage, "2026-10-01")).toBeNull();
  });

  it("resumes an earlier mixed-theme attempt with its original assignments", async () => {
    const challenge = createMixedThemeDailyChallenge(index, getLocalDailyDate());
    const engine = createGameEngine({ countryIndex: index, categoryIds: challenge.categoryIds, seed: challenge.seed,
      promptSlots: challenge.promptSlots!, poolOrdering: "fixed" });
    const slot = challenge.promptSlots![0]!;
    const country = index.byId[slot.countryId]!;
    engine.dispatch({ type: "SUBMIT_GUESS", value: country.name, now: Date.now() });
    saveDailyProgress(window.localStorage, { version: 1, date: challenge.date, seed: challenge.seed,
      stage: "prompt", roundIndex: 1, score: 10, marks: ["correct"], hintsUsed: 0, elapsedMs: 1000,
      engine: createSoloSave(index, engine.getState(), Date.now()), roundHintsUsed: 0, roundWrongGuesses: 0,
      updatedAt: Date.now(), challengeVersion: 2,
      rounds: [{ categoryId: slot.categoryId, countryCode: country.code, points: 10, hintsUsed: 0, wrongGuesses: 0, missed: false }] });
    const { root, app } = setup();
    app.navigate({ type: "daily-challenge" });
    await vi.waitFor(() => expect(root.querySelector("#daily-intro")).not.toBeNull());
    expect(root.textContent).toContain("original questions and order");
    root.querySelector<HTMLButtonElement>('[data-action="start-daily"]')!.click();
    await vi.waitFor(() => expect(captured.solo).toHaveLength(1));
    expect(captured.solo[0]!.dailyChallenge!.promptSlots).toEqual(challenge.promptSlots);
    expect(captured.solo[0]!.engine.getState().currentCountryId).toBe(challenge.countryIds[1]);
    expect(readDailyProgress(window.localStorage, challenge.date, challenge.seed)?.themeScoped).toBeUndefined();
  });

  it("resumes a themed attempt started before round 8 became an Overland route with eight prompt rounds", async () => {
    const challenge = createDailyChallengeWithoutOverland(index, getLocalDailyDate());
    saveDailyProgress(window.localStorage, { version: 1, date: challenge.date, seed: challenge.seed,
      stage: "prompt", roundIndex: 0, score: 0, marks: [], hintsUsed: 0, elapsedMs: 1000, engine: null, roundHintsUsed: 0, roundWrongGuesses: 0,
      updatedAt: Date.now(), challengeVersion: 2, themeScoped: true, rounds: [] });
    const { root, app } = setup();
    app.navigate({ type: "daily-challenge" });
    await vi.waitFor(() => expect(root.querySelector("#daily-intro")).not.toBeNull());
    expect([...root.querySelectorAll(".daily-format strong")].map((item) => item.textContent)).toContain("Country locations");
    root.querySelector<HTMLButtonElement>('[data-action="start-daily"]')!.click();
    await vi.waitFor(() => expect(captured.solo).toHaveLength(1));
    expect(captured.solo[0]!.dailyChallenge!.promptSlots).toHaveLength(8);
    captured.solo[0]!.dailyChallenge!.onComplete({ score: 80, timeMs: 1000, hintsUsed: 0, marks: Array(8).fill("correct"), rounds: [] });
    await vi.waitFor(() => expect(captured.map).toHaveLength(1));
    expect(captured.overland).toHaveLength(0);
  });

  it("replays only losses across all modes without changing the daily result or other practice saves", async () => {
    vi.setSystemTime(new Date(`${DAILY_STREET_VIEW_ROTATION_START}T12:00:00`));
    const { root, app } = setup();
    const date = getLocalDailyDate();
    const challenge = createDailyChallenge(index, date);
    const rounds: DailyRoundResult[] = challenge.promptSlots!.map((slot) => ({ categoryId: slot.categoryId, countryCode: index.byId[slot.countryId]!.code, points: 10, hintsUsed: 0, wrongGuesses: 0, missed: false }));
    rounds[2] = { ...rounds[2]!, points: 0, missed: true };
    const route = challenge.overlandRoute!;
    rounds.push({ categoryId: "overland", targetId: `${route.start}-${route.end}`, points: scoreDailyRound(0, false, 1), hintsUsed: 0, wrongGuesses: 1, missed: false },
      { categoryId: "map-tap", targetId: challenge.mapTapTargetId, points: 5, hintsUsed: 0, wrongGuesses: 0, missed: false, distanceKm: 1000 },
      { categoryId: "streetview-country", countryCode: challenge.streetViewCountryCode, targetId: streetViewRoundId(challenge.streetViewRound!), points: scoreDailyRound(0, false, 1), hintsUsed: 0, wrongGuesses: 1, missed: false });
    const result = createDailyResultSave({ date, seed: challenge.seed, score: 81, timeMs: 100_000, hintsUsed: 0,
      marks: ["correct", "correct", "miss", "correct", "correct", "correct", "correct", "hint", "hint", "hint"], rounds, challengeVersion: 2 });
    saveDailyResult(window.localStorage, result);
    window.localStorage.setItem("locato:solo:v3:flags@countries", "existing practice");
    app.navigate({ type: "daily-practice", date });
    await vi.waitFor(() => expect(captured.solo).toHaveLength(1));
    const prompt = captured.solo[0]!;
    expect(prompt.engine.getState()).toMatchObject({ currentCountryId: challenge.countryIds[2], currentCategoryId: "capitals" });
    expect(prompt.dailyChallenge).toMatchObject({ practice: true, totalRounds: 4, roundOffset: 0 });
    prompt.dailyChallenge!.onComplete({ score: 10, hintsUsed: 0, timeMs: 1000, marks: ["correct"], rounds: [] });
    const replay = captured.overland[0]!.dailyChallenge!;
    expect(replay).toMatchObject({ practice: true, route, progress: { round: 2, total: 4 } });
    expect(replay.onResult).toBeUndefined();
    replay.onComplete(solve(route));
    expect(captured.map[0]!.dailyChallenge!.target.id).toBe(challenge.mapTapTargetId);
    captured.map[0]!.dailyChallenge!.onComplete({ target: (await import("../src/core/maptap/locations")).findMapTapLocation(challenge.mapTapTargetId)!, guess: { lat: 0, lng: 0 }, distanceKm: 0, score: 5000, maxScore: 5000, decayKm: 1000, toleranceKm: 0 });
    expect(captured.street[0]!.dailyChallenge!.round).toEqual(challenge.streetViewRound);
    captured.street[0]!.dailyChallenge!.onComplete({ missed: false, wrongGuesses: 0 });
    expect(root.querySelector("#daily-practice-result")).not.toBeNull();
    expect(readDailyResult(window.localStorage, date)).toEqual(result);
    expect(window.localStorage.getItem("locato:solo:v3:flags@countries")).toBe("existing practice");
  });
});
