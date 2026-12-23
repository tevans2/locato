// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { createRankedGameScreen } from "../src/ui/screens/RankedGameScreen";
import type { Screen } from "../src/app/router";
import { AuthService } from "../server/auth/AuthService";
import { createMemoryUserStore } from "../server/auth/memoryStore";
import { handleAuthRequest } from "../server/auth/routes";
import { SESSION_COOKIE_NAME } from "../server/auth/cookies";
import { rankedWorld } from "../server/ranked/assets";
import { indexCountries, rawCountries } from "../src/core/countries";
import { answerFor, privateChallenge } from "./helpers/privateGame";
import type { RankedState } from "../src/core/ranked";
import type { GameModeId } from "../src/core/gameModes";
import type { ShellContext } from "../src/ui/shell/types";
import * as pinMap from "../src/ui/components/PinMap";
import * as geoMap from "../src/ui/components/GeoGuessMap";
import * as mapTap from "../src/core/maptap";

const screens: Screen[] = [];
afterEach(() => { for (const s of screens.splice(0)) s.destroy(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); localStorage.clear(); });

async function setup(mode: GameModeId, full: boolean | readonly string[] = false) {
  let now = 100_000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const countries = indexCountries(rawCountries.filter((c) => Array.isArray(full) ? full.includes(c.code) : full || ["FR", "BR"].includes(c.code)));
  const store = createMemoryUserStore();
  const service = new AuthService(store, { hash: async (p) => p, verify: async (p, h) => p === h }, { clock: () => now, sessionTtlMs: 3_600_000, ranked: { countries, resolvePanorama: async (p) => ({ ...p, panoId: "private-panorama" }) } });
  const registration = await service.register({ email: "ui@test.local", password: "long-password", displayName: "tester" });
  if (!registration.ok) throw new Error(registration.error);
  let latest: RankedState | null = null;
  let gate: Promise<void> | null = null;
  const holdMoves = () => { let release!: () => void; gate = new Promise<void>((resolve) => { release = resolve; }); return () => { release(); gate = null; }; };
  const fetcher = vi.fn(async (path: string, init: RequestInit) => {
    if (path === "/api/ranked/action" && gate) await gate;
    const request = new Request(`http://localhost${path}`, init);
    const get = request.headers.get.bind(request.headers);
    vi.spyOn(request.headers, "get").mockImplementation((name) => name === "cookie" ? `${SESSION_COOKIE_NAME}=${registration.session.id}` : get(name));
    const response = (await handleAuthRequest(request, new URL(request.url), service, { secure: false }, "http://localhost"))!;
    if (path.startsWith("/api/ranked/") && response.ok) latest = await response.clone().json();
    return response;
  });
  vi.stubGlobal("fetch", fetcher);
  const shell: ShellContext = { signedIn: () => true, controls: document.createElement("div"), openSection() {}, goHome() {}, goBack() {}, openGame() {}, openGamePicker() {}, openCountry() {}, openLeaderboards() {}, openAccount() {}, confirmLeave: async () => true };
  const screen = await createRankedGameScreen({ mode, shell, world: rankedWorld(), storage: localStorage, countryIndex: countries, getAuthUser: () => registration.user }); screens.push(screen); document.body.append(screen.element);
  expect(screen.element.querySelector(".verified-content")).toBeNull();
  const $ = <T extends Element = HTMLElement>(selector: string) => screen.element.querySelector<T>(selector)!;
  const button = (text: string) => [...screen.element.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text)!;
  const advance = (ms = 5000) => { now += ms; };
  const posted = () => vi.waitFor(() => expect($(".shell-results-sub")?.textContent).toContain("Posted to the leaderboard"));
  return { screen, $, button, fetcher, holdMoves, service, store, user: registration.user, countries, advance, state: () => latest!, answer: () => answerFor(service.ranked, latest!), posted };
}

