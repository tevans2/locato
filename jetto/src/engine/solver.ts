import { test, type Constraint, type ConstraintContext } from "./constraints";
import { COUNTRIES, COUNTRY_BY_CODE } from "./countries";
import { distanceKm } from "./geo";
import { arrives, landing } from "./rules";
import type { Country, Place, PuzzleValidation } from "./types";

export interface SolvableDefinition {
  readonly start: Place;
  readonly destination: Place;
  readonly maxFlights: number;
  readonly rangeKm: number;
  readonly constraints: readonly Constraint[];
}

export interface SolveOptions {
  /** Restrict the countries a route may use (e.g. only well-known ones). */
  readonly allow?: (c: Country) => boolean;
  /** Solve from mid-game: where the plane is now and how many flights have been used. */
  readonly from?: { readonly lat: number; readonly lng: number; readonly countryCode: string; readonly step: number };
}

export interface SolveResult {
  readonly solvable: boolean;
  readonly parFlights: number;
  readonly parKm: number;
  /** Winning routes of any length within the flight limit. */
  readonly winningRoutes: number;
  /** Countries that are legal first moves. */
  readonly openers: readonly string[];
  /** The first moves from which the destination can still be reached in time. */
  readonly winningOpeners: readonly string[];
  /** One shortest winning route as the countries to name, in order; the final direct hop is implied. */
  readonly bestRoute: readonly string[];
}

interface Node {
  flights: number;
  km: number;
  routes: number;
  /** The best next country from here (undefined when the best move is the direct hop). */
  via?: string;
}

const LOST: Node = { flights: Infinity, km: Infinity, routes: 0 };

/**
 * Exhaustive search, memoised on (current country, flights used). The state is small (about 196
 * countries x a handful of steps), so this is exact and takes a millisecond or two. Rules mirrored
 * from play: a non-final flight must satisfy that flight's constraint and be within range; the
 * destination can be flown to directly whenever it is in range; the last flight must be direct.
 */
export function solve(def: SolvableDefinition, options: SolveOptions = {}): SolveResult {
  const origin = options.from ?? { lat: def.start.lat, lng: def.start.lng, countryCode: def.start.countryCode, step: 0 };
  const startCountry = COUNTRY_BY_CODE.get(origin.countryCode);
  if (!startCountry) throw new Error(`Unknown start country ${origin.countryCode}`);
  const allowed = options.allow ? COUNTRIES.filter(options.allow) : COUNTRIES;
  const memo = new Map<string, Node>();

  const ctxFor = (current: Country): ConstraintContext => ({ current, byCode: COUNTRY_BY_CODE });

  // `from` is where the plane is; `current` is the country it is in (undefined only never: the start city has one).
  const best = (fromKey: string, from: { lat: number; lng: number }, current: Country, step: number): Node => {
    const key = `${fromKey}|${step}`;
    const hit = memo.get(key);
    if (hit) return hit;

    let node: Node = LOST;
    const direct = distanceKm(from, def.destination);
    if (direct <= def.rangeKm) node = { flights: 1, km: direct, routes: 1 };
    const routesViaDirect = node.routes;

    if (step < def.maxFlights - 1) {
      const constraint = def.constraints[step]!;
      const ctx = ctxFor(current);
      let routes = routesViaDirect;
      for (const cand of allowed) {
        if (cand.code === current.code || !test(constraint, cand, ctx)) continue;
        const d = distanceKm(from, landing(cand));
        if (d > def.rangeKm) continue;
        let sub: Node;
        if (arrives(landing(cand), def.destination)) sub = { flights: 0, km: 0, routes: 1 };
        else sub = best(cand.code, landing(cand), cand, step + 1);
        if (sub.routes === 0) continue;
        routes += sub.routes;
        const flights = 1 + sub.flights;
        const km = d + sub.km;
        if (flights < node.flights || (flights === node.flights && km < node.km)) node = { flights, km, routes: 0, via: cand.code };
      }
      node = { ...node, routes };
    }
    memo.set(key, node);
    return node;
  };

  const startNode = best(options.from ? "FROM" : "START", origin, startCountry, origin.step);

  const bestRoute: string[] = [];
  for (let step = origin.step, node = startNode; node.via && step < def.maxFlights; step++) {
    bestRoute.push(node.via);
    const next = COUNTRY_BY_CODE.get(node.via)!;
    if (arrives(landing(next), def.destination)) break;
    node = memo.get(`${node.via}|${step + 1}`) ?? LOST;
  }

  const openers: string[] = [];
  const winningOpeners: string[] = [];
  const ctx = ctxFor(startCountry);
  const first = def.constraints[origin.step];
  if (first && def.maxFlights >= 2) {
    for (const cand of allowed) {
      if (cand.code === startCountry.code || !test(first, cand, ctx)) continue;
      if (distanceKm(origin, landing(cand)) > def.rangeKm) continue;
      openers.push(cand.code);
      const wins = arrives(landing(cand), def.destination) || best(cand.code, landing(cand), cand, origin.step + 1).routes > 0;
      if (wins) winningOpeners.push(cand.code);
    }
  }

  return {
    solvable: startNode.routes > 0,
    parFlights: startNode.flights,
    parKm: startNode.km,
    winningRoutes: startNode.routes,
    openers,
    winningOpeners,
    bestRoute,
  };
}

/** Full validation metadata for a puzzle, or null when it fails to meet the publishing bar. */
export function validate(def: SolvableDefinition): PuzzleValidation | null {
  const all = solve(def);
  if (!all.solvable) return null;
  const famous = solve(def, { allow: (c) => c.fame <= 2 });
  const ratio = all.openers.length ? all.winningOpeners.length / all.openers.length : 0;
  return {
    parFlights: all.parFlights,
    parKm: Math.round(all.parKm),
    winningRoutes: all.winningRoutes,
    openers: all.openers.length,
    winningOpeners: all.winningOpeners.length,
    solvableWithFamous: famous.solvable,
    difficulty: ratio >= 0.5 ? 1 : ratio >= 0.25 ? 2 : 3,
  };
}
