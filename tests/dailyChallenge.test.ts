import { describe, expect, it } from "vitest";
import { createDailyChallenge, createDailyChallengeWithoutOverland, createDailyShareText, DAILY_PROMPT_COUNTRY_COUNT, dailyRoundMark, formatDailyTime, scoreDailyMapTapRound, scoreDailyOverlandRound, scoreDailyRound, parseDailyRoundResults } from "../src/core/dailyChallenge";
import { DAILY_THEMES, DAILY_THEME_ROTATION_START, dailyThemeForDate } from "../src/core/dailyThemes";
import { createOverlandRound, guessOverland, hintOverland, overlandGraph, overlandRouteBetween, revealOverland, type OverlandRound } from "../src/core/overland";
import { indexCountries, rawCountries } from "../src/core/countries";
import { fameTier } from "../src/core/countries/fame";
import { createGameEngine } from "../src/core/game";
import { createSoloSave, hydrateGameState } from "../src/storage/localSave";
import { streetViewCountryRounds, streetViewLocationKey, streetViewRoundForReplay, streetViewRoundId } from "../src/core/streetview";
import { DAILY_STREET_VIEW_ROTATION_START } from "../src/core/streetview/dailyRotation";
import { findMapTapLocation } from "../src/core/maptap/locations";

describe("daily challenge", () => {
  it("selects the same daily rounds for the same date", () => {
    const index = indexCountries(rawCountries);
    const first = createDailyChallenge(index, "2026-06-11");
    const second = createDailyChallenge(index, "2026-06-11");

    expect(first.seed).toBe("daily:2026-06-11");
    expect(first.categoryIds).toEqual(["flags", "shapes", "capitals", "pick-country", "spot-country"]);
    // Round 8 is an Overland route, so the prompt stage keeps the first seven rounds.
    expect(first.countryIds).toHaveLength(DAILY_PROMPT_COUNTRY_COUNT - 1);
    expect(first.overlandRoute).toBeDefined();
    expect(first.mapTapTargetId).toBeTruthy();
    expect(first.streetViewCountryCode).toBeTruthy();
    expect(second).toEqual(first);
  });

  it("keeps eight prompt rounds and no Overland route for dailies started before it", () => {
    const index = indexCountries(rawCountries);
    const old = createDailyChallengeWithoutOverland(index, "2026-10-14");
    expect(old.promptSlots!.map((slot) => slot.categoryId).at(-1)).toBe("spot-country");
    expect(old.countryIds).toHaveLength(DAILY_PROMPT_COUNTRY_COUNT);
    expect(old.overlandRoute).toBeUndefined();
    expect(createDailyChallenge(index, "2026-10-14").promptSlots!.slice(0, 7)).toEqual(old.promptSlots!.slice(0, 7));
  });

  it("scores the Overland round on the daily's scale, counting extra guesses as wrong ones", () => {
    const graph = overlandGraph();
    const route = overlandRouteBetween("PT", "PL")!;
    const play = (round: OverlandRound, ...codes: string[]) => codes.reduce((current, code) => (guessOverland(graph, current, code) as { round: OverlandRound }).round, round);
    const perfect = scoreDailyOverlandRound(play(createOverlandRound(route), "ES", "FR", "DE"));
    expect(perfect).toEqual({ categoryId: "overland", targetId: "PT-PL", points: 10, hintsUsed: 0, wrongGuesses: 0, missed: false });
    expect(dailyRoundMark(perfect)).toBe("correct");
    const hinted = (hintOverland(graph, play(createOverlandRound(route), "IT")) as { round: OverlandRound }).round;
    const slow = scoreDailyOverlandRound(play(hinted, "ES", "FR", "DE"));
    expect(slow).toMatchObject({ points: scoreDailyRound(1, false, 1), hintsUsed: 1, wrongGuesses: 1 });
    expect(dailyRoundMark(slow)).toBe("hint");
    const missed = scoreDailyOverlandRound(revealOverland(createOverlandRound(route)));
    expect(missed).toMatchObject({ points: 0, missed: true });
    expect(dailyRoundMark(missed)).toBe("miss");
    expect(parseDailyRoundResults([perfect, slow, missed])).toEqual([perfect, slow, missed]);
    for (const targetId of ["PT-XX", "PT", "pt-pl", "ES-FR", "JP-PL"]) expect(parseDailyRoundResults([{ ...perfect, targetId }])).toBeNull();
  });

  it("changes the selection when the date changes", () => {
    const index = indexCountries(rawCountries);
    const first = createDailyChallenge(index, "2026-06-11");
    const second = createDailyChallenge(index, "2026-06-12");

    expect([second.countryIds, second.mapTapTargetId, second.streetViewCountryCode]).not.toEqual([first.countryIds, first.mapTapTargetId, first.streetViewCountryCode]);
  });

  it("keeps all ten rounds within the theme with distinct countries across a month", () => {
    const index = indexCountries(rawCountries);
    const themes = new Set<string>();
    for (let day = 1; day <= 31; day++) {
      const challenge = createDailyChallenge(index, `2026-10-${String(day).padStart(2, "0")}`);
      themes.add(challenge.theme!.id);
      expect(challenge.promptSlots!.map((slot) => slot.categoryId)).toEqual(["flags", "flags", "capitals", "capitals", "shapes", "shapes", "pick-country"]);
      expect(challenge.themeScoped).toBe(true);
      expect(challenge.countryIds.slice(0, 5).map((id) => fameTier(index.byId[id]!.code))).toEqual([1, 1, 2, 2, 1]);
      expect(new Set(challenge.countryIds).size).toBe(7);
      const route = challenge.overlandRoute!;
      expect([2, 3]).toContain(route.minimum);
      expect(overlandGraph().distance(route.start, route.end)).toBe(route.minimum + 1);
      expect([route.start, route.end].some((code) => challenge.theme!.countryCodes.includes(code))).toBe(true);
      for (const id of challenge.countryIds) expect(challenge.theme!.countryCodes).toContain(index.byId[id]!.code);
      expect(challenge.theme!.mapTapTargetIds).toContain(challenge.mapTapTargetId);
      expect(findMapTapLocation(challenge.mapTapTargetId)!.difficulty).not.toBe("hard");
      expect(challenge.theme!.countryCodes).toContain(challenge.streetViewCountryCode);
      expect(index.byCode.has(challenge.streetViewCountryCode)).toBe(true);
    }
    expect(themes.size).toBe(7);
  });

  it("keeps southern hemisphere countries and both location finales south of the equator", () => {
    const index = indexCountries(rawCountries);
    let checked = 0;
    for (let day = 1; day <= 365; day++) {
      const date = new Date(Date.UTC(2026, 9, day)).toISOString().slice(0, 10);
      if (dailyThemeForDate(date).id !== "southern") continue;
      checked++;
      const challenge = createDailyChallenge(index, date);
      expect(challenge.countryIds).toHaveLength(7);
      for (const id of challenge.countryIds) expect(challenge.theme!.countryCodes).toContain(index.byId[id]!.code);
      expect(findMapTapLocation(challenge.mapTapTargetId)!.lat).toBeLessThan(0);
      const streetRound = challenge.streetViewRound!;
      for (const frame of streetRound.frames) expect(frame.lat).toBeLessThan(0);
    }
    expect(checked).toBeGreaterThan(8);
  });

  it("schedules all 45 themes before any repeats, with the same spacing across cycles", () => {
    const index = indexCountries(rawCountries);
    const start = Date.parse(DAILY_THEME_ROTATION_START);
    const themes = DAILY_THEMES.map((theme) => theme.id);
    expect(new Set(themes).size).toBe(45);
    expect(new Set(DAILY_THEMES.map((theme) => theme.title)).size).toBe(themes.length);
    expect(dailyThemeForDate("2026-11-24").id).toBe("americas");

    for (let day = 0; day < themes.length * 2; day++) {
      const date = new Date(start + day * 86_400_000).toISOString().slice(0, 10);
      const challenge = createDailyChallenge(index, date);
      const theme = challenge.theme!;
      expect(theme.id).toBe(themes[day % themes.length]);
      expect(new Set(challenge.countryIds).size).toBe(7);
      for (const id of challenge.countryIds) expect(theme.countryCodes).toContain(index.byId[id]!.code);
      expect(theme.mapTapTargetIds).toContain(challenge.mapTapTargetId);
      expect(findMapTapLocation(challenge.mapTapTargetId)!.difficulty).not.toBe("hard");
      expect(theme.countryCodes).toContain(challenge.streetViewRound!.countryCode);
      if (theme.streetViewLatitudeRange) {
        const [min, max] = theme.streetViewLatitudeRange;
        for (const frame of challenge.streetViewRound!.frames) {
          expect(frame.lat).toBeGreaterThanOrEqual(min);
          expect(frame.lat).toBeLessThan(max);
        }
      }
      const route = challenge.overlandRoute!;
      expect([route.start, route.end].filter((code) => theme.countryCodes.includes(code))).toHaveLength(
        ["islands", "pacific-islands"].includes(theme.id) ? 1 : 2,
      );
    }
  });

  it("rotates themed Street View countries and uses new coordinates across twelve weeks", () => {
    const index = indexCountries(rawCountries);
    const start = Date.parse(DAILY_STREET_VIEW_ROTATION_START);
    const americas: string[] = [];
    const locations = new Set<string>();
    for (let day = 0; day < 84; day++) {
      const date = new Date(start + day * 86_400_000).toISOString().slice(0, 10);
      const challenge = createDailyChallenge(index, date);
      const round = challenge.streetViewRound!;
      expect(challenge.theme!.countryCodes).toContain(round.countryCode);
      expect(challenge.streetViewCountryCode).toBe(round.countryCode);
      expect(challenge.streetViewRotation).toBe(true);
      expect(round.frames).toHaveLength(3);
      expect(createDailyChallenge(index, date).streetViewRound).toEqual(round);
      for (const frame of round.frames) {
        const key = streetViewLocationKey(frame);
        expect(locations.has(key)).toBe(false);
        locations.add(key);
      }
      if (challenge.theme!.id === "americas") americas.push(round.countryCode);
    }
    expect(americas.length).toBeGreaterThan(1);
    expect(new Set(americas).size).toBe(americas.length);
  });

  it("preserves the archived Uruguay frames and replays the exact rotated frames from a result", () => {
    const index = indexCountries(rawCountries);
    const archived = createDailyChallenge(index, "2026-11-17");
    expect(archived.theme!.id).toBe("americas");
    expect(archived.streetViewRound).toEqual(streetViewCountryRounds.find((round) => round.countryCode === "UY"));
    const legacyAttempt = createDailyChallenge(index, DAILY_STREET_VIEW_ROTATION_START, { legacyStreetView: true });
    expect(legacyAttempt.streetViewRound).toEqual(archived.streetViewRound);

    const rotated = createDailyChallenge(index, DAILY_STREET_VIEW_ROTATION_START).streetViewRound!;
    const result = { categoryId: "streetview-country", countryCode: rotated.countryCode, targetId: streetViewRoundId(rotated),
      points: 8, hintsUsed: 0, wrongGuesses: 1, missed: false };
    expect(parseDailyRoundResults([result])).toEqual([result]);
    expect(streetViewRoundForReplay(result.countryCode, result.targetId)).toEqual(rotated);
    expect(parseDailyRoundResults([{ ...result, countryCode: "JP" }])).toBeNull();
  });

  it("plays and resumes the explicit daily categories instead of reassigning them", () => {
    const index = indexCountries(rawCountries);
    const challenge = createDailyChallenge(index, "2026-10-01");
    const input = { countryIndex: index, categoryIds: challenge.categoryIds, seed: challenge.seed, promptSlots: challenge.promptSlots!, poolOrdering: "fixed" as const };
    const engine = createGameEngine(input);
    for (const [position, slot] of challenge.promptSlots!.entries()) {
      expect(engine.getState()).toMatchObject({ currentCountryId: slot.countryId, currentCategoryId: slot.categoryId, roundNumber: position + 1 });
      const saved = createSoloSave(index, engine.getState(), 10_000);
      const resumed = createGameEngine({ ...input, initialState: hydrateGameState(index, saved)! });
      expect(resumed.getState().currentCategoryId).toBe(slot.categoryId);
      const country = index.byId[slot.countryId]!;
      engine.dispatch({ type: "SUBMIT_GUESS", value: slot.categoryId === "pick-country" ? country.code : country.name, now: 11_000 });
    }
    expect(engine.getState().status).toBe("complete");
    engine.dispatch({ type: "RESET_GAME", now: 12_000 });
    expect(engine.getState().currentCountryId).toBe(challenge.countryIds[0]);
  });

  it("rejects malformed review details and preserves a zero-point correct round", () => {
    const round = { categoryId: "flags", countryCode: "JP", points: 0, hintsUsed: 3, wrongGuesses: 1, missed: false };
    expect(parseDailyRoundResults([round])).toEqual([round]);
    expect(parseDailyRoundResults([{ ...round, points: 11 }])).toBeNull();
    expect(parseDailyRoundResults([{ ...round, categoryId: "invalid" }])).toBeNull();
    expect(parseDailyRoundResults([{ ...round, countryCode: "<script>" }])).toBeNull();
    expect(parseDailyRoundResults([{ ...round, categoryId: "map-tap", targetId: "tokyo", distanceKm: Infinity }])).toBeNull();
  });

  it("formats time and share text", () => {
    expect(formatDailyTime(134000)).toBe("02:14");
    expect(createDailyShareText("2026-06-11", 80, 134000, ["correct", "correct", "miss", "correct", "hint", "correct", "correct", "miss", "correct", "correct"])).toBe(`Locato Daily 2026-06-11
Score: 80/100
Time: 02:14
🟩🟩🟥🟩🟨🟩🟩🟥🟩🟩`);
  });

  it("scores daily rounds with hint, wrong-answer, and miss penalties", () => {
    expect(scoreDailyRound(0)).toBe(10);
    expect(scoreDailyRound(1)).toBe(7);
    expect(scoreDailyRound(0, false, 1)).toBe(8);
    expect(scoreDailyRound(1, false, 2)).toBe(3);
    expect(scoreDailyRound(2, true, 2)).toBe(0);
    expect(scoreDailyMapTapRound(5000, 5000)).toBe(10);
    expect(scoreDailyMapTapRound(2500, 5000)).toBe(5);
  });
});