it.each(["flags", "flag-colors", "shapes", "codes", "capitals", "capital-recall"] as const)("uses the original %s form and posts only its completed server receipt", async (mode) => {
  const ui = await setup(mode);
  expect(ui.screen.element.classList.contains("solo-game-screen")).toBe(true);
  expect(ui.$(".play-layout > .flag-card")).not.toBeNull();
  expect(ui.$(".play-layout > .answer-panel .guess-form")).not.toBeNull();
  for (let index = 0; index < 2; index++) {
    ui.advance();
    ui.$<HTMLInputElement>("#guess-input").value = ui.answer().answer!;
    ui.button("Guess").click(); ui.button("Guess").click(); // A double Enter must not answer the next clue.
    await vi.waitFor(() => expect(ui.state().index).toBe(index + 1));
  }
  await ui.posted();
  const body = JSON.parse(ui.fetcher.mock.calls.find(([path]) => path === "/api/leaderboard")![1].body as string);
  expect(body).toEqual({ gameMode: mode, variant: "", timeMs: 5_000, runId: ui.state().runId });
  expect(ui.service.getUserLeaderboardRank(ui.user.id, mode, "")).toEqual({ rank: 1, timeMs: 5_000 });
  expect(ui.store.getStats(ui.user.id).totalGames).toBe(1);
  ui.service.submitLeaderboardAttempt(ui.user.id, body);
  expect(ui.store.getStats(ui.user.id).totalGames).toBe(1);
});

it("keeps Hint and Pass working without exposing the upcoming answer", async () => {
  const ui = await setup("flags");
  const original = ui.state().question!.id;
  ui.advance(); ui.button("Hint").click();
  await vi.waitFor(() => expect(ui.state().hints).toBe(1));
  expect(ui.state().question).not.toHaveProperty("countryCode");
  ui.advance(); ui.button("Pass").click();
  await vi.waitFor(() => expect(ui.state().question!.id).not.toBe(original));
  expect(ui.state().index).toBe(0);
  expect(ui.state().hints).toBe(0);
  for (let i = 0; i < 2; i++) {
    ui.advance(); ui.$<HTMLInputElement>("#guess-input").value = ui.answer().answer!; ui.button("Guess").click();
    await vi.waitFor(() => expect(ui.state().index).toBe(i + 1));
  }
  await ui.posted();
  ui.$<HTMLButtonElement>(".shell-results-primary").click();
  await vi.waitFor(() => expect(ui.state().runId).not.toBe(JSON.parse(ui.fetcher.mock.calls.find(([p]) => p === "/api/leaderboard")![1].body as string).runId));
  expect(ui.$<HTMLInputElement>("#guess-input").disabled).toBe(false);
  expect(ui.state().startedAt).toBeNull();
  expect(ui.$(".game-run-clock-value").textContent).toBe("0:00.0");
});

it.each(["name-all", "spot-country", "click-country"] as const)("keeps the original %s map and completes with server-accepted guesses", async (mode) => {
  const ui = await setup(mode);
  expect(ui.$(".answer-panel")).not.toBeNull();
  expect(ui.$(".world-map-svg")).not.toBeNull();
  for (let i = 0; i < 2; i++) {
    ui.advance();
    if (mode === "click-country") {
      const code = privateChallenge(ui.service.ranked, ui.state()).country!.code;
      ui.$(`.world-map-country[data-country-id='${ui.countries.byCode.get(code)!.id}']`).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    } else {
      ui.$<HTMLInputElement>("#guess-input").value = ui.answer().answer!;
      ui.$<HTMLFormElement>(".guess-form").dispatchEvent(new Event("submit", { cancelable: true }));
    }
    await vi.waitFor(() => expect(ui.state().index).toBe(i + 1));
    if (mode === "spot-country" && i === 0) await vi.waitFor(() => expect(ui.$<HTMLInputElement>("#guess-input").disabled).toBe(false));
  }
  await ui.posted();
});

