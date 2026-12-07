import { COUNTRIES } from "./countries";
import { distanceKm, type LatLng } from "./geo";
import { landing } from "./rules";

/**
 * Cached great-circle distances to every country's landing city, indexed like COUNTRIES. The
 * solver, generator and difficulty model ask for the same capital-to-capital distances hundreds of
 * thousands of times per puzzle; computing the ~38k pairs once keeps Free Flight generation fast.
 */
const N = COUNTRIES.length;
const INDEX = new Map(COUNTRIES.map((c, i) => [c.code, i]));
let matrix: Float64Array | null = null;

function capitalMatrix(): Float64Array {
  if (matrix) return matrix;
  const m = new Float64Array(N * N);
  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      const d = distanceKm(landing(COUNTRIES[i]!), landing(COUNTRIES[j]!));
      m[i * N + j] = d;
      m[j * N + i] = d;
    }
  }
  return (matrix = m);
}

/**
 * Distances from `at` to every landing city. When `countryCode` is given and `at` is that country's
 * landing city, the cached row is returned; otherwise the row is computed.
 */
export function distancesFrom(at: LatLng, countryCode?: string): Float64Array {
  const i = countryCode === undefined ? undefined : INDEX.get(countryCode);
  if (i !== undefined) {
    const own = landing(COUNTRIES[i]!);
    if (own.lat === at.lat && own.lng === at.lng) return capitalMatrix().subarray(i * N, (i + 1) * N);
  }
  const row = new Float64Array(N);
  for (let j = 0; j < N; j++) row[j] = distanceKm(at, landing(COUNTRIES[j]!));
  return row;
}
