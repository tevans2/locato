import { explain, test, type ConstraintContext } from "./constraints";
import { COUNTRIES, COUNTRY_BY_CODE } from "./countries";
import { distanceKm, type LatLng } from "./geo";
import { arrives, landing, MAX_STRIKES } from "./rules";
import type { Country, Puzzle } from "./types";

export const STATE_VERSION = 1;

export type GameMode = "daily" | "free";
export type GameStatus = "playing" | "won" | "lost";

export interface Position extends LatLng {
  readonly label: string;
  /** The country the plane is in. */
  readonly countryCode: string;
}

export interface Flight {
  readonly from: Position;
  readonly to: Position;
  readonly km: number;
  /** "country" for a constrained flight, "direct" for a hop to the destination. */
  /** "hold" spends the flight to skip its question without moving (from === to, 0 km). */
  readonly kind: "country" | "direct" | "hold";
  /** Index of the constraint this flight satisfied (or skipped, for a hold); -1 for a direct flight. */
  readonly constraintIndex: number;
}

/** Everything needed to resume a game. Plain JSON, so it survives a refresh. */
export interface GameState {
  readonly version: number;
  readonly puzzleId: string;
  /** Fingerprint of the puzzle's data, so a changed puzzle or dataset never resumes an old game. */
  readonly sig: string;
  readonly mode: GameMode;
  readonly status: GameStatus;
  readonly position: Position;
  readonly flights: readonly Flight[];
  /** Wrong answers that were deliberately submitted (not autocomplete browsing). Each one damages the engine. */
  readonly invalidAttempts: number;
  /** True when the trip ended in an emergency landing: MAX_STRIKES wrong answers. Absent otherwise. */
  readonly grounded?: boolean;
  /** Right answers that were out of range (not counted as wrong). */
  readonly outOfRangeAttempts: number;
  /** Hints taken. Free for scoring, but recorded. Absent in games saved before hints existed. */
  readonly hints?: number;
  readonly startedAt: number;
  readonly completedAt: number | null;
}

export const puzzleSig = (p: Puzzle): string => `${p.datasetVersion}|${p.start.code}>${p.destination.code}|${p.rangeKm}|${p.maxFlights}|${p.constraints.map((c) => JSON.stringify(c)).join(";")}`;

export function startGame(puzzle: Puzzle, mode: GameMode, now: number): GameState {
  const startCountry = COUNTRY_BY_CODE.get(puzzle.start.countryCode)!;
  return {
    version: STATE_VERSION,
    puzzleId: puzzle.id,
    sig: puzzleSig(puzzle),
    mode,
    status: "playing",
    position: { lat: puzzle.start.lat, lng: puzzle.start.lng, label: puzzle.start.city, countryCode: startCountry.code },
    flights: [],
    invalidAttempts: 0,
    outOfRangeAttempts: 0,
    hints: 0,
    startedAt: now,
    completedAt: null,
  };
}

export const flightsUsed = (s: GameState): number => s.flights.length;
/** Wrong answers the engine can still take before an emergency landing (0 once grounded). */
export const strikesLeft = (s: GameState): number => Math.max(0, MAX_STRIKES - s.invalidAttempts);
export const flightsRemaining = (s: GameState, p: Puzzle): number => p.maxFlights - s.flights.length;
export const kmFlown = (s: GameState): number => s.flights.reduce((sum, f) => sum + f.km, 0);
export const kmToDestination = (s: GameState, p: Puzzle): number => distanceKm(s.position, p.destination);
export const canFlyDirect = (s: GameState, p: Puzzle): boolean =>
  s.status === "playing" && flightsRemaining(s, p) >= 1 && kmToDestination(s, p) <= p.rangeKm;

/** The constraint that applies to the next flight, or null when only the direct hop remains. */
export function currentConstraintIndex(s: GameState, p: Puzzle): number | null {
  return s.status === "playing" && s.flights.length < p.maxFlights - 1 ? s.flights.length : null;
}

export function contextFor(s: GameState): ConstraintContext {
  return { current: COUNTRY_BY_CODE.get(s.position.countryCode)!, byCode: COUNTRY_BY_CODE };
}

export type Evaluation =
  | { readonly kind: "ok"; readonly km: number }
  | { readonly kind: "wrong"; readonly reason: string }
  | { readonly kind: "outOfRange"; readonly km: number; readonly over: number }
  | { readonly kind: "here"; readonly reason: string }
  | { readonly kind: "finished" }
  | { readonly kind: "directOnly"; readonly reason: string };

/** Check a chosen country without changing the game: the single source of truth for what counts. */
export function evaluate(s: GameState, p: Puzzle, countryCode: string): Evaluation {
  const idx = currentConstraintIndex(s, p);
  if (s.status !== "playing") return { kind: "finished" };
  const candidate = COUNTRY_BY_CODE.get(countryCode);
  if (!candidate) return { kind: "wrong", reason: "That isn't a country Jetto knows." };
  if (idx === null) return { kind: "directOnly", reason: "This is your last flight, so it has to go straight to " + p.destination.city + "." };
  if (candidate.code === s.position.countryCode) return { kind: "here", reason: `You're already in ${candidate.name}.` };
  const ctx = contextFor(s);
  const constraint = p.constraints[idx]!;
  if (!test(constraint, candidate, ctx)) return { kind: "wrong", reason: explain(constraint, candidate, ctx) };
  const km = distanceKm(s.position, landing(candidate));
  if (km > p.rangeKm) return { kind: "outOfRange", km, over: km - p.rangeKm };
  return { kind: "ok", km };
}

