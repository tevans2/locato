import { describe, expect, it } from "vitest";
import { CITIES } from "../src/engine/cities";
import { canFlyDirect, commitCountry, commitDirect, commitHold, currentConstraintIndex, evaluate, flightsRemaining, isCompatible, kmFlown, startGame, strikesLeft } from "../src/engine/game";
import { MAX_STRIKES } from "../src/engine/rules";
import { compareResults, gradeFor, routeEfficiency, summarize } from "../src/engine/scoring";
import { dailyIndex, dailyNumber, formatCountdown, LAUNCH_DATE, msUntilNextUtcMidnight, previousDateKey, utcDateKey } from "../src/engine/daily";
import { distanceKm } from "../src/engine/geo";
import type { Puzzle } from "../src/engine/types";

const city = (code: string) => CITIES.find((c) => c.code === code)!;

/** Cape Town -> Tokyo, 6,000 km range, equator / landlocked / over-80M / no land borders. */
const puzzle: Puzzle = {
  id: "test",
  datasetVersion: "t",
  start: city("CPT"),
  destination: city("NRT"),
  maxFlights: 5,
  rangeKm: 7000,
  constraints: [{ t: "equator" }, { t: "continent", v: "Asia" }, { t: "noLandBorders" }, { t: "hemisphere", v: "northern" }],
  validation: { parFlights: 3, parKm: 15000, winningRoutes: 10, openers: 8, winningOpeners: 4, solvableWithFamous: true, playerWin: 0.7, playerPar: 0.4, difficulty: 2 },
};
const T = 1_700_000_000_000;

describe("answer evaluation", () => {
  const s = startGame(puzzle, "daily", T);
  it("accepts a valid, in-range answer", () => {
    const e = evaluate(s, puzzle, "KE");
    expect(e.kind).toBe("ok");
    expect(e.kind === "ok" && e.km).toBeGreaterThan(3000);
  });
  it("distinguishes a wrong answer from an out-of-range one", () => {
    const wrong = evaluate(s, puzzle, "EG");
    expect(wrong.kind).toBe("wrong");
    expect(wrong.kind === "wrong" && wrong.reason).toMatch(/equator/i);
    // Ecuador is crossed by the equator but Quito is ~11,000 km from Cape Town.
    const far = evaluate(s, puzzle, "EC");
    expect(far.kind).toBe("outOfRange");
  });
  it("refuses the country you're already in", () => {
    expect(evaluate(s, puzzle, "ZA").kind).toBe("here");
  });
});