it("uses the original Worldsplit controls, round review and recap", async () => {
  const ui = await setup("worldsplit");
  for (let i = 0; i < 5; i++) {
    ui.advance(); ui.$<HTMLButtonElement>(".worldsplit-adjust-button").click();
    const [lock, next] = [...ui.screen.element.querySelectorAll<HTMLButtonElement>(".worldsplit-primary")];
    lock!.click(); lock!.click();
    await vi.waitFor(() => expect(ui.$(".worldsplit-result-callout strong")?.textContent).toMatch(/\+\d+ points/));
    next!.click();
  }
  await ui.posted();
  expect(ui.screen.element.querySelectorAll(".gb-run-row")).toHaveLength(5);
});

it("plays Overland through the server: typed guesses, server verdicts and a posted total", async () => {
  const ui = await setup("overland", true);
  for (let position = 0; position < 5; position++) {
    const route = ui.state().question!.route!;
    expect(ui.$(".overland-route").textContent).toContain(ui.countries.byCode.get(route.start)!.name);
    let made = 0;
    while (ui.state().index === position) {
      ui.advance();
      ui.$<HTMLInputElement>("#overland-guess-input").value = ui.countries.byCode.get(ui.answer().countryCode!)!.name;
      ui.$<HTMLFormElement>(".overland-guess-form").dispatchEvent(new Event("submit", { cancelable: true }));
      made += 1;
      await vi.waitFor(() => expect(ui.screen.element.querySelectorAll(".overland-guess.is-route")).toHaveLength(made));
    }
    await vi.waitFor(() => expect(ui.$<HTMLElement>(".overland-outcome").hidden).toBe(false));
    expect(ui.$(".overland-outcome-points").textContent).toBe("+100 points");
    ui.$<HTMLButtonElement>(".overland-next").click();
  }
  await ui.posted();
  expect(JSON.parse(ui.fetcher.mock.calls.find(([path]) => path === "/api/leaderboard")![1].body as string)).toEqual({ gameMode: "overland", variant: "", score: 500, runId: ui.state().runId });
  expect(ui.service.getUserLeaderboardRank(ui.user.id, "overland", "")).toMatchObject({ rank: 1, score: 500 });
});

it("plays Mystery country through the server: clues from the server, the answer only at the end", async () => {
  const ui = await setup("mystery", true);
  for (let position = 0; position < 5; position++) {
    const target = privateChallenge(ui.service.ranked, ui.state()).mystery!;
    const decoy = ["NZ", "AU", "IS"].find((code) => code !== target)!;
    for (const [made, code] of [decoy, target].entries()) {
      ui.advance();
      ui.$<HTMLInputElement>("#mystery-guess-input").value = ui.countries.byCode.get(code)!.name;
      ui.$<HTMLFormElement>(".mystery-guess-form").dispatchEvent(new Event("submit", { cancelable: true }));
      await vi.waitFor(() => expect(ui.screen.element.querySelectorAll(".mystery-guess")).toHaveLength(made + 1));
    }
    await vi.waitFor(() => expect(ui.$(".mystery-answer-name")?.textContent).toBe(ui.countries.byCode.get(target)!.name));
    expect(ui.$(".mystery-outcome-points").textContent).toBe("+88 points");
    ui.$<HTMLButtonElement>(".mystery-next").click();
  }
  await ui.posted();
  expect(ui.service.getUserLeaderboardRank(ui.user.id, "mystery", "")).toMatchObject({ rank: 1, score: 440 });
});