/** Preview of a country's landing distance, for showing before the player commits. */
export function previewKm(s: GameState, countryCode: string): number | null {
  const c = COUNTRY_BY_CODE.get(countryCode);
  return c ? distanceKm(s.position, landing(c)) : null;
}

function finish(s: GameState, p: Puzzle, now: number, reachedDestination: boolean): GameState {
  if (reachedDestination) return { ...s, status: "won", completedAt: now };
  if (flightsRemaining(s, p) <= 0) return { ...s, status: "lost", completedAt: now };
  // One flight left but the destination is out of reach: nothing can change the outcome.
  if (flightsRemaining(s, p) === 1 && kmToDestination(s, p) > p.rangeKm) return { ...s, status: "lost", completedAt: now };
  return s;
}

export type CommitResult = { readonly ok: true; readonly state: GameState; readonly flight: Flight } | { readonly ok: false; readonly state: GameState; readonly evaluation: Evaluation };

/**
 * Commit a flight to a country. A wrong answer never consumes a flight, but it damages the engine:
 * the MAX_STRIKES-th ends the trip where the plane is (lost, grounded).
 */
export function commitCountry(s: GameState, p: Puzzle, countryCode: string, now: number): CommitResult {
  const evaluation = evaluate(s, p, countryCode);
  if (evaluation.kind !== "ok") {
    const state =
      evaluation.kind === "wrong"
        ? strike(s, now)
        : evaluation.kind === "outOfRange"
          ? { ...s, outOfRangeAttempts: s.outOfRangeAttempts + 1 }
          : s;
    return { ok: false, state, evaluation };
  }
  const target = COUNTRY_BY_CODE.get(countryCode)!;
  const to: Position = { ...landing(target), label: target.capital, countryCode: target.code };
  const flight: Flight = { from: s.position, to, km: evaluation.km, kind: "country", constraintIndex: s.flights.length };
  const moved: GameState = { ...s, position: to, flights: [...s.flights, flight] };
  return { ok: true, state: finish(moved, p, now, arrives(to, p.destination)), flight };
}

function strike(s: GameState, now: number): GameState {
  const invalidAttempts = s.invalidAttempts + 1;
  return invalidAttempts >= MAX_STRIKES ? { ...s, invalidAttempts, status: "lost", grounded: true, completedAt: now } : { ...s, invalidAttempts };
}

/** Fly straight to the destination. Always allowed when it's in range; ignores the constraint. */
export function commitDirect(s: GameState, p: Puzzle, now: number): CommitResult {
  if (s.status !== "playing") return { ok: false, state: s, evaluation: { kind: "finished" } };
  if (!canFlyDirect(s, p)) {
    const km = kmToDestination(s, p);
    return { ok: false, state: { ...s, outOfRangeAttempts: s.outOfRangeAttempts + 1 }, evaluation: { kind: "outOfRange", km, over: km - p.rangeKm } };
  }
  const to: Position = { lat: p.destination.lat, lng: p.destination.lng, label: p.destination.city, countryCode: p.destination.countryCode };
  const flight: Flight = { from: s.position, to, km: kmToDestination(s, p), kind: "direct", constraintIndex: -1 };
  const moved: GameState = { ...s, position: to, flights: [...s.flights, flight] };
  return { ok: true, state: finish(moved, p, now, true), flight };
}

/** Saved state is only trusted if it matches this puzzle and format; anything else starts fresh. */
export function isCompatible(saved: unknown, p: Puzzle): saved is GameState {
  const s = saved as Partial<GameState> | null;
  return !!s && s.version === STATE_VERSION && s.puzzleId === p.id && s.sig === puzzleSig(p) && Array.isArray(s.flights) && !!s.position && typeof s.status === "string";
}

/**
 * Hold position: spend this flight to skip its question and stay where you are. Always available
 * while a question is open, so a player is never stuck, whether no country fits within range or
 * they simply can't think of one. It costs a flight, which is the whole penalty.
 */
export function commitHold(s: GameState, p: Puzzle, now: number): CommitResult {
  if (s.status !== "playing") return { ok: false, state: s, evaluation: { kind: "finished" } };
  const idx = currentConstraintIndex(s, p);
  if (idx === null) return { ok: false, state: s, evaluation: { kind: "directOnly", reason: "This is your last flight, so it has to go straight to " + p.destination.city + "." } };
  const flight: Flight = { from: s.position, to: s.position, km: 0, kind: "hold", constraintIndex: idx };
  const moved: GameState = { ...s, flights: [...s.flights, flight] };
  return { ok: true, state: finish(moved, p, now, false), flight };
}

/** Every country that would be accepted for the current flight right now (fits and is in range). */
export function acceptedAnswers(s: GameState, p: Puzzle): Country[] {
  const idx = currentConstraintIndex(s, p);
  if (idx === null) return [];
  const ctx = contextFor(s);
  const constraint = p.constraints[idx]!;
  return COUNTRIES.filter((c) => c.code !== s.position.countryCode && test(constraint, c, ctx) && distanceKm(s.position, landing(c)) <= p.rangeKm);
}

export const holdsUsed = (s: GameState): number => s.flights.filter((f) => f.kind === "hold").length;

export const hintsTaken = (s: GameState): number => s.hints ?? 0;
export const withHint = (s: GameState): GameState => ({ ...s, hints: hintsTaken(s) + 1 });
