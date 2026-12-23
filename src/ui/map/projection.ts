/**
 * The world map's projection: Patterson's cylindrical. Countries keep the shapes people know, the
 * poles stay modest, and east meets west, so the map can wrap round. Units are radians across.
 */
const RADIANS = Math.PI / 180;
const C1 = 1.0148;
const C2 = 0.23185;
const C3 = -0.14499;
const C4 = 0.02406;

/** Longitude, latitude in degrees. */
export type LngLat = readonly [number, number];

export const TURN = Math.PI * 2;
export const toRadians = (degrees: number): number => degrees * RADIANS;

export function projectX(lng: number): number {
  return lng * RADIANS;
}

export function projectY(lat: number): number {
  const p = Math.max(-90, Math.min(90, lat)) * RADIANS;
  const q = p * p;
  return -p * (C1 + q * q * (C2 + q * (C3 + q * C4)));
}

/** Back from the map to degrees; null above or below the poles. */
export function unproject(x: number, y: number): LngLat | null {
  let p = -y * 0.88;
  for (let step = 0; step < 9; step += 1) {
    const q = p * p;
    const value = p * (C1 + q * q * (C2 + q * (C3 + q * C4))) + y;
    const slope = C1 + q * q * (5 * C2 + q * (7 * C3 + q * 9 * C4));
    const move = value / slope;
    p -= move;
    if (Math.abs(move) < 1e-9) break;
  }
  return Math.abs(p) > Math.PI / 2 ? null : [x / RADIANS, p / RADIANS];
}

/** Longitude brought back to -180…180. */
export function wrapLongitude(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}
