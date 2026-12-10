import { distanceKm, type LatLng } from "./geo";
import type { Country } from "./types";

/** A flight that lands within this distance of the destination counts as arriving. */
export const ARRIVAL_KM = 60;

/**
 * Wrong answers the plane can take: each one damages the engine, and this many force an emergency
 * landing that ends the trip as a loss. Out-of-range answers don't count (they fit the question).
 */
export const MAX_STRIKES = 3;

/** Default flight allowance. */
export const DEFAULT_MAX_FLIGHTS = 5;

/** Where a flight to a country lands: its designated landing city, the capital. */
export function landing(c: Country): LatLng {
  return { lat: c.lat, lng: c.lng };
}

export function arrives(point: LatLng, destination: LatLng): boolean {
  return distanceKm(point, destination) <= ARRIVAL_KM;
}
