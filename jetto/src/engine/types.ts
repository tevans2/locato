import type { Constraint } from "./constraints";

export interface Country {
  readonly code: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly continent: string;
  /** Every continent the country is conventionally in (primary first). */
  readonly continents: readonly string[];
  readonly subregion: string;
  readonly capital: string;
  /** Landing location: the capital. */
  readonly lat: number;
  readonly lng: number;
  readonly areaKm2: number;
  readonly popM: number;
  readonly landlocked: boolean;
  readonly borders: readonly string[];
  readonly equator: boolean;
  readonly seas: readonly string[];
  readonly drivesLeft: boolean;
  /** 1 = globally famous, 3 = obscure. Used by the generator to keep puzzles accessible. */
  readonly fame: 1 | 2 | 3;
}

/** A named place on the map: an airport city or a country's landing city. */
export interface Place {
  /** IATA-style code shown on the boarding pass, e.g. CPT. */
  readonly code: string;
  readonly city: string;
  readonly countryCode: string;
  readonly lat: number;
  readonly lng: number;
}

export interface PuzzleValidation {
  /** Fewest flights that reach the destination. */
  readonly parFlights: number;
  /** Shortest total distance among the par-flight routes, in km. */
  readonly parKm: number;
  /** Number of distinct winning routes within the flight limit. */
  readonly winningRoutes: number;
  /** First moves available, and how many of them can still win. */
  readonly openers: number;
  readonly winningOpeners: number;
  /** Whether the puzzle is still solvable using only well-known (fame tier 1–2) countries. */
  readonly solvableWithFamous: boolean;
  /**
   * Modelled outlook for a typical player (difficulty.ts): the chance it reaches the destination,
   * and the chance it does so in par. Estimates from a player model, rounded to 2 decimals.
   */
  readonly playerWin: number;
  readonly playerPar: number;
  /** 1 (gentle) – 3 (tricky), from playerWin: ≥ 0.8, ≥ 0.6, below. */
  readonly difficulty: 1 | 2 | 3;
}

export interface Puzzle {
  readonly id: string;
  readonly datasetVersion: string;
  readonly start: Place;
  readonly destination: Place;
  readonly maxFlights: number;
  readonly rangeKm: number;
  /** One per non-final flight: `maxFlights - 1` entries. The last flight is always the direct hop. */
  readonly constraints: readonly Constraint[];
  readonly validation: PuzzleValidation;
}
