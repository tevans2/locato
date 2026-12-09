/**
 * Builds the shipped daily calendar (src/data/daily.json): 120 validated puzzles, one per day from launch.
 * Deterministic: the same dataset and seeds always produce the same file. Free Flight does not use this
 * file; it generates and validates puzzles on the fly from a random seed with the same engine.
 *
 * Run from jetto/:  bun scripts/generate-puzzles.ts
 */
import { writeFileSync } from "node:fs";
import { LAUNCH_DATE } from "../src/engine/daily";
import { generatePuzzle } from "../src/engine/generator";
import type { Puzzle } from "../src/engine/types";

const DAYS = 120;
// By weekday, Monday first: gentle early in the week, building to a tricky Saturday.
// Difficulty comes from the modelled player outlook (difficulty.ts): 1 = it usually makes it
// (≥ 80%), 2 = most of the time (60–80%), 3 = a real test (40–60%).
const DIFFICULTY_PATTERN = [1, 1, 2, 2, 2, 3, 2];
/** Monday = 0 for the calendar day `day` days after LAUNCH_DATE (daily #day+1). */
const weekdayOf = (day: number): number => (new Date(Date.parse(`${LAUNCH_DATE}T00:00:00Z`) + day * 86_400_000).getUTCDay() + 6) % 7;

const candidates: Puzzle[] = [];
for (let i = 0; candidates.length < 700 && i < 4000; i++) {
  const p = generatePuzzle(`jetto-pool-${i}`);
  if (p) candidates.push(p);
}

const chosen: Puzzle[] = [];
const used = new Set<number>();
for (let day = 0; day < DAYS; day++) {
  // The first days are what new players meet: keep them gentle.
  const pattern = DIFFICULTY_PATTERN[weekdayOf(day)]!;
  const target = day < 3 ? 1 : day < 7 ? Math.min(2, pattern) : pattern;
  const recentCities = new Set(chosen.slice(-6).flatMap((p) => [p.start.code, p.destination.code]));
  const recentKinds = new Set(chosen.slice(-2).flatMap((p) => p.constraints.map((c) => c.t)));
  const score = (p: Puzzle): number => {
    const cityClash = [p.start.code, p.destination.code].filter((c) => recentCities.has(c)).length;
    const kindClash = p.constraints.filter((c) => recentKinds.has(c.t)).length;
    return Math.abs(p.validation.difficulty - target) * 4 + cityClash * 3 + kindClash;
  };
  let bestIndex = -1;
  let bestScore = Infinity;
  candidates.forEach((p, idx) => {
    if (used.has(idx)) return;
    const sc = score(p);
    if (sc < bestScore) {
      bestScore = sc;
      bestIndex = idx;
    }
  });
  used.add(bestIndex);
  chosen.push({ ...candidates[bestIndex]!, id: `jetto-daily-${String(day + 1).padStart(3, "0")}` });
}

writeFileSync(new URL("../src/data/daily.json", import.meta.url), JSON.stringify(chosen));
const hist = [1, 2, 3].map((d) => `${d}:${chosen.filter((p) => p.validation.difficulty === d).length}`).join(" ");
console.log(`daily.json: ${chosen.length} puzzles (difficulty ${hist}), par ${[3, 4].map((n) => `${n}:${chosen.filter((p) => p.validation.parFlights === n).length}`).join(" ")}`);
