// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMapTapScreen, MAP_TAP_BEST_RUN_KEY, MAP_TAP_RUN_LENGTH } from "../src/ui/screens/MapTapScreen";
import type { PinMapOptions } from "../src/ui/components/PinMap";
import { MAP_TAP_CATEGORY_OPTIONS, type MapTapCategory, type MapTapGuessResult, type MapTapLocation } from "../src/core/maptap";
import type { ShellContext } from "../src/ui/shell/types";
import { MAP_TAP_ATTEMPT_TARGETS } from "../src/core/leaderboards";
import { RANKED_LEAVE_MESSAGE, type PostRankedAttempt } from "../src/ui/screens/rankedAttempt";

const screens: ReturnType<typeof createMapTapScreen>[] = [];
afterEach(() => { for (const screen of screens.splice(0)) screen.destroy(); document.body.replaceChildren(); localStorage.clear(); });

function stubShell(overrides: Partial<ShellContext> = {}): ShellContext {
  return { openSection() {}, goHome() {}, goBack() {}, openGame() {}, openGamePicker() {}, openCountry() {}, openLeaderboards() {}, openAccount() {}, controls: document.createElement("div"), confirmLeave: async () => true, signedIn: () => false, storage: localStorage, ...overrides };
}

const target = (i: number): MapTapLocation => ({ id: `t${i}`, name: `Target ${i}`, category: "city", lat: i, lng: i, difficulty: "easy", wikiSlug: `T${i}` });

function setup(options: { daily?: boolean; shell?: Partial<ShellContext>; start?: boolean; ranked?: boolean; postAttempt?: PostRankedAttempt } = {}) {
  let guess: (point: { lat: number; lng: number }) => void = () => {};
  let round = 0;
  const globe = { element: document.createElement("div"), reset: vi.fn(), reveal: vi.fn(), setAcceptingGuesses: vi.fn() };
  const validateGuess = vi.fn(async ({ targetId }: { targetId: string }): Promise<MapTapGuessResult> => {
    const index = Number(targetId.slice(1));
    return { target: target(index), guess: { lat: 0, lng: 0 }, distanceKm: 100 * (index + 1), score: 1000 + index * 100, maxScore: 5000, decayKm: 1000, toleranceKm: 25 };
  });
  const onComplete = vi.fn();
  const fetchRound = vi.fn(async (filters: { category?: MapTapCategory | ""; difficulty?: string } = {}) => {
    const t = target(round++);
    return { id: t.id, name: t.name, category: filters.category || t.category, difficulty: t.difficulty };
  });
  const screen = createMapTapScreen({
    shell: stubShell(options.shell),
    storage: localStorage,
    onGameModeChange() {},
    onHome: vi.fn(),
    ...(options.ranked ? { run: "timed" as const } : {}),
    ...(options.daily ? { dailyChallenge: { date: "2026-09-27", target: target(3), onComplete, progress: { round: 9, total: 10 } } } : {}),
  }, {
    createMap: (o: PinMapOptions) => { guess = o.onGuess; return globe; },
    createInfoOverlay: () => ({ element: document.createElement("div"), show: vi.fn(), hide: vi.fn() }),
    fetchRound,
    validateGuess,
    fetchSummary: vi.fn(async () => null),
    ...(options.postAttempt ? { postAttempt: options.postAttempt } : {}),
  });
  screens.push(screen);
  document.body.append(screen.element);
  const $ = <T extends Element = HTMLElement>(selector: string) => screen.element.querySelector<T>(selector);
  const $$ = (selector: string) => screen.element.querySelectorAll(selector);
  const ready = () => vi.waitFor(() => expect($(".maptap-target")?.textContent).not.toContain("Loading"));
  const start = () => $<HTMLButtonElement>(".maptap-start-action")!.click();
  // Practice opens on the category setup; most tests just want a run going.
  if (!options.daily && !options.ranked && options.start !== false) start();
  return { screen, globe, validateGuess, fetchRound, onComplete, $, $$, ready, start, pin: async () => { guess({ lat: 1, lng: 1 }); await vi.waitFor(() => expect($(".maptap-result-panel")?.hidden).toBe(false)); } };
}

