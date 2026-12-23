import { clipLine, clipRing, type FlatLine } from "./clip";
import { projectX, projectY, toRadians, type LngLat } from "./projection";

/**
 * The shapes behind the world map, from `public/assets/world-atlas.json` (built by
 * scripts/build-world-atlas.mjs). Borders are stored once and shared by the countries on both
 * sides, so they always meet exactly, and every line comes in four levels of detail.
 */
export const DETAIL_LEVELS = ["far", "near", "mid", "fine"] as const;
export type DetailLevel = (typeof DETAIL_LEVELS)[number];
export const LAST_LEVEL = DETAIL_LEVELS.length - 1;

/** The map is cut here, in the Bering Strait, so no country is split across its edges. */
export const CENTRE_LONGITUDE = 11;
export const WEST_EDGE = toRadians(CENTRE_LONGITUDE - 180);

/** west, south, east, north in degrees, or left, top, right, bottom on the projected map. */
export type Bounds = [number, number, number, number];

interface AtlasFile {
  /** Units per degree. */
  readonly q: number;
  readonly countries: readonly { readonly code: string; readonly rings: readonly (readonly (readonly number[])[])[] }[];
  /** The countries on either side of each arc. */
  readonly users: readonly (readonly number[])[];
  readonly arcs: readonly (readonly number[])[];
  readonly arcsKeep: readonly string[];
  readonly extra: readonly (readonly number[])[];
  readonly extraKeep: readonly string[];
  readonly inner: readonly (readonly number[])[];
  readonly innerKeep: readonly string[];
  readonly lakes: readonly (readonly number[])[];
  readonly lakesKeep: readonly string[];
}

interface Landmass {
  readonly rings: readonly (readonly number[])[];
  /** Outer edge at a middling detail: close enough for pointing at, and quick to test. */
  readonly outer: readonly number[];
  readonly box: Bounds;
  readonly area: number;
}

export interface AtlasCountry {
  readonly code: string;
  readonly landmasses: readonly Landmass[];
  /** The home landmass and what lies close to it: France without French Guiana. */
  readonly box: Bounds;
  /** Rough size in square degrees. */
  readonly area: number;
  /** The roomiest spot inside the biggest landmass, where labels and markers go. */
  readonly at: LngLat;
}

interface CountryShape {
  readonly path: Path2D;
  readonly box: Bounds;
  /** Its land borders. */
  readonly edge: Path2D;
  readonly neighbours: ReadonlySet<string>;
}

export interface DetailShapes {
  readonly countries: ReadonlyMap<string, CountryShape>;
  readonly land: Path2D;
  /** Land that isn't one of the 196: drawn, never asked about. */
  readonly extra: Path2D;
  readonly ice: Path2D;
  readonly iceTop: number;
  readonly lakes: readonly { readonly path: Path2D; readonly box: Bounds }[];
  /** Border lines, kept in squares so a close view only draws what is in it. */
  readonly borders: readonly { readonly path: Path2D; readonly box: Bounds }[];
}

export interface AtlasGeometry {
  readonly countries: readonly AtlasCountry[];
  readonly byCode: ReadonlyMap<string, AtlasCountry>;
  readonly shapes: (level: number) => DetailShapes;
  readonly countryAt: (lng: number, lat: number) => string | null;
}

type Lines = Readonly<Record<DetailLevel, readonly FlatLine[]>>;

function decodeLines(file: AtlasFile, lines: readonly (readonly number[])[], keep: readonly string[]): Lines {
  const full = lines.map((line) => {
    const out = new Float64Array(line.length);
    let x = 0;
    let y = 0;
    for (let i = 0; i < line.length; i += 2) {
      x += line[i]!;
      y += line[i + 1]!;
      out[i] = x / file.q;
      out[i + 1] = y / file.q;
    }
    return out;
  });
  // Each point says how coarse a view still shows it.
  const at = (level: number): readonly FlatLine[] => level === LAST_LEVEL ? full : full.map((points, index) => {
    const marks = keep[index]!;
    const out: number[] = [];
    for (let k = 0; k < marks.length; k += 1) if (marks.charCodeAt(k) - 48 <= level) out.push(points[2 * k]!, points[2 * k + 1]!);
    return out;
  });
  return { far: at(0), near: at(1), mid: at(2), fine: at(3) };
}