it("uses MapTap's map, per-pin review and ten-target results, including a fresh restart", async () => {
  let choose: (p: { lat: number; lng: number }) => void = () => {};
  vi.spyOn(pinMap, "createPinMap").mockImplementation((options) => { choose = options.onGuess; return { element: document.createElement("div"), reset() {}, reveal() {}, revealMultiplayer() {}, setAcceptingGuesses() {}, destroy() {} }; });
  vi.spyOn(mapTap, "fetchWikipediaSummary").mockResolvedValue(null);
  const ui = await setup("map-tap");
  expect(ui.$(".maptap-play-panel")).not.toBeNull();
  for (let i = 0; i < 10; i++) {
    await vi.waitFor(() => expect(ui.$(".maptap-target")?.textContent).not.toContain("Loading"));
    ui.advance(); const answer = ui.answer(); choose({ lat: answer.lat!, lng: answer.lng! });
    await vi.waitFor(() => expect(ui.$<HTMLElement>(".maptap-result-panel").hidden).toBe(false));
    ui.$<HTMLButtonElement>(".maptap-result-panel .primary-action").click();
  }
  await ui.posted();
  expect(ui.service.getUserLeaderboardRank(ui.user.id, "map-tap", "")).toMatchObject({ score: 50_000 });
  const runId = ui.state().runId;
  ui.$<HTMLButtonElement>(".shell-results-primary").click();
  await vi.waitFor(() => expect(ui.state().runId).not.toBe(runId));
  expect(ui.state().index).toBe(0);
});

