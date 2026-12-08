/**
 * QA helper: print a shortest winning route (and a decoy) for a puzzle.
 *   bun scripts/solve-route.ts daily            today's daily
 *   bun scripts/solve-route.ts daily 2026-12-20  a specific UTC date
 *   bun scripts/solve-route.ts seed <seed>       a Free Flight seed
 * Output is JSON: { puzzle, routes: [{flights, countries[]}] } for driving end-to-end tests.
 */
import { test, describe, isRelative } from "../src/engine/constraints";
import { COUNTRIES, COUNTRY_BY_CODE } from "../src/engine/countries";
import { dailyIndex, utcDateKey } from "../src/engine/daily";
import { puzzleFromSeed } from "../src/engine/generator";
import { distanceKm } from "../src/engine/geo";
import { landing } from "../src/engine/rules";
import type { Puzzle } from "../src/engine/types";
import daily from "../src/data/daily.json";

const [kind, arg] = process.argv.slice(2);
let puzzle: Puzzle;
if (kind === "seed") puzzle = puzzleFromSeed(arg ?? "x");
else {
  const list = daily as unknown as Puzzle[];
  puzzle = list[dailyIndex(arg ?? utcDateKey(Date.now()), list.length)]!;
}

// Iterative deepening, so the first routes found are the shortest (par) ones.
const routes: string[][] = [];
const walk = (pos: { lat: number; lng: number }, current: string, step: number, path: string[], depth: number): void => {
  if (routes.length >= 6) return;
  if (path.length === depth && distanceKm(pos, puzzle.destination) <= puzzle.rangeKm) {
    routes.push([...path]);
    return;
  }
  if (path.length >= depth || step >= puzzle.maxFlights - 1) return;
  const ctx = { current: COUNTRY_BY_CODE.get(current)!, byCode: COUNTRY_BY_CODE };
  for (const c of COUNTRIES) {
    if (c.code === current || !test(puzzle.constraints[step]!, c, ctx)) continue;
    if (distanceKm(pos, landing(c)) > puzzle.rangeKm) continue;
    walk(landing(c), c.code, step + 1, [...path, c.name], depth);
  }
};
for (let depth = 0; depth < puzzle.maxFlights && routes.length === 0; depth++) walk(puzzle.start, puzzle.start.countryCode, 0, [], depth);
const ctx0 = { current: COUNTRY_BY_CODE.get(puzzle.start.countryCode)!, byCode: COUNTRY_BY_CODE };
// A losing line: every constrained flight is valid, but the destination ends up out of range for the last hop.
let loser: string[] | null = null;
const losing = (pos: { lat: number; lng: number }, current: string, step: number, path: string[]): void => {
  if (loser) return;
  if (step === puzzle.maxFlights - 1) {
    if (distanceKm(pos, puzzle.destination) > puzzle.rangeKm) loser = path;
    return;
  }
  const ctx = { current: COUNTRY_BY_CODE.get(current)!, byCode: COUNTRY_BY_CODE };
  for (const c of [...COUNTRIES].reverse()) {
    if (c.code === current || !test(puzzle.constraints[step]!, c, ctx)) continue;
    if (distanceKm(pos, landing(c)) > puzzle.rangeKm) continue;
    // never accidentally arrive or come into range early
    if (distanceKm(landing(c), puzzle.destination) <= puzzle.rangeKm && step < puzzle.maxFlights - 2) continue;
    losing(landing(c), c.code, step + 1, [...path, c.name]);
  }
};
losing(puzzle.start, puzzle.start.countryCode, 0, []);
// Probes for the first question, for testing feedback: a well-known country that doesn't fit, and one
// that fits but is out of range (null if there is none).
const first = puzzle.constraints[0]!;
const fits = (c: (typeof COUNTRIES)[number]): boolean => c.code !== puzzle.start.countryCode && test(first, c, ctx0);
const famous = COUNTRIES.filter((c) => c.fame === 1);
const wrong = famous.find((c) => c.code !== puzzle.start.countryCode && !fits(c))?.name ?? null;
const far = [...famous, ...COUNTRIES].find((c) => fits(c) && distanceKm(puzzle.start, landing(c)) > puzzle.rangeKm)?.name ?? null;
console.log(JSON.stringify({ lose: loser, probe: { wrong, far }, id: puzzle.id, start: puzzle.start.code, destination: puzzle.destination.code, range: puzzle.rangeKm, par: puzzle.validation.parFlights, questions: puzzle.constraints.map((c, i) => (i > 0 && isRelative(c) ? describe(c) : describe(c, ctx0))), routes: routes.slice(0, 4) }, null, 1));
