// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { indexCountries, rawCountries } from "../src/core/countries";
import { createLandingScreen } from "../src/ui/screens/LandingScreen";
import type { ShellContext } from "../src/ui/shell/types";
import { createDailyResultSave, dailyProgressKey, dailySaveKey } from "../src/storage/dailySave";
import { getLocalDailyDate } from "../src/core/dailyChallenge";
import { mergeAccountDaily, untilNextDaily } from "../src/ui/screens/LandingScreen";

const countryIndex = indexCountries(rawCountries);
const screens: ReturnType<typeof createLandingScreen>[] = [];
const values = new Map<string, string>();
const storage: Storage = {
  get length() { return values.size; },
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => { values.set(key, value); },
  removeItem: (key) => { values.delete(key); },
  clear: () => values.clear(),
  key: (index) => [...values.keys()][index] ?? null,
};
function shell(): ShellContext {
  return { openDailyPuzzle: vi.fn(), openSection: vi.fn(), goHome: vi.fn(), goBack: vi.fn(), openGame: vi.fn(), openGamePicker: vi.fn(), openCountry: vi.fn(), openLeaderboards: vi.fn(), openAccount: vi.fn(), controls: document.createElement("div"), confirmLeave: vi.fn(async () => true), signedIn: () => false };
}
async function mount() {
  const navigation = shell();
  const onOpenGroup = vi.fn();
  let screen!: ReturnType<typeof createLandingScreen>;
  await act(async () => {
    screen = createLandingScreen({ shell: navigation, countryIndex, storage, onOpenGroup });
    screens.push(screen);
    document.body.append(screen.element);
  });
  return { screen, navigation, onOpenGroup };
}
async function click(selector: string) {
  const button = document.querySelector<HTMLButtonElement>(selector);
  expect(button).not.toBeNull();
  await act(async () => button!.click());
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ entries: [] }), { status: 200 })));
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("pointer: fine"), media: query, addEventListener() {}, removeEventListener() {} }));
  storage.clear();
});
afterEach(async () => {
  await act(async () => { screens.splice(0).forEach((screen) => screen.destroy()); });
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Landing game list", () => {
  it("opens games straight from their flags", async () => {
    const { navigation } = await mount();
    expect(document.querySelectorAll(".pole")).toHaveLength(17);
    await click('[data-testid="picker-mode-capitals"]');
    expect(navigation.openGame).toHaveBeenCalledWith("capitals", "practice");
    await click('[data-testid="picker-mode-name-all"]');
    expect(navigation.openGame).toHaveBeenLastCalledWith("name-all", "practice");
  });

  it("opens multiplayer, the Academy and the boards from the lower section", async () => {
    const { navigation } = await mount();
    await click('[data-testid="card-multiplayer"]');
    expect(navigation.openSection).toHaveBeenCalledWith("multiplayer");
    await click('[data-testid="button-academy"]');
    expect(navigation.openSection).toHaveBeenCalledWith("learn");
    await click('[data-testid="button-all-boards"]');
    expect(navigation.openSection).toHaveBeenCalledWith("leaderboards");
    expect(document.querySelectorAll(".learn-r")).toHaveLength(3);
  });

  it("opens the selected region directly from its flag preview", async () => {
    const { onOpenGroup } = await mount();
    expect(document.querySelectorAll(".learn-r .region-flags img")).toHaveLength(9);
    await click(".home-lessons li:nth-child(2) .learn-r");
    expect(onOpenGroup).toHaveBeenCalledWith("north-america-headliners");
  });
});

