import { describe, expect, it } from "vitest";
import { CITIES } from "../src/engine/cities";
import { playerOutlook } from "../src/engine/difficulty";
import { acceptedAnswers, commitCountry, commitDirect, commitHold, currentConstraintIndex, evaluate, flightsRemaining, holdsUsed, startGame } from "../src/engine/game";
import { generatePuzzle, puzzleFromSeed, seedDifficulty } from "../src/engine/generator";
import { canStillWin, hintFor } from "../src/engine/hints";
import { summarize } from "../src/engine/scoring";
import { difficultyOf, HOLD, solve } from "../src/engine/solver";
import type { Puzzle } from "../src/engine/types";

const city = (code: string) => CITIES.find((c) => c.code === code)!;

/**
 * Cape Town -> Tokyo with a 6,000 km range. South America is out of reach from Cape Town, so the
 * first question can only be skipped: hold, then Kenya (equator), then an Asian stop, then direct.
 */
const stuck: Puzzle = {
  id: "hold-test",
  datasetVersion: "t",
  start: city("CPT"),
  destination: city("NRT"),
  maxFlights: 5,
  rangeKm: 6000,
  constraints: [{ t: "continent", v: "South America" }, { t: "equator" }, { t: "continent", v: "Asia" }, { t: "landlocked" }],
  validation: { parFlights: 4, parKm: 0, winningRoutes: 1, openers: 0, winningOpeners: 0, solvableWithFamous: true, playerWin: 0.5, playerPar: 0.3, difficulty: 3 },
};

describe("holding position", () => {
  it("spends a flight without moving and moves on to the next question", () => {
    const s = startGame(stuck, "free", 0);
    const r = commitHold(s, stuck, 0);
    expect(r.ok).toBe(true);
    expect(r.state.position).toEqual(s.position);
    expect(flightsRemaining(r.state, stuck)).toBe(4);
    expect(currentConstraintIndex(r.state, stuck)).toBe(1);
    expect(holdsUsed(r.state)).toBe(1);
    expect(r.ok && r.flight).toMatchObject({ kind: "hold", km: 0, constraintIndex: 0 });
  });
  it("is how a player gets unstuck when nothing fits within range", () => {
    const s = startGame(stuck, "free", 0);
    expect(acceptedAnswers(s, stuck)).toEqual([]);
    expect(evaluate(s, stuck, "BR").kind).toBe("outOfRange");
    expect(canStillWin(s, stuck)).toBe(true);
    expect(hintFor(s, stuck, 1)!.text).toMatch(/hold/i);
  });
  it("is refused on the final flight, which must be the direct hop", () => {
    let s = startGame(stuck, "free", 0);
    for (let i = 0; i < 4; i++) {
      const r = commitHold(s, stuck, 0);
      expect(r.ok).toBe(true);
      s = r.state;
    }
    // Four holds leave one flight and Tokyo out of range: the trip is over.
    expect(s.status).toBe("lost");
    expect(commitHold(s, stuck, 0).ok).toBe(false);
  });
  it("counts as a flight in the result", () => {
    let s = startGame(stuck, "free", 0);
    for (const step of ["hold", "KE", "IN"]) {
      const r = step === "hold" ? commitHold(s, stuck, 0) : commitCountry(s, stuck, step, 0);
      if (!r.ok) throw new Error(`${step}: ${JSON.stringify(r.evaluation)}`);
      s = r.state;
    }
    const end = commitDirect(s, stuck, 1);
    expect(end.state.status).toBe("won");
    const sum = summarize(end.state, stuck);
    expect(sum.flights).toBe(4);
    expect(sum.grade).toBe("Captain");
  });
});

describe("solver with holds", () => {
  it("finds routes that need a hold, and only uses one when it is strictly better", () => {
    expect(solve(stuck).solvable).toBe(false);
    const r = solve(stuck, { holds: true });
    expect(r.solvable).toBe(true);
    expect(r.parFlights).toBe(4);
    expect(r.bestRoute[0]).toBe(HOLD);
    // Replay the solver's route through the real game rules.
    let s = startGame(stuck, "free", 0);
    for (const step of r.bestRoute) {
      const m = step === HOLD ? commitHold(s, stuck, 0) : commitCountry(s, stuck, step, 0);
      expect(m.ok, step).toBe(true);
      s = m.state;
    }
    expect(commitDirect(s, stuck, 0).state.status).toBe("won");
  });
  it("accepted answers agree with evaluate()", () => {
    const p = puzzleFromSeed("accepted");
    const s = startGame(p, "free", 0);
    const ok = acceptedAnswers(s, p).map((c) => c.code);
    expect(ok.length).toBeGreaterThan(0);
    for (const code of ok) expect(evaluate(s, p, code).kind).toBe("ok");
  });
});

describe("player outlook and difficulty", () => {
  it("is a probability, with par no likelier than winning", () => {
    for (let i = 0; i < 6; i++) {
      const p = puzzleFromSeed(`outlook-${i}`);
      const o = playerOutlook(p, p.validation.parFlights);
      expect(o.win).toBeGreaterThanOrEqual(0);
      expect(o.win).toBeLessThanOrEqual(1 + 1e-9);
      expect(o.par).toBeLessThanOrEqual(o.win + 1e-9);
      expect(p.validation.difficulty).toBe(difficultyOf(p.validation.playerWin));
    }
  });
  it("a destination already in range is a certain win in one flight", () => {
    const o = playerOutlook({ ...stuck, destination: city("JNB") }, 1);
    expect(o.win).toBeCloseTo(1);
    expect(o.par).toBeCloseTo(1);
  });
  it("published puzzles are neither punishing nor no-brainers for the model player", () => {
    for (let i = 0; i < 12; i++) {
      const p = generatePuzzle(`bar-${i}`);
      if (!p) continue;
      expect(p.validation.playerWin).toBeGreaterThanOrEqual(0.4);
      expect(p.validation.playerPar).toBeLessThanOrEqual(0.85);
    }
  });
  it("Free Flight seeds can ask for a difficulty", () => {
    expect(seedDifficulty("e-abc")).toBe(1);
    expect(seedDifficulty("h-abc")).toBe(3);
    expect(seedDifficulty("abc")).toBeUndefined();
    expect(puzzleFromSeed("e-test1").validation.difficulty).toBe(1);
    expect(puzzleFromSeed("h-test1").validation.difficulty).toBe(3);
  });
});
