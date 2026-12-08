import { CITIES } from "./cities";
import { matching, isRelative, test, type Constraint, type ConstraintContext } from "./constraints";
import { distancesFrom } from "./distances";
import { COUNTRIES, COUNTRY_BY_CODE, DATASET_VERSION } from "./countries";
import { distanceKm } from "./geo";
import { makeRng, pick, type Rng } from "./prng";
import { DEFAULT_MAX_FLIGHTS } from "./rules";
import { validate } from "./solver";
import type { Place, Puzzle } from "./types";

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
  nameLength: (r) => ({ t: "nameLength", n: pick(r, [4, 5]) }),
  nameEnds: (r) => ({ t: "nameEnds", suffix: pick(r, ["stan", "land", "ia"]) }),
  capitalSameInitial: () => ({ t: "capitalSameInitial" }),
  chain: () => ({ t: "chain" }),
  bordersCurrent: () => ({ t: "bordersCurrent" }),
};

/**
 * How often each kind of question comes up. Questions a curious non-expert can reason about (maps,
 * neighbours, coastlines, word play) come up most; ones that hinge on knowing a statistic (exact
 * areas, neighbour counts, population cut-offs) are kept as occasional spice.
 */
const WEIGHTS: Record<keyof typeof MAKERS, number> = {
  continent: 1,
  subregion: 1.2,
  otherContinent: 1,
  landlocked: 1.2,
  noLandBorders: 1,
  equator: 1.2,
  sea: 1.1,
  bordersCountry: 1.2,
  bordersCurrent: 1.1,
  chain: 1.1,
  initial: 0.8,
  capitalInitial: 0.8,
  capitalSameInitial: 0.7,
  nameLength: 0.8,
  nameEnds: 1,
  drivesLeft: 1.1,
  hemisphere: 0.7,
  popOver: 0.8,
  largerPop: 0.5,
  smallerPop: 0.5,
  areaOver: 0.5,
  areaUnder: 0.25,
  popUnder: 0.4,
  bordersAtLeast: 0.3,
};
const KINDS = Object.keys(MAKERS);
const TOTAL_WEIGHT = KINDS.reduce((sum, k) => sum + WEIGHTS[k]!, 0);
function pickKind(rng: Rng): string {
  let r = rng() * TOTAL_WEIGHT;
  for (const k of KINDS) if ((r -= WEIGHTS[k]!) < 0) return k;
  return KINDS[KINDS.length - 1]!;
}

/** A constraint with a sensible number of answers: not a giveaway-by-volume, not a single obscure country. */
function makeConstraint(rng: Rng, used: ReadonlySet<string>): Constraint | null {
  for (let i = 0; i < 20; i++) {
    const kind = pickKind(rng);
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
  readonly attempts?: number;
  /** Only accept a puzzle of this difficulty (1 gentle – 3 tricky). */
  readonly difficulty?: 1 | 2 | 3;
}

const MIN_OPENERS = 5;
/** Publishing bar on the modelled player (difficulty.ts): it should usually make it... */
const MIN_PLAYER_WIN = 0.4;
/** ...but not hit the best possible route without thinking. */
const MAX_PLAYER_PAR = 0.85;

function countOpeners(start: Place, first: Constraint, rangeKm: number): number {
  const current = COUNTRY_BY_CODE.get(start.countryCode)!;
  const ctx = { current, byCode: COUNTRY_BY_CODE };
  const row = distancesFrom(start);
  let n = 0;
  COUNTRIES.forEach((c, j) => {
    if (c.code !== current.code && row[j]! <= rangeKm && test(first, c, ctx)) n++;
  });
  return n;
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
    // Cheap pre-check before the exact solve: the opening question needs enough in-range answers.
    if (countOpeners(start, constraints[0]!, rangeKm) < MIN_OPENERS) continue;

    const def = { start, destination, maxFlights, rangeKm, constraints };
    const validation = validate(def);
    if (!validation) continue;
    if (validation.parFlights < 3 || validation.parFlights > maxFlights - 1) continue;
    if (validation.parFlights === maxFlights - 1 && rng() < 0.6) continue; // tight puzzles stay rare
    if (validation.openers < MIN_OPENERS || validation.winningOpeners < 2) continue;
    if (validation.winningOpeners / validation.openers > 0.8) continue; // too forgiving: nothing to decide
    if (validation.winningRoutes < 6) continue;
    if (!validation.solvableWithFamous) continue;
    // How a typical player fares (see difficulty.ts): not punishing, and not a no-brainer.
    if (validation.playerWin < MIN_PLAYER_WIN || validation.playerPar > MAX_PLAYER_PAR) continue;
    if (options.difficulty && validation.difficulty !== options.difficulty) continue;

    return { id: seed, datasetVersion: DATASET_VERSION, start, destination, maxFlights, rangeKm, constraints, validation };
  }
  return null;
}

/** Free Flight seeds may carry a difficulty prefix: "e-", "m-" or "h-" (easy, medium, hard). */
export function seedDifficulty(seed: string): 1 | 2 | 3 | undefined {
  const m = /^([emh])-/.exec(seed);
  return m ? ({ e: 1, m: 2, h: 3 } as const)[m[1] as "e" | "m" | "h"] : undefined;
}

/** Seed -> puzzle, trying successive derived seeds until one validates. Always terminates with a puzzle. */
export function puzzleFromSeed(seed: string): Puzzle {
  const difficulty = seedDifficulty(seed);
  for (let i = 0; i < 60; i++) {
    const p = generatePuzzle(i === 0 ? seed : `${seed}~${i}`, difficulty && i < 40 ? { difficulty } : {});
    if (p) return { ...p, id: seed };
  }
  throw new Error(`No puzzle could be generated for seed ${seed}`);
}

