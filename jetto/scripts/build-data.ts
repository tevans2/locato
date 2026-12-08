/**
 * Builds Jetto's self-contained geography data from Locato's datasets, so the Jetto app deploys
 * with no runtime dependency on the game:
 *
 *   src/data/countries.json  country records used by the constraint engine, autocomplete and solver
 *   src/data/map.json        simplified country outlines, pre-projected (Miller) as SVG path strings
 *
 * Run from jetto/:  bun scripts/build-data.ts      (re-run only when Locato's data changes)
 *
 * Sources (all already vendored in Locato):
 *   - src/core/countries/*           names, aliases, capitals, area, borders, landlocked (world-countries, ODbL)
 *   - src/core/worldsplit/population 2024 population in millions (UN WPP 2024 via Our World in Data)
 *   - public/assets/world-map.json   country polygons (used for the map and an equator sanity check)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { rawCountries } from "../../src/core/countries/countries";
import { GENERATED_COUNTRY_PROFILES } from "../../src/core/countries/profiles.data";
import { CURATED_COUNTRY_PROFILES } from "../../src/core/countries/profiles.curated";
import { WORLD_SPLIT_POPULATION_MILLIONS } from "../../src/core/worldsplit/population";
import { fameTier } from "../../src/core/countries/fame";
import { projectMiller } from "../src/engine/projection";

export const DATASET_VERSION = "2026.12.1";

/**
 * Countries whose territory is crossed by the equator. Curated rather than derived: the polygon
 * data spans the equator for France only because it includes overseas territories (French Guiana,
 * Réunion), and São Tomé and Príncipe is crossed by it at Ilhéu das Rolas, which is too small for
 * the map data. scripts/build-data cross-checks this against the polygons and fails on surprises.
 */
const EQUATOR = ["BR", "CO", "CG", "CD", "EC", "GA", "ID", "KE", "KI", "SO", "ST", "UG"];

/** Coastal countries by sea (basin countries). Curated, conservative lists. */
const SEAS: Record<string, string[]> = {
  "Mediterranean Sea": ["ES", "FR", "MC", "IT", "MT", "SI", "HR", "BA", "ME", "AL", "GR", "TR", "CY", "SY", "LB", "IL", "PS", "EG", "LY", "TN", "DZ", "MA"],
  "Black Sea": ["TR", "BG", "RO", "UA", "RU", "GE"],
  "Baltic Sea": ["SE", "FI", "EE", "LV", "LT", "PL", "DE", "DK", "RU"],
  "Red Sea": ["EG", "SD", "ER", "DJ", "SA", "YE", "JO", "IL"],
  "Caspian Sea": ["RU", "KZ", "TM", "IR", "AZ"],
  "Persian Gulf": ["IR", "IQ", "KW", "SA", "BH", "QA", "AE", "OM"],
  "North Sea": ["GB", "NO", "DK", "DE", "NL", "BE", "FR"],
};

/**
 * Transcontinental countries count for every continent they are conventionally in, so "Name a
 * country in Europe" accepts Turkey and Russia and "Name a country in Asia" accepts Russia and Egypt.
 * Locato's own `continent` stays the primary one.
 */
const ALSO_IN: Record<string, string[]> = { TR: ["Europe"], CY: ["Europe"], RU: ["Asia"], KZ: ["Europe"], GE: ["Europe"], AZ: ["Europe"], AM: ["Europe"], EG: ["Asia"] };

const codes = new Set(rawCountries.map((c) => c.code));
for (const [sea, list] of Object.entries(SEAS)) {
  for (const code of list) if (!codes.has(code)) console.warn(`  (note) ${sea}: ${code} is not one of the 196 countries; skipped`);
}

const worldMap = JSON.parse(readFileSync(new URL("../../public/assets/world-map.json", import.meta.url), "utf8")) as {
  name: string;
  code: string;
  geometry: { type: "Polygon" | "MultiPolygon"; coordinates: number[][][] | number[][][][] };
}[];

// ---- country records ------------------------------------------------------------------------------------

interface Rec {
  code: string;
  name: string;
  aliases: string[];
  continent: string;
  continents: string[];
  subregion: string;
  capital: string;
  lat: number;
  lng: number;
  areaKm2: number;
  popM: number;
  landlocked: boolean;
  borders: string[];
  equator: boolean;
  seas: string[];
  drivesLeft: boolean;
  fame: 1 | 2 | 3;
}