it("uses GeoGuessr's original panorama, pin controls and five-round recap with private imagery", async () => {
  let choose: (p: { lat: number; lng: number }) => void = () => {};
  vi.spyOn(geoMap, "createGeoGuessMap").mockImplementation((options) => { choose = options.onGuessChange; return { element: document.createElement("div"), reset() {}, reveal() {}, setAcceptingGuesses() {}, resize() {}, destroy() {} }; });
  const ui = await setup("geoguessr");
  for (let i = 0; i < 5; i++) {
    await vi.waitFor(() => expect(ui.screen.element.dataset.phase).toBe("playing"));
    expect(ui.$(".geo-panorama .private-street-image").getAttribute("src")).toMatch(/^\/api\/ranked\//);
    ui.advance(); const answer = ui.answer(); choose({ lat: answer.lat!, lng: answer.lng! }); ui.$<HTMLButtonElement>(".geo-lock").click();
    await vi.waitFor(() => expect(ui.screen.element.dataset.phase).toBe("result"));
    ui.$<HTMLButtonElement>(".geo-result-card .geo-primary").click();
  }
  await ui.posted();
  expect(ui.service.getUserLeaderboardRank(ui.user.id, "geoguessr", "")).toMatchObject({ score: 25_000 });
  expect(ui.screen.element.querySelectorAll(".geo-recap-row")).toHaveLength(5);
});

it("uses Street View's original side panel and country guesses without location-bearing embeds", async () => {
  const ui = await setup("streetview-country", true);
  expect(ui.$(".streetview-layout > .streetview-panel .streetview-guess-form")).not.toBeNull();
  for (let i = 0; i < 5; i++) {
    await vi.waitFor(() => expect(ui.$<HTMLInputElement>("#streetview-guess-input").disabled).toBe(false));
    expect(ui.$(".private-street-image").getAttribute("src")).toMatch(/^\/api\/ranked\//);
    expect([...ui.screen.element.querySelectorAll("iframe")].every((frame) => !frame.getAttribute("src"))).toBe(true);
    ui.advance(); ui.$<HTMLInputElement>("#streetview-guess-input").value = ui.countries.byCode.get(ui.answer().answer!)!.name;
    ui.$<HTMLFormElement>(".streetview-guess-form").dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() => expect(ui.state().index).toBe(i + 1));
  }
  await ui.posted();
  expect(ui.service.getUserLeaderboardRank(ui.user.id, "streetview-country", "")).toMatchObject({ score: 15 });
});

it("keeps Flyover local from Take off through results and posts its client score", async () => {
  const ui = await setup("flyover");
  expect(ui.fetcher.mock.calls.some(([path]) => path === "/api/ranked/start")).toBe(false);
  expect(ui.$(".flyover-ready")).not.toBeNull();
  ui.button("Take off").click();
  expect(ui.$<HTMLElement>(".flyover-ready").hidden).toBe(true);
  expect(ui.state()).toBeNull();
  ui.advance(90_000);
  await ui.posted();
  // Flyover keeps flying on real timers (its input loop and animation frames) while the test fakes the clock, so on a
  // slow machine the plane can cross a country and score before the 90 s pass. What matters is that the leaderboard
  // gets exactly the score the player was shown.
  const shown = Number(ui.$(".shell-results-stat.is-hero strong").textContent?.match(/\d+/)?.[0]);
  expect(Number.isInteger(shown)).toBe(true);
  expect(ui.service.getUserLeaderboardRank(ui.user.id, "flyover", "")).toMatchObject({ score: shown });
});

it("keeps the puzzle tray and accuracy check, and refuses to post misplaced pieces", async () => {
  const ui = await setup("puzzle");
  const board = ui.$<SVGSVGElement>(".puzzle-board-svg");
  expect(board).not.toBeNull();
  Object.assign(board, {
    getScreenCTM: () => ({ inverse: () => ({}) }),
    createSVGPoint: () => ({ x: 0, y: 0, matrixTransform() { return { x: this.x, y: this.y }; } }),
  });
  const piece = ui.$<SVGPathElement>(".puzzle-country-piece");
  const nums = [...piece.getAttribute("d")!.matchAll(/-?\d+(?:\.\d+)?/g)].map(([n]) => Number(n));
  const xs = nums.filter((_, i) => i % 2 === 0), ys = nums.filter((_, i) => i % 2 === 1);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2, y = (Math.min(...ys) + Math.max(...ys)) / 2;
  const drop = (target: Element, dx: number) => {
    ui.advance();
    target.dispatchEvent(new PointerEvent("pointerdown", { clientX: x + dx, clientY: y, bubbles: true }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: x + dx, clientY: y }));
    window.dispatchEvent(new PointerEvent("pointerup"));
  };
  drop(ui.$(".puzzle-piece-card"), 40);
  await vi.waitFor(() => expect(ui.state().result?.kind).toBe("placement"));
  ui.advance(); ui.button("Check accuracy").click();
  await vi.waitFor(() => expect(ui.$(".feedback")?.textContent).toContain("outside the correct position"));
  expect(ui.state().status).toBe("playing");
  expect(ui.fetcher.mock.calls.some(([p]) => p === "/api/leaderboard")).toBe(false);
  // Reposition the visible piece from its current centre to its correct one.
  ui.advance();
  piece.dispatchEvent(new PointerEvent("pointerdown", { clientX: x + 40, clientY: y, bubbles: true }));
  window.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y }));
  window.dispatchEvent(new PointerEvent("pointerup"));
  await vi.waitFor(() => expect(ui.fetcher.mock.calls.filter(([p]) => p === "/api/ranked/action")).toHaveLength(3));
  ui.advance(); ui.button("Check accuracy").click();
  await ui.posted();
  expect(ui.state().status).toBe("complete");
});

it.each(["flags", "flag-colors", "shapes", "codes", "capitals", "capital-recall", "name-all", "click-country", "spot-country", "puzzle"] as const)("keeps the %s timer at zero while waiting for the first guess", async (mode) => {
  const ui = await setup(mode);
  expect(ui.state().startedAt).toBeNull();
  ui.advance(60_000);
  expect(ui.$(".game-run-clock-value").textContent).toBe("0:00.0");
  expect(ui.state().startedAt).toBeNull();
});

