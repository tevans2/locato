import { CITIES } from "./cities";
import { matching, isRelative, type Constraint, type ConstraintContext } from "./constraints";
import { COUNTRIES, COUNTRY_BY_CODE, DATASET_VERSION } from "./countries";
import { distanceKm } from "./geo";
import { makeRng, pick, type Rng } from "./prng";
import { DEFAULT_MAX_FLIGHTS } from "./rules";
import { validate } from "./solver";
import type { Puzzle } from "./types";

/**
 * Deterministic puzzle generation. A seed always yields the same puzzle (or the same refusal), and
 * every puzzle is run through the exact solver before it is returned: nothing unsolvable, trivial or
 * single-answer ever ships. Used offline to build the daily calendar and at runtime for Free Flight.
 */

const SUBREGIONS = [
  "Western Asia",
  "Southern Asia",
  "South-Eastern Asia",
  "Eastern Asia",
  "Central Asia",
  "Northern Africa",
  "Western Africa",
  "Eastern Africa",
  "Middle Africa",
  "Southern Africa",
  "Northern Europe",
  "Western Europe",
  "Southern Europe",
  "Central America",
  "Caribbean",
  "South America",
];
const CONTINENTS = ["Africa", "Asia", "Europe", "North America", "South America", "Oceania"];
const SEAS = ["Mediterranean Sea", "Black Sea", "Baltic Sea", "Red Sea", "Caspian Sea", "Persian Gulf", "North Sea"];
// Round thresholds that sit in a real gap in the data. Population and area are rounded, versioned
// estimates, so a threshold must not fall within a few percent of any well-known country's value
// (hasMargin is re-checked at load, so refreshing the dataset can never leave a risky threshold live).
const POP_OVER = [15, 80, 160];
const POP_UNDER = [1, 2];
const AREA_OVER = [700_000, 1_400_000, 2_500_000];
const AREA_UNDER = [10_000, 40_000, 60_000];
const THRESHOLD_MARGIN = 0.03;

const KNOWN = COUNTRIES.filter((c) => c.fame <= 2);
function hasMargin(values: readonly number[], threshold: number): boolean {
  return values.every((v) => Math.abs(v - threshold) / threshold >= THRESHOLD_MARGIN);
}
const POPS = KNOWN.map((c) => c.popM);
const AREAS = KNOWN.map((c) => c.areaKm2);

/** A neutral context for counting matches of non-relative constraints. */
const NEUTRAL: ConstraintContext = { current: COUNTRIES[0]!, byCode: COUNTRY_BY_CODE };

function matchCount(c: Constraint): number {
  return matching(c, COUNTRIES, { ...NEUTRAL, current: { ...COUNTRIES[0]!, code: "--" } }).length;
}

function letterChoices(field: "name" | "capital"): string[] {
  const counts = new Map<string, number>();
  for (const c of COUNTRIES) {
    const letter = c[field].normalize("NFD").replace(/[̀-ͯ]/g, "")[0]!.toUpperCase();
    counts.set(letter, (counts.get(letter) ?? 0) + 1);
  }
  return [...counts].filter(([, n]) => n >= 6 && n <= 26).map(([l]) => l);
}
const NAME_LETTERS = letterChoices("name");
const CAPITAL_LETTERS = letterChoices("capital");

const BORDER_TARGETS = COUNTRIES.filter((c) => c.fame <= 2 && c.borders.length >= 4).map((c) => c.code);

type Maker = (rng: Rng) => Constraint | null;