/** Joins a ring's shared borders and coasts into one flat line. */
function joinRing(arcs: readonly FlatLine[], ids: readonly number[]): number[] {
  const out: number[] = [];
  ids.forEach((id, position) => {
    const arc = arcs[id < 0 ? ~id : id]!;
    const count = arc.length / 2;
    for (let i = position === 0 ? 0 : 1; i < count; i += 1) {
      const j = id < 0 ? count - 1 - i : i;
      out.push(arc[j * 2]!, arc[j * 2 + 1]!);
    }
  });
  return out;
}

function boundsOf(points: FlatLine): Bounds {
  const box: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 2) {
    box[0] = Math.min(box[0], points[i]!);
    box[1] = Math.min(box[1], points[i + 1]!);
    box[2] = Math.max(box[2], points[i]!);
    box[3] = Math.max(box[3], points[i + 1]!);
  }
  return box;
}

function ringArea(points: FlatLine): number {
  let area = 0;
  for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) area += points[j]! * points[i + 1]! - points[i]! * points[j + 1]!;
  return Math.abs(area / 2) * Math.cos(toRadians(points[1]!));
}

function isInside(ring: FlatLine, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ax = ring[j]!;
    const ay = ring[j + 1]!;
    const bx = ring[i]!;
    const by = ring[i + 1]!;
    if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx) inside = !inside;
  }
  return inside;
}

const holds = (box: Bounds, x: number, y: number): boolean => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];

/** Parts that belong to a country but would drag its view away from home. */
const FAR_PARTS: Readonly<Record<string, (box: Bounds) => boolean>> = {
  US: (box) => box[3] > 55,
  NO: (box) => box[1] > 74,
};

function homeBounds(code: string, landmasses: readonly Landmass[]): Bounds {
  const main = landmasses[0]!;
  const box: Bounds = [...main.box];
  const home = new Set([main]);
  for (let pass = 0; pass < 3; pass += 1) {
    for (const part of landmasses) {
      if (home.has(part) || FAR_PARTS[code]?.(part.box)) continue;
      const reach = Math.max(box[2] - box[0], box[3] - box[1]) * 0.28 + 0.6;
      const close = part.box[0] < box[2] + reach && part.box[2] > box[0] - reach && part.box[1] < box[3] + reach && part.box[3] > box[1] - reach;
      if (!close || !(part.area > main.area * 0.0006 || main.area < 1)) continue;
      home.add(part);
      box[0] = Math.min(box[0], part.box[0]);
      box[1] = Math.min(box[1], part.box[1]);
      box[2] = Math.max(box[2], part.box[2]);
      box[3] = Math.max(box[3], part.box[3]);
    }
  }
  return box;
}

/** As far as you can get from every edge of the main landmass. */
function roomiestPoint(ring: FlatLine, box: Bounds): LngLat {
  const squash = Math.cos(toRadians((box[1] + box[3]) / 2));
  const room = (x: number, y: number): number => {
    let nearest = Infinity;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const ax = ring[j]!;
      const ay = ring[j + 1]!;
      const ux = (ring[i]! - ax) * squash;
      const uy = ring[i + 1]! - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * squash * ux + (y - ay) * uy) / (ux * ux + uy * uy || 1)));
      nearest = Math.min(nearest, ((ax - x) * squash + t * ux) ** 2 + (ay + t * uy - y) ** 2);
    }
    return isInside(ring, x, y) ? Math.sqrt(nearest) : -1;
  };
  let best = { distance: -1, x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2 };
  const search = (cx: number, cy: number, rx: number, ry: number, steps: number): void => {
    for (let i = 0; i <= steps; i += 1) {
      for (let j = 0; j <= steps; j += 1) {
        const x = cx - rx + (2 * rx * i) / steps;
        const y = cy - ry + (2 * ry * j) / steps;
        const distance = room(x, y);
        if (distance > best.distance) best = { distance, x, y };
      }
    }
  };
  search(best.x, best.y, (box[2] - box[0]) / 2, (box[3] - box[1]) / 2, 18);
  let rx = (box[2] - box[0]) / 18;
  let ry = (box[3] - box[1]) / 18;
  for (let pass = 0; pass < 4; pass += 1) {
    search(best.x, best.y, rx, ry, 4);
    rx /= 2;
    ry /= 2;
  }
  return [best.x, best.y];
}

