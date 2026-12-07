import { test } from "./constraints";
import { COUNTRIES, COUNTRY_BY_CODE } from "./countries";
import { distancesFrom } from "./distances";
import { distanceKm } from "./geo";
import { ARRIVAL_KM, landing } from "./rules";
import type { SolvableDefinition } from "./solver";
import type { Country } from "./types";

/**
 * How a typical player fares on a puzzle, computed exactly rather than sampled.
 *
 * The model player knows the well-known countries (fame tier 1–2; anything else only when nothing
 * well-known fits), flies direct as soon as the destination is in range, holds when no country it
 * knows fits within range, and otherwise picks a fitting in-range country with a preference for
 * ones nearer the destination: weight exp(-distance-to-destination / temperature). It doesn't plan
 * ahead, which is exactly what the puzzles reward. The result is a modelled estimate used to tune
 * and grade puzzles, not a measurement of real players.
 */
export interface PlayerOutlook {
  /** Probability the model player reaches the destination. */
  readonly win: number;
  /** Probability it does so in the puzzle's par (fewest possible) flights. */
  readonly par: number;
}

const DEFAULT_TEMPERATURE_KM = 1500;

export function playerOutlook(def: SolvableDefinition, parFlights: number, temperatureKm = DEFAULT_TEMPERATURE_KM): PlayerOutlook {
  const toDestination = distancesFrom(def.destination);
  // memo: (country key, step) -> distribution over flights-to-finish: [P(win at exactly k more flights)...]
  const memo = new Map<string, number[]>();
  const startCountry = COUNTRY_BY_CODE.get(def.start.countryCode)!;

  const go = (key: string, pos: { lat: number; lng: number }, current: Country, step: number): number[] => {
    const id = `${key}|${step}`;
    const hit = memo.get(id);
    if (hit) return hit;
    const out = new Array<number>(def.maxFlights + 1).fill(0);
    if (distanceKm(pos, def.destination) <= def.rangeKm) {
      out[1] = 1; // direct hop
    } else if (step < def.maxFlights - 1) {
      const constraint = def.constraints[step]!;
      const ctx = { current, byCode: COUNTRY_BY_CODE };
      const row = distancesFrom(pos, key === current.code ? current.code : undefined);
      const fitting: number[] = [];
      for (let j = 0; j < COUNTRIES.length; j++) {
        const c = COUNTRIES[j]!;
        if (c.code !== current.code && row[j]! <= def.rangeKm && test(constraint, c, ctx)) fitting.push(j);
      }
      const known = fitting.filter((j) => COUNTRIES[j]!.fame <= 2);
      const options = known.length ? known : fitting;
      if (!options.length) {
        const sub = go(key, pos, current, step + 1); // hold
        for (let k = 0; k < def.maxFlights; k++) out[k + 1]! += sub[k]!;
      } else {
        const weights = options.map((j) => Math.exp(-toDestination[j]! / temperatureKm));
        const total = weights.reduce((a, b) => a + b, 0);
        options.forEach((j, i) => {
          const c = COUNTRIES[j]!;
          const pr = weights[i]! / total;
          if (toDestination[j]! <= ARRIVAL_KM) {
            out[1]! += pr;
            return;
          }
          const sub = go(c.code, landing(c), c, step + 1);
          for (let k = 0; k < def.maxFlights; k++) out[k + 1]! += pr * sub[k]!;
        });
      }
    }
    memo.set(id, out);
    return out;
  };

  const dist = go("START", def.start, startCountry, 0);
  const win = dist.reduce((a, b) => a + b, 0);
  const par = dist.slice(0, parFlights + 1).reduce((a, b) => a + b, 0);
  return { win, par };
}