/** The run's numbers in the middle of the bar. */
const barStats = (root: ParentNode): (string | null)[] => [...root.querySelectorAll(".shell-gamebar-stats .stat-value")].map((value) => value.textContent);

/** Picks a row of the ⋯ menu. */
function chooseFromMenu(root: ParentNode, words: string): void {
  root.querySelector<HTMLButtonElement>(".shell-gamebar-more")!.click();
  [...root.querySelectorAll<HTMLButtonElement>(".shell-menu button")].find((row) => row.textContent === words)!.click();
}

describe("MapTap practice run", () => {
  it("renders in the GameBar layout as a practice run", async () => {
    const ui = setup();
    await ui.ready();
    expect(ui.screen.element.dataset.shell).toBe("game");
    expect(ui.$(".shell-gamebar .shell-switcher-name")?.textContent).toBe("MapTap");
    expect(ui.$(".shell-run-pill")?.dataset.run).toBe("practice");
    expect(barStats(ui.screen.element)[0]).toBe("1 of 10");
  });

  it("offers no second try once the answer is revealed, so a target can't be re-pinned", async () => {
    const ui = setup();
    await ui.ready();
    expect(ui.$<HTMLButtonElement>(".maptap-reset")?.disabled).toBe(false);
    await ui.pin();
    // "Try again" only appears when a target fails to load, never beside an answer.
    expect(ui.$<HTMLButtonElement>(".maptap-reset")?.hidden).toBe(true);
    expect(ui.$(".maptap-result-panel")?.hidden).toBe(false);
    expect(ui.globe.setAcceptingGuesses).toHaveBeenLastCalledWith(false);
  });

  it("ends after 10 targets on a results screen with the total, targets and a local best", async () => {
    const ui = setup();
    for (let i = 0; i < MAP_TAP_RUN_LENGTH; i++) {
      await ui.ready();
      await ui.pin();
      expect(barStats(ui.screen.element)[1]).toBe((Array.from({ length: i + 1 }, (_, k) => 1000 + k * 100).reduce((a, b) => a + b, 0)).toLocaleString("en-US"));
      const next = ui.$<HTMLButtonElement>(".maptap-result-panel .primary-action")!;
      expect(next.textContent).toBe(i === MAP_TAP_RUN_LENGTH - 1 ? "See results" : "Next target");
      next.click();
    }
    expect(ui.validateGuess).toHaveBeenCalledTimes(MAP_TAP_RUN_LENGTH);
    const stage = ui.$(".gb-results-stage")!;
    expect(stage.hidden).toBe(false);
    expect(ui.$(".maptap-layout")?.hidden).toBe(true);
    expect(stage.querySelector(".shell-results-stat.is-hero strong")?.textContent).toBe("14,500");
    expect(stage.querySelectorAll(".gb-run-row")).toHaveLength(10);
    expect(stage.textContent).toContain("Average distance");
    expect(stage.textContent).toContain("Best round");
    expect(localStorage.getItem(MAP_TAP_BEST_RUN_KEY)).toBe("14500");

    stage.querySelector<HTMLButtonElement>(".shell-results-primary")!.click();
    expect(stage.hidden).toBe(true);
    await ui.ready();
    expect(barStats(ui.screen.element)).toEqual(["1 of 10", "0"]);
  });

  it("asks before leaving part-way through a run", async () => {
    const confirmLeave = vi.fn(async (_message: string) => false);
    const goBack = vi.fn();
    const ui = setup({ shell: { confirmLeave, goBack } });
    await ui.ready();
    ui.$<HTMLButtonElement>(".shell-gamebar-back")!.click();
    await Promise.resolve();
    expect(confirmLeave).not.toHaveBeenCalled();
    expect(goBack).toHaveBeenCalledWith("play");
    await ui.pin();
    ui.$<HTMLButtonElement>(".shell-gamebar-back")!.click();
    await vi.waitFor(() => expect(confirmLeave).toHaveBeenCalledOnce());
    expect(String(confirmLeave.mock.calls[0]?.[0])).toContain("1 of 10 targets");
    expect(goBack).toHaveBeenCalledOnce();
  });

  it("uses the focus layout with whole-daily progress inside the daily challenge", async () => {
    const ui = setup({ daily: true });
    await ui.ready();
    expect(ui.screen.element.dataset.shell).toBe("focus");
    expect(ui.$(".shell-gamebar")).toBeNull();
    expect(ui.$(".shell-focusbar .daily-round-label")?.textContent).toBe("Round 9 of 10");
    await ui.pin();
    const next = ui.$<HTMLButtonElement>(".maptap-result-panel .primary-action")!;
    expect(next.textContent).toBe("Next");
    next.click();
    expect(ui.onComplete).toHaveBeenCalledOnce();
  });
});

