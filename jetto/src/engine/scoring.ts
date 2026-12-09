import { flightsUsed, holdsUsed, kmFlown, kmToDestination, type GameState } from "./game";
import { distanceKm } from "./geo";
import type { Puzzle } from "./types";

export type Grade = "Captain" | "First Officer" | "Navigator" | "Cadet";

export interface Summary {
  readonly won: boolean;
  readonly flights: number;
  readonly maxFlights: number;
  readonly km: number;
  /** Great-circle start->destination distance divided by distance flown (0..1). Null if nothing flown. */
  readonly efficiency: number | null;
  /** If not won: how far the plane ended from the destination. */
  readonly remainingKm: number;
  readonly invalidAttempts: number;
  /** The trip ended in an emergency landing after too many wrong answers. */
  readonly grounded: boolean;
  /** Flights spent holding position (skipped questions); they count toward `flights`. */
  readonly holds: number;
  readonly grade: Grade | null;
  readonly parFlights: number;
}

/**
 * Route efficiency = direct great-circle distance from start to destination / total distance flown.
 * 100% would be a perfectly straight route; it can't exceed 100% because the great circle is the
 * shortest path between the two points.
 */
export function routeEfficiency(puzzle: Puzzle, flownKm: number): number | null {
  if (flownKm <= 0) return null;
  return Math.min(1, distanceKm(puzzle.start, puzzle.destination) / flownKm);
}

/**
 * Grade for a successful run, relative to what this puzzle allows: Captain matches the
 * solver's best (par) flight count, then one flight over par, two over, and beyond. Time never counts.
 */
export function gradeFor(flights: number, parFlights: number): Grade {
  const over = flights - parFlights;
  if (over <= 0) return "Captain";
  if (over === 1) return "First Officer";
  if (over === 2) return "Navigator";
  return "Cadet";
}

export function summarize(s: GameState, p: Puzzle): Summary {
  const won = s.status === "won";
  const km = kmFlown(s);
  const flights = flightsUsed(s);
  return {
    won,
    flights,
    maxFlights: p.maxFlights,
    km: Math.round(km),
    efficiency: routeEfficiency(p, km),
    remainingKm: won ? 0 : Math.round(kmToDestination(s, p)),
    invalidAttempts: s.invalidAttempts,
    grounded: s.grounded === true,
    holds: holdsUsed(s),
    grade: won ? gradeFor(flights, p.validation.parFlights) : null,
    parFlights: p.validation.parFlights,
  };
}

/**
 * Ordering of results for any leaderboard: reaching the destination beats everything, then fewer
 * flights, then less distance, then fewer wrong answers. Failed runs order by how close they ended.
 * Negative = a is better.
 */
export function compareResults(a: Summary, b: Summary): number {
  if (a.won !== b.won) return a.won ? -1 : 1;
  if (a.won) return a.flights - b.flights || a.km - b.km || a.invalidAttempts - b.invalidAttempts;
  return a.remainingKm - b.remainingKm || a.km - b.km || a.invalidAttempts - b.invalidAttempts;
}