describe("Landing daily challenge", () => {
  const today = getLocalDailyDate();
  const text = () => document.querySelector('[data-testid="landing-daily"]')!.textContent ?? "";

  it("opens games from the library and today's puzzles from the daily column", async () => {
    const { navigation } = await mount();
    const hero = document.querySelector('[data-testid="landing-daily"]')!;
    expect(hero.getAttribute("data-state")).toBe("new");
    expect(document.querySelector("h1")?.id).toBe("landing-daily-title");
    expect(hero.compareDocumentPosition(document.querySelector("#games")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await click('[data-testid="button-daily-play"]');
    expect(navigation.openSection).toHaveBeenCalledWith("daily");
    await click('[data-testid="button-daily-overland"]');
    expect(navigation.openDailyPuzzle).toHaveBeenCalledWith("overland");
  });

  it("offers to continue a daily in progress, whichever account it belongs to", async () => {
    storage.setItem(dailyProgressKey("user-1"), JSON.stringify({ version: 1, date: today, seed: `daily:${today}`, stage: "prompt", roundIndex: 5, score: 40, marks: [], hintsUsed: 0, elapsedMs: 60_000 }));
    await mount();
    expect(document.querySelector('[data-testid="landing-daily"]')!.getAttribute("data-state")).toBe("in-progress");
    expect(document.querySelector('[data-testid="button-daily-play"]')!.textContent).toContain("Continue · round 6 of 10");
  });

  it("shows today's score grid, a share button and when the next one starts once done", async () => {
    const marks = ["correct", "correct", "hint", "correct", "miss", "correct", "correct", "correct", "hint", "correct"] as const;
    storage.setItem(dailySaveKey(today, "user-1"), JSON.stringify(createDailyResultSave({ date: today, seed: `daily:${today}`, score: 82, timeMs: 140_000, hintsUsed: 2, marks: [...marks] })));
    const { navigation } = await mount();
    expect(document.querySelector('[data-testid="landing-daily"]')!.getAttribute("data-state")).toBe("done");
    expect(text()).toContain("You’ve finished today’s challenge.");
    expect(text()).toContain("82/100");
    expect(text()).toContain("Next in");
    expect(document.querySelectorAll(".landing-daily-grid li.is-hint")).toHaveLength(2);
    expect(document.querySelector('[data-testid="daily-streak"]')?.textContent).toContain("1 day");
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await click('[data-testid="button-daily-share"]');
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/Score: 82\/100[\s\S]*view=daily-challenge&ref=share/)));
    await click('[data-testid="button-daily-result"]');
    expect(navigation.openSection).toHaveBeenCalledWith("daily");
  });

  it("counts down to local midnight", () => {
    expect(untilNextDaily(new Date(2026, 9, 28, 14, 48))).toBe("9h 12m");
    expect(untilNextDaily(new Date(2026, 9, 28, 23, 59, 30))).toBe("1m");
  });

  it("shows each round's actual points, including partial credit", async () => {
    const scores = [10, 10, 10, 8, 0, 0, 8, 0, 0, 0];
    storage.setItem(dailySaveKey(today), JSON.stringify(createDailyResultSave({
      date: today, seed: `daily:${today}`, score: 46, timeMs: 49_000, hintsUsed: 0,
      marks: scores.map((value) => value === 10 ? "correct" : value ? "hint" : "miss"),
      rounds: scores.map((points) => ({
        categoryId: "flags", countryCode: "GB", points, hintsUsed: 0,
        wrongGuesses: points === 8 ? 1 : 0, missed: points === 0,
      })),
    })));
    await mount();
    const rounds = document.querySelectorAll(".landing-daily-grid li");
    expect([...rounds].map((round) => round.textContent)).toEqual(scores.map(String));
    expect(rounds[3]?.getAttribute("aria-label")).toBe("Round 4: 8 of 10 points");
  });
});

describe("mergeAccountDaily", () => {
  const local = { done: false, roundsPlayed: 3, streak: 2, result: null };
  const today = { date: "2026-10-30", seed: "s", score: 74, timeMs: 90_000, hintsUsed: 0, marks: ["correct", "miss"] as const, shareText: "", completedAt: 1 };

  it("marks today done from the account when this device never played it", () => {
    const merged = mergeAccountDaily(local, { history: [today], streak: 7, best: null, friendsToday: [] }, "2026-10-30");
    expect(merged).toMatchObject({ done: true, roundsPlayed: 0, streak: 7 });
    expect(merged.result?.score).toBe(74);
    expect(merged.result?.shareText).toContain("74");
  });

  it("keeps the device's progress when the account hasn't finished today", () => {
    expect(mergeAccountDaily(local, { history: [], streak: 1, best: null, friendsToday: [] }, "2026-10-30")).toEqual({ ...local, streak: 2 });
    expect(mergeAccountDaily(local, null, "2026-10-30")).toBe(local);
  });
});