const MAKERS: Record<string, Maker> = {
  initial: (r) => ({ t: "initial", letter: pick(r, NAME_LETTERS) }),
  capitalInitial: (r) => ({ t: "capitalInitial", letter: pick(r, CAPITAL_LETTERS) }),
  popOver: (r) => {
    const m = pick(r, POP_OVER);
    return hasMargin(POPS, m) ? { t: "popOver", m } : null;
  },
  popUnder: (r) => {
    const m = pick(r, POP_UNDER);
    return hasMargin(POPS, m) ? { t: "popUnder", m } : null;
  },
  continent: (r) => ({ t: "continent", v: pick(r, CONTINENTS) }),
  otherContinent: () => ({ t: "otherContinent" }),
  subregion: (r) => ({ t: "subregion", v: pick(r, SUBREGIONS) }),
  landlocked: () => ({ t: "landlocked" }),
  noLandBorders: () => ({ t: "noLandBorders" }),
  equator: () => ({ t: "equator" }),
  sea: (r) => ({ t: "sea", v: pick(r, SEAS) }),
  bordersCountry: (r) => ({ t: "bordersCountry", code: pick(r, BORDER_TARGETS) }),
  bordersAtLeast: (r) => ({ t: "bordersAtLeast", n: pick(r, [4, 5, 6]) }),
  areaOver: (r) => {
    const km2 = pick(r, AREA_OVER);
    return hasMargin(AREAS, km2) ? { t: "areaOver", km2 } : null;
  },
  areaUnder: (r) => {
    const km2 = pick(r, AREA_UNDER);
    return hasMargin(AREAS, km2) ? { t: "areaUnder", km2 } : null;
  },
  smallerPop: () => ({ t: "smallerPop" }),
  largerPop: () => ({ t: "largerPop" }),
  drivesLeft: () => ({ t: "drivesLeft" }),
  hemisphere: (r) => ({ t: "hemisphere", v: pick(r, ["northern", "southern"] as const) }),
};
const KINDS = Object.keys(MAKERS);

/** A constraint with a sensible number of answers: not a giveaway-by-volume, not a single obscure country. */
function makeConstraint(rng: Rng, used: ReadonlySet<string>): Constraint | null {
  for (let i = 0; i < 20; i++) {
    const kind = pick(rng, KINDS);
    if (used.has(kind)) continue;
    const c = MAKERS[kind]!(rng);
    if (!c) continue;
    if (!isRelative(c)) {
      const n = matchCount(c);
      const [lo, hi] = c.t === "equator" ? [8, 20] : c.t === "bordersCountry" ? [4, 12] : [6, 90];
      if (n < lo || n > hi) continue;
    }
    return c;
  }
  return null;
}

export interface GenerateOptions {
  readonly maxFlights?: number;
  /** Prefer an easier opening (more of the first moves can still win). */
  readonly attempts?: number;
}

/**
 * Build a validated puzzle from a seed. Returns null if no acceptable puzzle turns up within the
 * attempt budget (callers then try the next seed), so a bad seed can never leak a bad puzzle.
 */
export function generatePuzzle(seed: string, options: GenerateOptions = {}): Puzzle | null {
  const rng = makeRng(seed);
  const maxFlights = options.maxFlights ?? DEFAULT_MAX_FLIGHTS;
  const attempts = options.attempts ?? 300;

  for (let attempt = 0; attempt < attempts; attempt++) {
    const start = pick(rng, CITIES);
    const destination = pick(rng, CITIES);
    if (start.countryCode === destination.countryCode) continue;
    const direct = distanceKm(start, destination);
    if (direct < 7_500 || direct > 17_500) continue;
    const rangeKm = pick(rng, [5_000, 6_000, 7_000]);
    // Need at least three flights (so there is something to plan) but not an impossible reach.
    if (direct / rangeKm < 1.7 || direct / rangeKm > 3.1) continue;

    const used = new Set<string>();
    const constraints: Constraint[] = [];
    for (let i = 0; i < maxFlights - 1; i++) {
      const c = makeConstraint(rng, used);
      if (!c) break;
      used.add(c.t);
      constraints.push(c);
    }
    if (constraints.length !== maxFlights - 1) continue;

    const def = { start, destination, maxFlights, rangeKm, constraints };
    const validation = validate(def);
    if (!validation) continue;
    if (validation.parFlights < 3 || validation.parFlights > maxFlights - 1) continue;
    if (validation.parFlights === maxFlights - 1 && rng() < 0.6) continue; // tight puzzles stay rare
    if (validation.openers < 5 || validation.winningOpeners < 2) continue;
    if (validation.winningOpeners / validation.openers > 0.8) continue; // too forgiving: nothing to decide
    if (validation.winningRoutes < 6) continue;
    if (!validation.solvableWithFamous) continue;

    return { id: seed, datasetVersion: DATASET_VERSION, start, destination, maxFlights, rangeKm, constraints, validation };
  }
  return null;
}

/** Seed -> puzzle, trying successive derived seeds until one validates. Always terminates with a puzzle. */
export function puzzleFromSeed(seed: string): Puzzle {
  for (let i = 0; i < 40; i++) {
    const p = generatePuzzle(i === 0 ? seed : `${seed}~${i}`);
    if (p) return { ...p, id: seed };
  }
  throw new Error(`No puzzle could be generated for seed ${seed}`);
}