const records: Rec[] = [];
for (const raw of rawCountries) {
  const g = GENERATED_COUNTRY_PROFILES[raw.code];
  const cur = CURATED_COUNTRY_PROFILES[raw.code];
  const pop = WORLD_SPLIT_POPULATION_MILLIONS[raw.code];
  if (!g || !g.capitalLatLng || pop === undefined) {
    console.warn(`  skipping ${raw.code} ${raw.name}: missing profile/population/capital coordinates`);
    continue;
  }
  records.push({
    code: raw.code,
    name: raw.name,
    aliases: [...new Set([...raw.aliases, g.commonName, g.officialName, g.cca3, ...raw.capitalAliases.slice(0, 0)])].filter((a) => a !== raw.name),
    continent: raw.continent,
    continents: [raw.continent, ...(ALSO_IN[raw.code] ?? [])],
    subregion: g.subregion,
    capital: raw.capital,
    lat: round(g.capitalLatLng[0], 2),
    lng: round(g.capitalLatLng[1], 2),
    areaKm2: g.areaKm2,
    popM: pop,
    landlocked: g.landlocked,
    borders: [...g.borders],
    equator: EQUATOR.includes(raw.code),
    seas: Object.entries(SEAS).filter(([, list]) => list.includes(raw.code)).map(([sea]) => sea),
    drivesLeft: cur?.drivingSide === "left",
    fame: fameTier(raw.code),
  });
}
records.sort((a, b) => a.code.localeCompare(b.code));

// Cross-check the curated equator list against the polygons (France is the known false positive).
const spanning = worldMap
  .filter((f) => {
    let lo = 90;
    let hi = -90;
    const walk = (a: unknown): void => {
      if (Array.isArray(a) && typeof a[0] === "number") {
        lo = Math.min(lo, a[1] as number);
        hi = Math.max(hi, a[1] as number);
      } else (a as unknown[]).forEach(walk);
    };
    walk(f.geometry.coordinates);
    return lo < 0 && hi > 0;
  })
  .map((f) => f.code)
  .filter((c) => c !== "FR");
const surprises = spanning.filter((c) => !EQUATOR.includes(c));
if (surprises.length) throw new Error(`Polygons span the equator for ${surprises.join(", ")} but they are not in EQUATOR`);

writeFileSync(
  new URL("../src/data/countries.json", import.meta.url),
  JSON.stringify({ version: DATASET_VERSION, countries: records }),
);
console.log(`countries.json: ${records.length} countries`);

// ---- simplified map -------------------------------------------------------------------------------------

type Pt = [number, number];

function sqSegDist(p: Pt, a: Pt, b: Pt): number {
  let x = a[0];
  let y = a[1];
  let dx = b[0] - x;
  let dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b[0];
      y = b[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  dx = p[0] - x;
  dy = p[1] - y;
  return dx * dx + dy * dy;
}

function simplify(points: Pt[], tolerance: number): Pt[] {
  if (points.length <= 4) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  const sq = tolerance * tolerance;
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let max = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = sqSegDist(points[i]!, points[first]!, points[last]!);
      if (d > max) {
        max = d;
        index = i;
      }
    }
    if (max > sq && index !== -1) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function ringArea(ring: Pt[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j]![0] + ring[i]![0]) * (ring[j]![1] - ring[i]![1]);
  return Math.abs(a / 2);
}

const TOLERANCE_DEG = 0.3;
const mapEntries: { code: string; d: string }[] = [];
let totalPoints = 0;
for (const feature of worldMap) {
  if (!codes.has(feature.code)) continue;
  const polygons = feature.geometry.type === "Polygon" ? [feature.geometry.coordinates as number[][][]] : (feature.geometry.coordinates as number[][][][]);
  const parts: string[] = [];
  for (const polygon of polygons) {
    const ring = polygon[0] as Pt[]; // outer ring only: lakes and holes add nothing at this scale
    if (!ring || ring.length < 4) continue;
    // Keep every landmass, including tiny islands (they are destinations), but thin them out.
    const small = ringArea(ring) < 0.6;
    const simple = simplify(ring, small ? 0.08 : TOLERANCE_DEG);
    if (simple.length < 4) continue;
    totalPoints += simple.length;
    parts.push(
      "M" +
        simple
          .slice(0, -1)
          .map(([lng, lat]) => {
            const [x, y] = projectMiller(lat, lng);
            return `${round(x, 1)} ${round(y, 1)}`;
          })
          .join("L") +
        "Z",
    );
  }
  mapEntries.push({ code: feature.code, d: parts.join("") });
}
writeFileSync(new URL("../src/data/map.json", import.meta.url), JSON.stringify({ shapes: mapEntries }));
console.log(`map.json: ${mapEntries.length} shapes, ${totalPoints} points`);

function round(n: number, places: number): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}