describe("committing flights", () => {
  it("a wrong answer records an attempt but costs no flight", () => {
    const s = startGame(puzzle, "daily", T);
    const r = commitCountry(s, puzzle, "EG", T);
    expect(r.ok).toBe(false);
    expect(r.state.invalidAttempts).toBe(1);
    expect(flightsRemaining(r.state, puzzle)).toBe(5);
  });
  it("each wrong answer damages the engine; the third grounds the plane where it is", () => {
    expect(MAX_STRIKES).toBe(3);
    let s = startGame(puzzle, "daily", T);
    s = commitCountry(s, puzzle, "KE", T).state; // Nairobi
    expect(strikesLeft(s)).toBe(3);
    s = commitCountry(s, puzzle, "BR", T + 1).state;
    s = commitCountry(s, puzzle, "FR", T + 2).state;
    expect(s.status).toBe("playing");
    expect(strikesLeft(s)).toBe(1);
    expect(flightsRemaining(s, puzzle)).toBe(4);
    const third = commitCountry(s, puzzle, "BR", T + 3);
    expect(third.ok).toBe(false);
    expect(third.state).toMatchObject({ status: "lost", grounded: true, invalidAttempts: 3, completedAt: T + 3 });
    expect(third.state.position.countryCode).toBe("KE");
    expect(strikesLeft(third.state)).toBe(0);
    const sum = summarize(third.state, puzzle);
    expect(sum).toMatchObject({ won: false, grounded: true, flights: 1, grade: null });
    expect(sum.remainingKm).toBeGreaterThan(0);
    // Nothing more can happen once grounded.
    const after = commitCountry(third.state, puzzle, "IN", T + 4);
    expect(!after.ok && after.evaluation).toEqual({ kind: "finished" });
    expect(commitHold(third.state, puzzle, T + 4).ok).toBe(false);
  });
  it("out-of-range answers, the current country and holds never damage the engine", () => {
    let s = startGame(puzzle, "daily", T);
    for (let i = 0; i < 5; i++) s = commitCountry(s, puzzle, "EC", T).state;
    s = commitCountry(s, puzzle, "ZA", T).state;
    s = commitHold(s, puzzle, T).state;
    expect(strikesLeft(s)).toBe(3);
    expect(s.status).toBe("playing");
    expect(summarize(s, puzzle).grounded).toBe(false);
  });
  it("an out-of-range answer is not counted as a wrong answer", () => {
    const r = commitCountry(startGame(puzzle, "daily", T), puzzle, "EC", T);
    expect(r.ok).toBe(false);
    expect(r.state.invalidAttempts).toBe(0);
    expect(r.state.outOfRangeAttempts).toBe(1);
  });
  it("lands in the capital and updates position, flights and distance", () => {
    const r = commitCountry(startGame(puzzle, "daily", T), puzzle, "KE", T);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.position.label).toBe("Nairobi");
    expect(r.state.flights).toHaveLength(1);
    expect(flightsRemaining(r.state, puzzle)).toBe(4);
    expect(kmFlown(r.state)).toBeCloseTo(r.flight.km);
    expect(currentConstraintIndex(r.state, puzzle)).toBe(1);
  });
  it("wins with a direct final flight when the destination is in range", () => {
    let s = startGame(puzzle, "daily", T);
    const a = commitCountry(s, puzzle, "KE", T);
    if (!a.ok) throw new Error("setup");
    s = a.state;
    const b = commitCountry(s, puzzle, "IN", T); // "Asia"
    if (!b.ok) throw new Error(JSON.stringify(b.evaluation));
    s = b.state;
    expect(canFlyDirect(s, puzzle)).toBe(true);
    const c = commitDirect(s, puzzle, T + 1);
    expect(c.ok).toBe(true);
    expect(c.state.status).toBe("won");
    expect(c.state.flights).toHaveLength(3);
    expect(c.state.completedAt).toBe(T + 1);
  });
  it("refuses a direct flight that is out of range", () => {
    const s = startGame(puzzle, "daily", T);
    const r = commitDirect(s, puzzle, T);
    expect(r.ok).toBe(false);
    expect(r.state.status).toBe("playing");
  });
  it("loses when the last flight can't reach the destination", () => {
    const short: Puzzle = { ...puzzle, rangeKm: 4000, maxFlights: 3, constraints: [{ t: "continent", v: "Africa" }, { t: "continent", v: "Africa" }] };
    let s = startGame(short, "daily", T);
    const a = commitCountry(s, short, "NA", T);
    if (!a.ok) throw new Error(JSON.stringify(a.evaluation));
    const b = commitCountry(a.state, short, "BW", T);
    if (!b.ok) throw new Error(JSON.stringify(b.evaluation));
    expect(b.state.status).toBe("lost");
    expect(evaluate(b.state, short, "KE").kind).toBe("finished");
    s = b.state;
    expect(summarize(s, short).won).toBe(false);
    expect(summarize(s, short).remainingKm).toBeGreaterThan(10_000);
  });
  it("on the final flight only the direct hop is allowed", () => {
    const p3: Puzzle = { ...puzzle, maxFlights: 3, rangeKm: 9000, constraints: [{ t: "continent", v: "Africa" }, { t: "continent", v: "Asia" }] };
    const s = startGame(p3, "free", T);
    const a = commitCountry(s, p3, "KE", T);
    if (!a.ok) throw new Error("setup");
    const b = commitCountry(a.state, p3, "IN", T);
    if (!b.ok) throw new Error("setup");
    expect(b.state.status).toBe("playing");
    expect(evaluate(b.state, p3, "JP").kind).toBe("directOnly");
  });
  it("saved state is only trusted for the same puzzle and version", () => {
    const s = startGame(puzzle, "daily", T);
    expect(isCompatible(JSON.parse(JSON.stringify(s)), puzzle)).toBe(true);
    expect(isCompatible({ ...s, puzzleId: "other" }, puzzle)).toBe(false);
    expect(isCompatible({ ...s, version: 99 }, puzzle)).toBe(false);
    expect(isCompatible(null, puzzle)).toBe(false);
    expect(isCompatible({ nonsense: 1 }, puzzle)).toBe(false);
  });
});