it.each(["flags", "flag-colors", "shapes", "capitals", "name-all", "spot-country"] as const)("accepts Enter with country-code shortcuts immediately in %s", async (mode) => {
  const ui = await setup(mode, ["CA", "ZA"]);
  for (let i = 0; i < 2; i++) {
    const challenge = privateChallenge(ui.service.ranked, ui.state());
    const code = mode === "name-all" ? ["CA", "ZA"][i]! : challenge.country!.code;
    const release = ui.holdMoves();
    const input = ui.$<HTMLInputElement>("#guess-input");
    input.value = code.split("").join("-"); input.dispatchEvent(new Event("input"));
    // Partial/code input must not start an automatic request that swallows Enter.
    expect(ui.fetcher.mock.calls.filter(([p]) => p === "/api/ranked/action")).toHaveLength(i);
    ui.$<HTMLFormElement>(".guess-form").dispatchEvent(new Event("submit", { cancelable: true }));
    expect(input.value).toBe("");
    expect(ui.$(".feedback").textContent).toContain(ui.countries.byCode.get(code)!.name);
    expect(ui.state().index).toBe(i); // Server has not answered yet.
    expect(ui.$(".shell-results")).toBeNull();
    release(); await vi.waitFor(() => expect(ui.state().index).toBe(i + 1));
    if (mode === "spot-country" && i === 0) await vi.waitFor(() => expect(ui.$(".anonymous-map-highlight")).not.toBeNull());
    ui.advance();
  }
  await ui.posted();
});

it.each(["flags", "flag-colors", "shapes", "codes", "capitals", "capital-recall", "name-all", "spot-country"] as const)("gives immediate typed-answer feedback in %s before a slow server response", async (mode) => {
  const ui = await setup(mode, ["CA", "ZA"]);
  const release = ui.holdMoves();
  ui.advance(60_000);
  const answer = ui.answer().answer!;
  const input = ui.$<HTMLInputElement>("#guess-input");
  input.value = answer; input.dispatchEvent(new Event("input"));
  expect(input.value).toBe("");
  expect(ui.$(".feedback").textContent).toContain(mode === "capital-recall" ? answer : privateChallenge(ui.service.ranked, ui.state()).country!.name);
  expect(ui.state().startedAt).toBeNull();
  expect(ui.$(".shell-results")).toBeNull();
  release(); await vi.waitFor(() => expect(ui.state().index).toBe(1));
  expect(ui.state().startedAt).toBe(160_000);
});

it("does not lose rapid Name All answers while earlier moves await verification", async () => {
  const ui = await setup("name-all", ["CA", "ZA"]);
  const release = ui.holdMoves();
  for (const name of ["Canada", "South Africa"]) {
    const input = ui.$<HTMLInputElement>("#guess-input"); input.value = name; input.dispatchEvent(new Event("input"));
    expect(input.value).toBe("");
  }
  expect(ui.$(".country-guess-score").textContent).toContain("2");
  expect(ui.state().index).toBe(0);
  expect(ui.$(".shell-results")).toBeNull();
  ui.advance(10_000); release();
  await vi.waitFor(() => expect(ui.state().status).toBe("complete"));
  expect(ui.state().found).toEqual(expect.arrayContaining(["CA", "ZA"]));
});

it("accepts a Street View country-code shortcut and shows correct feedback before verification returns", async () => {
  const ui = await setup("streetview-country", true);
  await vi.waitFor(() => expect(ui.$<HTMLInputElement>("#streetview-guess-input").disabled).toBe(false));
  const code = ui.answer().answer!;
  const release = ui.holdMoves();
  const input = ui.$<HTMLInputElement>("#streetview-guess-input");
  input.value = code.split("").join("-");
  ui.$<HTMLFormElement>(".streetview-guess-form").dispatchEvent(new Event("submit", { cancelable: true }));
  expect(input.value).toBe("");
  expect(ui.$(".feedback").textContent).toContain(`Correct — ${ui.countries.byCode.get(code)!.name}`);
  expect(ui.$(".streetview-points").textContent).toBe("3");
  expect(ui.state().index).toBe(0);
  expect(ui.$(".shell-results")).toBeNull();
  release(); await vi.waitFor(() => expect(ui.state().index).toBe(1));
});

