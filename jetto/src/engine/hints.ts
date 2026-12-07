import { COUNTRY_BY_CODE } from "./countries";
import { currentConstraintIndex, type GameState } from "./game";
import { HOLD, solve, type SolveResult } from "./solver";
import type { Puzzle } from "./types";

export const MAX_HINT_LEVEL = 2;

export interface Hint {
  readonly level: number;
  readonly text: string;
  /** True when there is another, more specific hint after this one. */
  readonly more: boolean;
}

/** Exact solve from where the plane is right now (holds included, as in play). */
export function solveFromHere(s: GameState, p: Puzzle): SolveResult {
  const from = { lat: s.position.lat, lng: s.position.lng, countryCode: s.position.countryCode, step: s.flights.length };
  return solve(p, { from, holds: true });
}

/** Whether the destination can still be reached in time from the current position. */
export function canStillWin(s: GameState, p: Puzzle): boolean {
  return s.status === "playing" && solveFromHere(s, p).solvable;
}

/**
 * A graded nudge toward a best next stop, solved from where the plane is right now. Level 1 names
 * the region of a best next country, level 2 adds its first letter. Never the answer itself.
 */
export function hintFor(s: GameState, p: Puzzle, level: number): Hint | null {
  if (currentConstraintIndex(s, p) === null) return null;
  const result = solveFromHere(s, p);
  const lvl = Math.max(1, Math.min(MAX_HINT_LEVEL, level));
  if (!result.solvable) {
    return { level: lvl, text: `From here, no route reaches ${p.destination.city} in time. Fly on and finish as close as you can.`, more: false };
  }
  const via = result.bestRoute[0];
  if (!via) {
    return { level: lvl, text: `${p.destination.city} is within range. Flying direct is the quickest way.`, more: false };
  }
  if (via === HOLD) {
    return { level: lvl, text: "Your best move is to hold: skip this question and wait for the next one.", more: false };
  }
  const country = COUNTRY_BY_CODE.get(via)!;
  if (lvl === 1) return { level: 1, text: `A strong next stop is in ${country.subregion}.`, more: true };
  return { level: 2, text: `A strong next stop is in ${country.subregion}, and its name begins with ${country.name[0]!.toUpperCase()}.`, more: false };
}