describe("scoring", () => {
  it("route efficiency is direct distance over distance flown, capped at 100%", () => {
    const direct = distanceKm(puzzle.start, puzzle.destination);
    expect(routeEfficiency(puzzle, direct * 2)).toBeCloseTo(0.5);
    expect(routeEfficiency(puzzle, direct)).toBe(1);
    expect(routeEfficiency(puzzle, direct * 0.5)).toBe(1);
    expect(routeEfficiency(puzzle, 0)).toBeNull();
  });
  it("grades are relative to the puzzle's par", () => {
    expect(gradeFor(3, 3)).toBe("Captain");
    expect(gradeFor(4, 3)).toBe("First Officer");
    expect(gradeFor(5, 3)).toBe("Navigator");
    expect(gradeFor(6, 3)).toBe("Cadet");
    expect(gradeFor(2, 3)).toBe("Captain");
  });
  it("a win always outranks a loss; then flights, distance, mistakes", () => {
    const base = { maxFlights: 5, efficiency: 0.5, remainingKm: 0, invalidAttempts: 0, grounded: false, holds: 0, grade: null, parFlights: 3 };
    const win4 = { ...base, won: true, flights: 4, km: 15000 };
    const win3far = { ...base, won: true, flights: 3, km: 20000 };
    const win3near = { ...base, won: true, flights: 3, km: 16000 };
    const loss = { ...base, won: false, flights: 4, km: 10000, remainingKm: 100 };
    expect([win4, loss, win3far, win3near].sort(compareResults)).toEqual([win3near, win3far, win4, loss]);
    expect(compareResults({ ...win3near, invalidAttempts: 2 }, win3near)).toBeGreaterThan(0);
    expect(compareResults({ ...loss, remainingKm: 50 }, loss)).toBeLessThan(0);
  });
});

describe("daily scheduling (UTC)", () => {
  it("rolls over at midnight UTC", () => {
    expect(utcDateKey(Date.parse("2026-12-14T23:59:59.999Z"))).toBe("2026-12-14");
    expect(utcDateKey(Date.parse("2026-12-15T00:00:00.000Z"))).toBe("2026-12-15");
    expect(msUntilNextUtcMidnight(Date.parse("2026-12-14T23:00:00Z"))).toBe(3_600_000);
    expect(previousDateKey("2027-01-01")).toBe("2026-12-31");
  });
  it("numbers days from launch and clamps earlier dates to #1", () => {
    expect(dailyNumber(LAUNCH_DATE)).toBe(1);
    expect(dailyNumber("2026-12-08")).toBe(1); // the site went live
    expect(dailyNumber("2026-12-09")).toBe(2); // so the next day is a new puzzle
    expect(dailyNumber("2026-01-01")).toBe(1);
  });
  it("wraps through the shipped list", () => {
    expect(dailyIndex(LAUNCH_DATE, 30)).toBe(0);
    expect(dailyIndex("2027-01-06", 30)).toBe(29); // #30 is the last of 30
    expect(dailyIndex("2027-01-07", 30)).toBe(0); // #31 wraps
  });
  it("formats the countdown", () => {
    expect(formatCountdown(3_723_000)).toBe("01:02:03");
    expect(formatCountdown(-5)).toBe("00:00:00");
  });
});

describe("saved game compatibility", () => {
  it("rejects a saved game when the puzzle's data changed under the same id", () => {
    const s = startGame(puzzle, "daily", T);
    const changed: Puzzle = { ...puzzle, rangeKm: puzzle.rangeKm + 1000 };
    expect(isCompatible(JSON.parse(JSON.stringify(s)), changed)).toBe(false);
    expect(isCompatible(JSON.parse(JSON.stringify({ ...s, sig: undefined })), puzzle)).toBe(false);
  });
});
