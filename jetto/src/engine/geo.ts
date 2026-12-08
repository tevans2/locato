/** Great-circle geometry. Everything here is pure and works in degrees at the API boundary. */

export interface LatLng {
  readonly lat: number;
  readonly lng: number;
}

export const EARTH_RADIUS_KM = 6371.0088;

const rad = (deg: number): number => (deg * Math.PI) / 180;
const deg = (r: number): number => (r * 180) / Math.PI;

/** Wrap a longitude into [-180, 180). */
export function wrapLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

/** Haversine great-circle distance in kilometres. Handles the date line and the poles. */
export function distanceKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial compass bearing from a to b, in degrees clockwise from north. */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const dLng = rad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLng);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** The point at `km` along `bearing` from `from`. */
export function destinationPoint(from: LatLng, bearing: number, km: number): LatLng {
  const d = km / EARTH_RADIUS_KM;
  const brng = rad(bearing);
  const lat1 = rad(from.lat);
  const lng1 = rad(from.lng);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng));
  const lng2 = lng1 + Math.atan2(Math.sin(brng) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: deg(lat2), lng: wrapLng(deg(lng2)) };
}

/** Point a fraction t (0..1) of the way along the great circle from a to b. */
export function interpolate(a: LatLng, b: LatLng, t: number): LatLng {
  const d = distanceKm(a, b) / EARTH_RADIUS_KM;
  if (d < 1e-9) return { lat: a.lat, lng: a.lng };
  const A = Math.sin((1 - t) * d) / Math.sin(d);
  const B = Math.sin(t * d) / Math.sin(d);
  const x = A * Math.cos(rad(a.lat)) * Math.cos(rad(a.lng)) + B * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng));
  const y = A * Math.cos(rad(a.lat)) * Math.sin(rad(a.lng)) + B * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng));
  const z = A * Math.sin(rad(a.lat)) + B * Math.sin(rad(b.lat));
  return { lat: deg(Math.atan2(z, Math.hypot(x, y))), lng: deg(Math.atan2(y, x)) };
}

/**
 * Sample a great-circle arc as points whose longitudes are *unwrapped*: continuous, so a flight
 * across the date line goes 170, 179, 181, 190 rather than jumping to -179. The first point keeps
 * `a.lng`; callers draw the arc on a map that repeats every 360 degrees of longitude.
 */
export function arcPoints(a: LatLng, b: LatLng, steps = 48): LatLng[] {
  const points: LatLng[] = [];
  let prev = a.lng;
  for (let i = 0; i <= steps; i++) {
    const p = interpolate(a, b, i / steps);
    let lng = p.lng;
    while (lng - prev > 180) lng -= 360;
    while (lng - prev < -180) lng += 360;
    prev = lng;
    points.push({ lat: p.lat, lng });
  }
  return points;
}

/** The longitude equal to `lng` (mod 360) that is nearest to `reference`. */
export function nearestLng(lng: number, reference: number): number {
  let out = lng;
  while (out - reference > 180) out -= 360;
  while (out - reference < -180) out += 360;
  return out;
}

export const roundKm = (km: number): number => Math.round(km);

export function formatKm(km: number): string {
  return `${Math.round(km).toLocaleString("en-US")} km`;
}
