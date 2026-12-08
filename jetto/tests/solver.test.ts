import { describe, expect, it } from "vitest";
import { CITIES } from "../src/engine/cities";
import { generatePuzzle, puzzleFromSeed } from "../src/engine/generator";
import { solve, validate, type SolvableDefinition } from "../src/engine/solver";
import daily from "../src/data/daily.json";
import type { Puzzle } from "../src/engine/types";
import { commitCountry, commitDirect, startGame } from "../src/engine/game";

const city = (code: string) => CITIES.find((c) => c.code === code)!;
const def = (over: Partial<SolvableDefinition> = {}): SolvableDefinition => ({
  start: city("CPT"),
  destination: city("NRT"),
  maxFlights: 5,
  rangeKm: 6000,
  constraints: [{ t: "equator" }, { t: "landlocked" }, { t: "popOver", m: 80 }, { t: "noLandBorders" }],
  ...over,
});

describe("solver", () => {
  it("finds the minimum number of flights and a route length", () => {
    const r = solve(def());
    expect(r.solvable).toBe(true);
    expect(r.parFlights).toBeGreaterThanOrEqual(3); // 14,000+ km at 6,000 km a hop
    expect(r.parFlights).toBeLessThanOrEqual(5);
    expect(r.parKm).toBeGreaterThan(14_000);
    expect(r.openers.length).toBeGreaterThan(1);
    expect(r.winningOpeners.length).toBeLessThanOrEqual(r.openers.length);
  });
  it("rejects an unsolvable puzzle: range too short to ever get there", () => {
    expect(solve(def({ rangeKm: 2000 })).solvable).toBe(false);
    expect(validate(def({ rangeKm: 2000 }))).toBeNull();
  });
  it("rejects a puzzle whose constraints can't be satisfied", () => {
    // Nothing is both crossed by the equator and landlocked-with-over-1000-million-people.
    expect(solve(def({ constraints: [{ t: "popOver", m: 5000 }, { t: "equator" }, { t: "equator" }, { t: "equator" }] })).solvable).toBe(false);
  });
  it("direct flights count: a destination within range is solved in one flight", () => {
    const r = solve(def({ start: city("LHR"), destination: city("CDG"), rangeKm: 6000 }));
    expect(r.parFlights).toBe(1);
  });
  it("the last flight must be the direct hop (an out-of-range 4th landing can't win)", () => {
    // Only one constrained flight allowed, so nothing but a destination within one hop of a landing works.
    const r = solve(def({ maxFlights: 2, constraints: [{ t: "equator" }] }));
    expect(r.solvable).toBe(false);
  });
  it("dead-end openers exist when constraints pull players the wrong way", () => {
    const r = solve(def({ constraints: [{ t: "continent", v: "Africa" }, { t: "continent", v: "Africa" }, { t: "continent", v: "Africa" }, { t: "continent", v: "Africa" }] }));
    expect(r.openers.length).toBeGreaterThan(r.winningOpeners.length);
  });
  it("is stricter when limited to well-known countries", () => {
    const all = solve(def());
    const famous = solve(def(), { allow: (c) => c.fame === 1 });
    expect(famous.winningRoutes).toBeLessThanOrEqual(all.winningRoutes);
  });
});

describe("generator", () => {
  it("is deterministic", () => {
    expect(generatePuzzle("abc")).toEqual(generatePuzzle("abc"));
    expect(puzzleFromSeed("free-1")).toEqual(puzzleFromSeed("free-1"));
  });
  it("only returns puzzles that meet the publishing bar", () => {
    for (let i = 0; i < 25; i++) {
      const p = generatePuzzle(`quality-${i}`);
      if (!p) continue;
      const v = p.validation;
      expect(p.constraints).toHaveLength(p.maxFlights - 1);
      expect(v.parFlights).toBeGreaterThanOrEqual(3);
      expect(v.parFlights).toBeLessThan(p.maxFlights);
      expect(v.openers).toBeGreaterThanOrEqual(5);
      expect(v.winningOpeners).toBeGreaterThanOrEqual(2);
      expect(v.winningRoutes).toBeGreaterThanOrEqual(6);
      expect(v.solvableWithFamous).toBe(true);
    }
  });
  it("always produces a Free Flight puzzle for any seed", () => {
    for (const seed of ["a", "b", "zzz", "12345"]) expect(puzzleFromSeed(seed).validation.parFlights).toBeGreaterThanOrEqual(3);
  });
});

describe("shipped daily calendar", () => {
  const puzzles = daily as unknown as Puzzle[];
  it("has at least 30 puzzles with unique ids", () => {
    expect(puzzles.length).toBeGreaterThanOrEqual(30);
    expect(new Set(puzzles.map((p) => p.id)).size).toBe(puzzles.length);
  });
  it("every daily puzzle re-validates against the current data and solver", () => {
    for (const p of puzzles) {
      const again = validate(p);
      expect(again, p.id).not.toBeNull();
      expect(again, p.id).toEqual(p.validation);
    }
  });
});

describe("best route", () => {
  it("is a legal shortest route that really reaches the destination", () => {
    for (const p of (daily as unknown as Puzzle[]).slice(0, 12)) {
      const r = solve(p);
      expect(r.bestRoute.length + 1, p.id).toBe(r.parFlights);
      // replay it with the real game rules
      let state = startGame(p, "free", 0);
      for (const code of r.bestRoute) {
        const move = commitCountry(state, p, code, 0);
        expect(move.ok, `${p.id} ${code}`).toBe(true);
        state = move.state;
      }
      const last = commitDirect(state, p, 0);
      expect(last.ok, p.id).toBe(true);
      expect(last.state.status, p.id).toBe("won");
      expect(last.state.flights.length, p.id).toBe(r.parFlights);
    }
  });
});
