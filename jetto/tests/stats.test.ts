import { describe, expect, it } from "vitest";
import { CITIES } from "../src/engine/cities";
import { activeStreak, EMPTY_STATS, recordResult } from "../src/engine/stats";
import { shareText } from "../src/engine/share";
import type { Summary } from "../src/engine/scoring";
import type { Puzzle } from "../src/engine/types";

const win: Summary = { won: true, flights: 4, maxFlights: 5, km: 16000, efficiency: 0.86, remainingKm: 0, invalidAttempts: 1, grounded: false, holds: 0, grade: "First Officer", parFlights: 3 };
const loss: Summary = { won: false, flights: 5, maxFlights: 5, km: 20000, efficiency: 0.5, remainingKm: 2400, invalidAttempts: 0, grounded: false, holds: 1, grade: null, parFlights: 3 };

describe("stats", () => {
  it("builds and breaks a streak by UTC day", () => {
    let s = recordResult(EMPTY_STATS, "daily", "2026-12-14", win);
    s = recordResult(s, "daily", "2026-12-15", loss);
    expect(s.streak).toBe(2);
    expect(s.dailyPlayed).toBe(2);
    expect(s.dailyWon).toBe(1);
    s = recordResult(s, "daily", "2026-12-18", win); // missed two days
    expect(s.streak).toBe(1);
    expect(s.bestStreak).toBe(2);
  });
  it("counts a day once", () => {
    let s = recordResult(EMPTY_STATS, "daily", "2026-12-14", win);
    s = recordResult(s, "daily", "2026-12-14", win);
    expect(s.dailyPlayed).toBe(1);
  });
  it("free play never touches the streak", () => {
    const s = recordResult(EMPTY_STATS, "free", "2026-12-14", win);
    expect(s.streak).toBe(0);
    expect(s.freePlayed).toBe(1);
    expect(s.freeWon).toBe(1);
    expect(s.bestFlights).toBe(4);
  });
  it("tracks personal bests from wins only", () => {
    let s = recordResult(EMPTY_STATS, "daily", "2026-12-14", win);
    s = recordResult(s, "daily", "2026-12-15", { ...win, flights: 3, efficiency: 0.95, grade: "Captain" });
    s = recordResult(s, "daily", "2026-12-16", loss);
    expect(s.bestFlights).toBe(3);
    expect(s.bestEfficiency).toBe(0.95);
    expect(s.grades).toEqual({ "First Officer": 1, Captain: 1 });
  });
  it("shows a lapsed streak as zero", () => {
    const s = recordResult(EMPTY_STATS, "daily", "2026-12-14", win);
    expect(activeStreak(s, "2026-12-14")).toBe(1);
    expect(activeStreak(s, "2026-12-15")).toBe(1);
    expect(activeStreak(s, "2026-12-16")).toBe(0);
  });
});

describe("share text", () => {
  const puzzle = { start: CITIES.find((c) => c.code === "CPT")!, destination: CITIES.find((c) => c.code === "NRT")! } as Puzzle;
  it("matches the spoiler-free format and names no countries", () => {
    const text = shareText(puzzle, win, 42);
    expect(text).toContain("Jetto Daily #042 ✈️");
    expect(text).toContain("CPT → NRT");
    expect(text).toContain("✈️✈️✈️🛬⬜");
    expect(text).toContain("First Officer · 4 flights, par 3");
    expect(text).toContain("Route efficiency 86%");
    expect(text).toContain("⚠️ 1 wrong answer");
    expect(text).toContain("https://jetto.locato.quest");
    expect(text).not.toMatch(/Kenya|Nairobi/);
  });
  it("reports a loss honestly", () => {
    const text = shareText(puzzle, loss, null);
    expect(text).toContain("Jetto Free Flight");
    expect(text).toContain("2,400 km short");
    expect(text).toContain("✈️✈️✈️✈️🔁");
    expect(text).not.toContain("⬜");
    expect(text).not.toMatch(/wrong|Engine/);
  });
  it("shows an emergency landing where the next flight would have been", () => {
    const text = shareText(puzzle, { ...loss, flights: 2, holds: 0, invalidAttempts: 3, grounded: true }, 7);
    expect(text).toContain("✈️✈️💥⬜⬜");
    expect(text).toContain("Engine failure: emergency landing");
    expect(text).toContain("2,400 km short");
  });
});