describe("MapTap category setup", () => {
  const check = (ui: ReturnType<typeof setup>, category: MapTapCategory, checked: boolean) => {
    const input = ui.$<HTMLInputElement>(`.maptap-category-option input[value="${category}"]`)!;
    input.checked = checked;
    input.dispatchEvent(new Event("change"));
  };

  it("opens on the setup panel and only starts a run from it", async () => {
    const ui = setup({ start: false });
    expect(ui.$(".maptap-setup")?.hidden).toBe(false);
    expect(ui.$(".maptap-play-panel")?.hidden).toBe(true);
    expect(ui.$$(".maptap-category-option")).toHaveLength(MAP_TAP_CATEGORY_OPTIONS.length);
    expect(ui.fetchRound).not.toHaveBeenCalled();

    ui.$<HTMLButtonElement>(".maptap-toggle-all")!.click();
    expect(ui.$(".maptap-selection-summary")?.textContent).toBe("Choose at least one category to start.");
    expect(ui.$<HTMLButtonElement>(".maptap-start-action")?.disabled).toBe(true);
    expect(ui.$(".maptap-toggle-all")?.textContent).toBe("Select all");
  });

  it("starts a 10-target run that only draws from the selected categories", async () => {
    const ui = setup({ start: false });
    ui.$<HTMLButtonElement>(".maptap-toggle-all")!.click();
    check(ui, "ocean", true);
    check(ui, "mountain-range", true);
    expect(ui.$(".maptap-selection-summary")?.textContent).toMatch(/locations across 2 categories$/);
    ui.start();
    expect(ui.$(".maptap-setup")?.hidden).toBe(true);
    expect(ui.$(".maptap-play-panel")?.hidden).toBe(false);

    for (let i = 0; i < MAP_TAP_RUN_LENGTH; i++) {
      await ui.ready();
      expect(ui.$(".maptap-prompt-meta")?.textContent).toMatch(/^(Ocean or sea|Mountain range), /);
      await ui.pin();
      ui.$<HTMLButtonElement>(".maptap-result-panel .primary-action")!.click();
    }
    const categories = new Set(ui.fetchRound.mock.calls.map(([filters]) => filters?.category));
    expect([...categories].sort()).toEqual(["mountain-range", "ocean"]);

    // Play again keeps the same selection; the results card also offers changing it.
    const stage = ui.$(".gb-results-stage")!;
    expect(stage.hidden).toBe(false);
    expect(stage.textContent).toContain("Change categories");
    ui.fetchRound.mockClear();
    stage.querySelector<HTMLButtonElement>(".shell-results-primary")!.click();
    await ui.ready();
    expect(ui.$(".maptap-setup")?.hidden).toBe(true);
    expect(barStats(ui.screen.element)[0]).toBe("1 of 10");
    expect(["mountain-range", "ocean"]).toContain(ui.fetchRound.mock.calls[0]?.[0]?.category);
  });

  it("confirms before Change categories discards a run in progress", async () => {
    const confirmLeave = vi.fn(async (_message: string) => false);
    const ui = setup({ shell: { confirmLeave } });
    await ui.ready();
    // Nothing scored yet: straight back to setup, no prompt.
    chooseFromMenu(ui.screen.element, "Change categories");
    await vi.waitFor(() => expect(ui.$(".maptap-setup")?.hidden).toBe(false));
    expect(confirmLeave).not.toHaveBeenCalled();

    ui.start();
    await ui.ready();
    await ui.pin();
    ui.$<HTMLButtonElement>(".maptap-result-panel .primary-action")!.click();
    await ui.ready();
    chooseFromMenu(ui.screen.element, "Change categories");
    await vi.waitFor(() => expect(confirmLeave).toHaveBeenCalledOnce());
    expect(String(confirmLeave.mock.calls[0]?.[0])).toContain("1 of 10 targets");
    expect(String(confirmLeave.mock.calls[0]?.[0])).toContain("discards");
    // Declined: the run carries on.
    expect(ui.$(".maptap-play-panel")?.hidden).toBe(false);
    expect(barStats(ui.screen.element)[0]).toBe("2 of 10");

    confirmLeave.mockResolvedValueOnce(true);
    chooseFromMenu(ui.screen.element, "Change categories");
    await vi.waitFor(() => expect(ui.$(".maptap-setup")?.hidden).toBe(false));
    ui.start();
    await ui.ready();
    expect(barStats(ui.screen.element)).toEqual(["1 of 10", "0"]);
  });

  it("skips setup in the daily challenge", async () => {
    const ui = setup({ daily: true });
    await ui.ready();
    expect(ui.$(".maptap-setup")?.hidden).toBe(true);
    expect(ui.$(".maptap-play-panel")?.hidden).toBe(false);
    expect(ui.screen.element.textContent).not.toContain("Change categories");
    expect(ui.fetchRound).not.toHaveBeenCalled();
  });
});

