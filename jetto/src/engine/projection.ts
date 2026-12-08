/**
 * Miller cylindrical projection in "degree units": x is longitude in degrees, y is the projected
 * northing scaled to the same degrees-per-unit as x (north is up, so y is negated for SVG).
 * x is linear in longitude, so the world tiles seamlessly every 360 units, which is what lets the
 * map repeat across the date line without special cases.
 */
const MAX_LAT = 85;

export function projectMiller(lat: number, lng: number): [number, number] {
  const phi = (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180;
  const y = 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * phi));
  return [lng, -y * (180 / Math.PI)];
}

/** Width of one full world in projection units. */
export const WORLD_WIDTH = 360;
/** Vertical extent of the world in projection units, from the north limit to the south limit. */
export const WORLD_TOP = projectMiller(MAX_LAT, 0)[1];
export const WORLD_BOTTOM = projectMiller(-MAX_LAT, 0)[1];
