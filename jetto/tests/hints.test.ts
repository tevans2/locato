import { describe, expect, it } from "vitest";
import { commitCountry, startGame, withHint, hintsTaken } from "../src/engine/game";
import { hintFor } from "../src/engine/hints";
import { COUNTRY_BY_CODE } from "../src/engine/countries";
import { solve } from "../src/engine/solver";
import daily from "../src/data/daily.json";
import type { Puzzle } from "../src/engine/types";

const puzzles = (daily as unknown as Puzzle[]).slice(0, 20);

describe("solving from mid-game", () => {
  it("agrees with the start-of-game solve when starting from the start", () => {
    for (const p of puzzles) {
      const a = solve(p);
      const b = solve(p, { from: { lat: p.start.lat, lng: p.start.lng, countryCode: p.start.countryCode, step: 0 } });
      expect(b.parFlights).toBe(a.parFlights);
      expect(b.bestRoute).toEqual(a.bestRoute);
    }
  });
  it("following the best route keeps the puzzle winnable", () => {
    for (const p of puzzles) {
      let s = startGame(p, "free", 0);
      for (const code of solve(p).bestRoute) {
        const r = commitCountry(s, p, code, 0);
        expect(r.ok).toBe(true);
        if (r.ok) s = r.state;
      }
      if (s.status === "playing") expect(solve(p, { from: { lat: s.position.lat, lng: s.position.lng, countryCode: s.position.countryCode, step: s.flights.length } }).solvable).toBe(true);
    }
  });
});

describe("hints", () => {
  const p = puzzles.find((x) => solve(x).bestRoute.length > 0)!;
  const s = startGame(p, "free", 0);
  it("level 1 names a region, level 2 adds a letter, neither names the country", () => {
    const via = COUNTRY_BY_CODE.get(solve(p).bestRoute[0]!)!;
    const h1 = hintFor(s, p, 1)!;
    const h2 = hintFor(s, p, 2)!;
    expect(h1.text).toContain(via.subregion);
    expect(h1.more).toBe(true);
    expect(h2.text).toContain(`begins with ${via.name[0]!.toUpperCase()}`);
    expect(h2.more).toBe(false);
    expect(h1.text).not.toContain(via.name);
    expect(h2.text).not.toContain(via.name);
  });
  it("counts hints without changing the game", () => {
    const t = withHint(withHint(s));
    expect(hintsTaken(t)).toBe(2);
    const { hints: _h, ...legacy } = s;
    expect(hintsTaken(legacy)).toBe(0);
    expect(t.flights).toEqual(s.flights);
  });
});