describe("MapTap ranked attempt", () => {
  const playAll = async (ui: ReturnType<typeof setup>) => {
    for (let i = 0; i < MAP_TAP_ATTEMPT_TARGETS; i++) {
      await ui.ready();
      await ui.pin();
      ui.$<HTMLButtonElement>(".maptap-result-panel .primary-action")!.click();
    }
  };

  it("skips setup and plays the fixed attempt: every category and difficulty, standard scoring", async () => {
    const ui = setup({ ranked: true });
    await ui.ready();
    expect(ui.$(".maptap-setup")?.hidden).toBe(true);
    expect(ui.$(".maptap-play-panel")?.hidden).toBe(false);
    expect(ui.$(".shell-menu")?.textContent).not.toContain("Change categories");
    const pill = ui.$(".shell-run-pill")!;
    expect(pill.dataset.run).toBe("timed");
    expect(pill.querySelector(".shell-run-label")?.textContent).toBe("Ranked");
    expect(pill.querySelector(".shell-run-clock")?.childElementCount).toBe(0);
    expect(barStats(ui.screen.element)[0]).toBe(`1 of ${MAP_TAP_ATTEMPT_TARGETS}`);
    await ui.pin();
    expect(ui.validateGuess.mock.calls[0]?.[0]).toMatchObject({ decayKm: 1000 });
    // No difficulty filter and no adaptive ramp: every round asks for "any difficulty".
    expect(ui.fetchRound.mock.calls.every(([filters]) => filters?.difficulty === "")).toBe(true);
    const categories = new Set(ui.fetchRound.mock.calls.map(([filters]) => filters?.category));
    expect(categories.size).toBeGreaterThan(0);
    // The ⋯ menu has no Restart / Change categories (an attempt can't be rerolled).
    ui.$<HTMLButtonElement>(".shell-gamebar-more")!.click();
    const menu = ui.$(".shell-menu")!.textContent ?? "";
    expect(menu).not.toContain("Restart run");
    expect(menu).not.toContain("Change categories");
  });

  it("leaves the adaptive skill untouched", async () => {
    localStorage.clear();
    const ui = setup({ ranked: true });
    const before = JSON.stringify({ ...localStorage });
    await ui.ready();
    await ui.pin();
    ui.$<HTMLButtonElement>(".maptap-result-panel .primary-action")!.click();
    await ui.ready();
    await ui.pin();
    expect(JSON.stringify({ ...localStorage })).toBe(before);
  });

  it("asks before leaving, from the first target", async () => {
    const confirmLeave = vi.fn(async (_message: string) => false);
    const goBack = vi.fn();
    const ui = setup({ ranked: true, shell: { confirmLeave, goBack } });
    await ui.ready();
    ui.$<HTMLButtonElement>(".shell-gamebar-back")!.click();
    await vi.waitFor(() => expect(confirmLeave).toHaveBeenCalledWith(RANKED_LEAVE_MESSAGE, expect.anything()));
    expect(goBack).not.toHaveBeenCalled();
  });

  it("ends on the ranked results card: total posted, guest rank, Try again, View leaderboard, Practise", async () => {
    const postAttempt = vi.fn<PostRankedAttempt>(async () => ({ serverAccepted: null, rank: 4 }));
    const openLeaderboards = vi.fn();
    const openGame = vi.fn();
    const ui = setup({ ranked: true, postAttempt, shell: { openLeaderboards, openGame } });
    await playAll(ui);
    const stage = ui.$(".gb-results-stage")!;
    expect(stage.hidden).toBe(false);
    expect(stage.querySelector(".shell-results-kicker")?.textContent).toBe("MapTap · Ranked attempt");
    expect(stage.querySelector(".shell-results-stat.is-hero strong")?.textContent).toBe("14,500");
    expect(postAttempt).toHaveBeenCalledWith({ gameMode: "map-tap", variant: "", value: 14500, isLoggedIn: false });
    await vi.waitFor(() => expect(stage.querySelector(".shell-results-sub")?.textContent).toBe("That would place #4 on the board. Sign in to post your score to the leaderboard."));
    expect(stage.querySelector(".game-results-signin")).not.toBeNull();
    expect(stage.querySelectorAll(".gb-run-row")).toHaveLength(MAP_TAP_ATTEMPT_TARGETS);
    expect(stage.textContent).toContain("Share");
    expect(stage.textContent).not.toContain("Change categories");

    [...stage.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("View leaderboard"))!.click();
    expect(openLeaderboards).toHaveBeenCalledWith("map-tap");
    const cross = stage.querySelector<HTMLButtonElement>(".shell-results-cross")!;
    expect(cross.textContent).toContain("Practise this mode");
    cross.click();
    expect(openGame).toHaveBeenCalledWith("map-tap", "practice");

    const primary = stage.querySelector<HTMLButtonElement>(".shell-results-primary")!;
    expect(primary.textContent).toBe("Try again");
    primary.click();
    await ui.ready();
    expect(ui.$(".maptap-setup")?.hidden).toBe(true);
    expect(barStats(ui.screen.element)[0]).toBe(`1 of ${MAP_TAP_ATTEMPT_TARGETS}`);
  });

  it("tells a signed-in player their rank once posted", async () => {
    const postAttempt = vi.fn<PostRankedAttempt>(async () => ({ serverAccepted: true, rank: 2 }));
    const ui = setup({ ranked: true, postAttempt, shell: { signedIn: () => true } });
    await playAll(ui);
    expect(postAttempt).toHaveBeenCalledWith(expect.objectContaining({ isLoggedIn: true, value: 14500 }));
    await vi.waitFor(() => expect(ui.$(".gb-results-stage .shell-results-sub")?.textContent).toBe("Posted to the leaderboard — you're #2."));
  });

  it("practice results cross-link to a ranked attempt", async () => {
    const openLeaderboards = vi.fn();
    const ui = setup({ shell: { openLeaderboards } });
    await playAll(ui);
    const cross = ui.$<HTMLButtonElement>(".gb-results-stage .shell-results-cross")!;
    expect(cross.textContent).toBe("Play a ranked attempt");
    cross.click();
    expect(openLeaderboards).toHaveBeenCalledWith("map-tap");
  });
});