/** On the peninsula, with the capital and the land border, not on Borneo. */
const LABEL_SPOTS: Readonly<Record<string, LngLat>> = { MY: [101.9, 4.3] };

const emptyBounds = (): Bounds => [Infinity, Infinity, -Infinity, -Infinity];

/** A line shifted to sit between the map's edges, cut in two where it crosses them. */
function betweenEdges(points: FlatLine, closed: boolean): readonly FlatLine[] {
  const line = new Float64Array(points.length);
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    line[i] = points[i]! - CENTRE_LONGITUDE;
    line[i + 1] = points[i + 1]!;
    low = Math.min(low, line[i]!);
    high = Math.max(high, line[i]!);
  }
  const moved = (by: number): Float64Array => line.map((value, i) => (i % 2 ? value : value + by));
  if (high <= -180) return [moved(360)];
  if (low >= 180) return [moved(-360)];
  if (low >= -180 && high <= 180) return [line];
  const cut = (source: FlatLine): readonly number[][] => closed ? [clipRing(source, -180, 180)] : clipLine(source, -180, 180);
  return [...cut(line), ...cut(moved(high > 180 ? -360 : 360))].filter((part) => part.length > 2);
}

function addToPath(path: Path2D, points: FlatLine, closed: boolean, box?: Bounds): void {
  for (const part of betweenEdges(points, closed)) {
    for (let i = 0; i < part.length; i += 2) {
      const x = projectX(part[i]! + CENTRE_LONGITUDE);
      const y = projectY(part[i + 1]!);
      if (i) path.lineTo(x, y);
      else path.moveTo(x, y);
      if (!box) continue;
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
    if (closed) path.closePath();
  }
}

/** Points per piece of border; long borders are cut up so close views stay quick. */
const BORDER_PIECE = 240;
const BORDER_SQUARE_DEGREES = 20;

export function buildAtlasGeometry(file: AtlasFile): AtlasGeometry {
  const arcs = decodeLines(file, file.arcs, file.arcsKeep);
  const extra = decodeLines(file, file.extra, file.extraKeep);
  const inner = decodeLines(file, file.inner, file.innerKeep);
  const lakes = decodeLines(file, file.lakes, file.lakesKeep);
  const arcOwners = file.users.map((users) => users.map((index) => file.countries[index]!.code));

  const countries = file.countries.map(({ code, rings }): AtlasCountry => {
    const landmasses = rings.map((poly): Landmass => {
      let outer = joinRing(arcs.mid, poly[0]!);
      if (outer.length < 8) outer = joinRing(arcs.fine, poly[0]!);
      return { rings: poly, outer, box: boundsOf(outer), area: ringArea(outer) };
    }).sort((a, b) => b.area - a.area);
    const main = landmasses[0]!;
    const coarse = joinRing(arcs.near, main.rings[0]!);
    return {
      code,
      landmasses,
      box: homeBounds(code, landmasses),
      area: landmasses.reduce((sum, part) => sum + part.area, 0),
      at: LABEL_SPOTS[code] ?? roomiestPoint(coarse.length > 14 ? coarse : main.outer, main.box),
    };
  });
  const byCode = new Map(countries.map((country) => [country.code, country]));

  function countryAt(lng: number, lat: number): string | null {
    for (const x of [lng, lng + 360, lng - 360]) {
      let found: AtlasCountry | null = null;
      for (const country of countries) {
        // Enclaves (Lesotho, San Marino, Vatican City) sit inside a neighbour: the smallest hit wins.
        if (found && country.area >= found.area) continue;
        if (country.landmasses.some((part) => holds(part.box, x, lat) && isInside(part.outer, x, lat))) found = country;
      }
      if (found) return found.code;
    }
    return null;
  }

  const built: (DetailShapes | undefined)[] = [];
  function shapes(index: number): DetailShapes {
    const ready = built[index];
    if (ready) return ready;
    const level = DETAIL_LEVELS[index]!;
    const land = new Path2D();
    const shapesByCode = new Map<string, { path: Path2D; box: Bounds; edge: Path2D; neighbours: Set<string> }>();
    for (const country of countries) {
      const path = new Path2D();
      const box = emptyBounds();
      for (const part of country.landmasses) {
        for (const ring of part.rings) {
          const points = joinRing(arcs[level], ring);
          if (points.length > 5) addToPath(path, points, true, box);
        }
      }
      shapesByCode.set(country.code, { path, box, edge: new Path2D(), neighbours: new Set() });
      land.addPath(path);
    }
    const squares = new Map<string, { path: Path2D; box: Bounds }>();
    const addBorder = (line: FlatLine): void => {
      const points = Array.from(line);
      for (let from = 0; from < points.length - 2; from += BORDER_PIECE) {
        const piece = points.slice(from, from + BORDER_PIECE + 2);
        const key = `${Math.floor(piece[0]! / BORDER_SQUARE_DEGREES)}:${Math.floor(piece[1]! / BORDER_SQUARE_DEGREES)}`;
        const square = squares.get(key) ?? { path: new Path2D(), box: emptyBounds() };
        squares.set(key, square);
        addToPath(square.path, piece, false, square.box);
      }
    };
    arcs[level].forEach((line, i) => {
      const owners = arcOwners[i]!;
      if (line.length <= 3 || owners.length < 2) return;
      addBorder(line);
      for (const code of owners) {
        const shape = shapesByCode.get(code)!;
        addToPath(shape.edge, line, false);
        for (const other of owners) if (other !== code) shape.neighbours.add(other);
      }
    });
    for (const line of inner[level]) addBorder(line);

    const ice = new Path2D();
    const iceBox = emptyBounds();
    const extraLand = new Path2D();
    for (const line of extra[level]) {
      if (boundsOf(line)[1] < -60) addToPath(ice, line, true, iceBox);
      else addToPath(extraLand, line, true);
    }
    const result: DetailShapes = {
      countries: shapesByCode,
      land,
      extra: extraLand,
      ice,
      iceTop: iceBox[1],
      lakes: lakes[level].map((line) => {
        const path = new Path2D();
        const box = emptyBounds();
        addToPath(path, line, true, box);
        return { path, box };
      }),
      borders: [...squares.values()],
    };
    built[index] = result;
    return result;
  }

  return { countries, byCode, shapes, countryAt };
}

const ATLAS_PATH = "assets/world-atlas.json";
let loading: Promise<AtlasGeometry> | null = null;
let loaded: AtlasGeometry | null = null;

/** The shapes, if they are already here. */
export function atlasGeometry(): AtlasGeometry | null {
  return loaded;
}

/** Fetches the shapes once and shares them between maps; a failed request can be tried again. */
export function loadAtlasGeometry(): Promise<AtlasGeometry> {
  loading ??= fetch(ATLAS_PATH)
    .then(async (response) => {
      if (!response.ok) throw new Error(`Unable to load the world map: ${response.status}`);
      loaded = buildAtlasGeometry((await response.json()) as AtlasFile);
      prepareCloserLevels(loaded);
      return loaded;
    })
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}

/** Closer levels take a moment to build, so they are made while nothing else is going on. */
function prepareCloserLevels(geometry: AtlasGeometry, level = 0): void {
  const whenIdle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 600));
  whenIdle(() => {
    geometry.shapes(level);
    if (level < LAST_LEVEL) prepareCloserLevels(geometry, level + 1);
  });
}