it.each(["flags", "name-all", "spot-country", "streetview-country"] as const)("rolls back immediate %s feedback when verification fails, without posting", async (mode) => {
  const ui = await setup(mode, mode === "streetview-country");
  const input = ui.$<HTMLInputElement>(mode === "streetview-country" ? "#streetview-guess-input" : "#guess-input");
  await vi.waitFor(() => expect(input.disabled).toBe(false));
  const country = mode === "streetview-country" ? ui.countries.byCode.get(ui.answer().answer!)! : privateChallenge(ui.service.ranked, ui.state()).country!;
  ui.fetcher.mockImplementationOnce(async () => new Response(JSON.stringify({ error: "Verification failed for testing" }), { status: 400 }));
  input.value = country.name;
  ui.$<HTMLFormElement>(mode === "streetview-country" ? ".streetview-guess-form" : ".guess-form").dispatchEvent(new Event("submit", { cancelable: true }));
  expect(input.value).toBe("");
  await vi.waitFor(() => expect(ui.$(".feedback").textContent).toContain("Verification failed for testing"));
  expect(ui.state().index).toBe(0);
  expect(ui.$(".shell-results")).toBeNull();
  expect(ui.fetcher.mock.calls.some(([path]) => path === "/api/leaderboard")).toBe(false);
  if (mode === "streetview-country") expect(ui.$(".streetview-points").textContent).toBe("0");
  // The same answer must work after rollback, rather than being treated as already found.
  input.value = country.name;
  ui.$<HTMLFormElement>(mode === "streetview-country" ? ".streetview-guess-form" : ".guess-form").dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.waitFor(() => expect(ui.state().index).toBe(1));
});

const clueOf = (root: ParentNode) => root.querySelector<HTMLElement>(".flag-slot > :not(.is-early)")!;
const type = (input: HTMLInputElement, value: string) => { input.value = value; input.dispatchEvent(new Event("input")); };

it.each(["flags", "shapes"] as const)("shows the next %s clue, already loaded, before the server has checked the last answer", async (mode) => {
  const ui = await setup(mode, ["CA", "ZA", "BR"]);
  const next = ui.state().next!;
  const early = ui.$(".flag-slot > .is-early");
  expect(early.getAttribute("aria-hidden")).toBe("true");
  const release = ui.holdMoves();
  type(ui.$("#guess-input"), ui.answer().answer!);
  expect(ui.state().index).toBe(0); // The server has not answered yet.
  expect(clueOf(ui.screen.element)).toBe(early); // The same element, so nothing is downloaded again.
  expect(early.hasAttribute("aria-hidden")).toBe(false);
  expect(ui.$(".round-line").textContent).toBe("2 of 3");
  release(); await vi.waitFor(() => expect(ui.state().index).toBe(1));
  expect(ui.state().question!.id).toBe(next.id);
  await vi.waitFor(() => expect(ui.$(".flag-slot > .is-early")).not.toBeNull());
  expect(clueOf(ui.screen.element)).toBe(early);
});

it.each(["codes", "capitals"] as const)("shows the next %s clue before the server has checked the last answer", async (mode) => {
  const ui = await setup(mode, ["CA", "ZA"]);
  const release = ui.holdMoves();
  type(ui.$("#guess-input"), ui.answer().answer!);
  expect(ui.state().index).toBe(0);
  expect(clueOf(ui.screen.element).textContent).toBe(ui.state().next!.text);
  release(); await vi.waitFor(() => expect(ui.state().index).toBe(1));
});

it.each(["spot-country", "click-country"] as const)("asks for the next country in %s before the server has checked the last one", async (mode) => {
  const ui = await setup(mode, ["CA", "ZA"]);
  const release = ui.holdMoves();
  const highlighted = ui.$(".anonymous-map-highlight");
  const code = privateChallenge(ui.service.ranked, ui.state()).country!.code;
  if (mode === "spot-country") {
    type(ui.$("#guess-input"), ui.answer().answer!);
    expect(ui.$(".anonymous-map-highlight")).not.toBeNull();
    expect(ui.$(".anonymous-map-highlight")).not.toBe(highlighted);
  } else {
    ui.$(`.world-map-country[data-country-id='${ui.countries.byCode.get(code)!.id}']`).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(ui.$(".answer-panel h1").textContent).toBe(`Find ${code === "CA" ? "South Africa" : "Canada"}`);
  }
  expect(ui.state().index).toBe(0);
  release(); await vi.waitFor(() => expect(ui.state().index).toBe(1));
});

it.each(["flags", "spot-country"] as const)("keeps an answer to the next clue in %s that is typed before the last one is checked", async (mode) => {
  const ui = await setup(mode, ["CA", "ZA"]);
  const first = privateChallenge(ui.service.ranked, ui.state()).country!.name;
  const release = ui.holdMoves();
  const input = ui.$<HTMLInputElement>("#guess-input");
  type(input, first);
  type(input, first === "Canada" ? "South Africa" : "Canada");
  expect(input.value).not.toBe("");
  ui.advance(5_000); release();
  await vi.waitFor(() => expect(ui.state().status).toBe("complete"));
  expect(ui.state().wrongAnswers).toBe(0);
});

it("moves on at once when passing, then names what was passed", async () => {
  const ui = await setup("flags", ["CA", "ZA", "BR"]);
  const early = ui.$(".flag-slot > .is-early");
  const passed = privateChallenge(ui.service.ranked, ui.state()).country!.name;
  const release = ui.holdMoves();
  type(ui.$("#guess-input"), "half an ans");
  ui.button("Pass").click();
  expect(clueOf(ui.screen.element)).toBe(early);
  expect(ui.$<HTMLInputElement>("#guess-input").value).toBe("");
  release();
  await vi.waitFor(() => expect(ui.$(".feedback").textContent).toContain(`Skipped — that was ${passed}`));
  expect(clueOf(ui.screen.element)).toBe(early);
});

it("says a guess is wrong at once and counts it once", async () => {
  const ui = await setup("flags", ["CA", "ZA"]);
  const release = ui.holdMoves();
  ui.$<HTMLInputElement>("#guess-input").value = "Narnia"; ui.button("Guess").click();
  expect(ui.$(".feedback").textContent).toContain("Not quite");
  type(ui.$("#guess-input"), ui.answer().answer!); // A right answer doesn't wait for the wrong one to be checked.
  expect(ui.$(".round-line").textContent).toBe("2 of 2");
  release(); await vi.waitFor(() => expect(ui.state().index).toBe(1));
  expect(ui.state().wrongAnswers).toBe(1);
});

it("goes back to the question if an answer never reaches the server, and carries on if only the reply was lost", async () => {
  const ui = await setup("flags", ["CA", "ZA", "BR"]);
  const send = ui.fetcher.getMockImplementation()!;
  const first = clueOf(ui.screen.element).getAttribute("src");
  ui.fetcher.mockImplementationOnce(async () => { throw new Error("The connection dropped."); });
  type(ui.$("#guess-input"), ui.answer().answer!);
  expect(clueOf(ui.screen.element).getAttribute("src")).not.toBe(first);
  await vi.waitFor(() => expect(ui.$(".feedback").textContent).toContain("The connection dropped."));
  expect(clueOf(ui.screen.element).getAttribute("src")).toBe(first);
  expect(ui.$(".round-line").textContent).toBe("1 of 3");

  ui.fetcher.mockImplementationOnce(async (path, init) => { await send(path, init); throw new Error("The connection dropped."); });
  type(ui.$("#guess-input"), ui.answer().answer!);
  await vi.waitFor(() => expect(ui.state().index).toBe(1));
  const second = clueOf(ui.screen.element).getAttribute("src");
  type(ui.$("#guess-input"), ui.answer().answer!);
  await vi.waitFor(() => expect(ui.state().index).toBe(2));
  expect(second).not.toBe(first);
  expect(ui.$(".feedback").textContent).not.toContain("dropped");
});
