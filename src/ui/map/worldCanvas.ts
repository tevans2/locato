import { brandPinPath } from "./brandPin";
import { createFrameLoop, prefersStillness } from "./frameLoop";
import { atlasGeometry, CENTRE_LONGITUDE, LAST_LEVEL, loadAtlasGeometry, WEST_EDGE, type AtlasCountry, type AtlasGeometry, type Bounds, type DetailShapes } from "./geometry";
import { isDarkColour, MAP_COLOURS, mapPalette, mixColours, type MapPalette } from "./palette";
import { projectX, projectY, toRadians, TURN, unproject, wrapLongitude, type LngLat } from "./projection";

/**
 * The world map: flat land on a pale sea, drawn on a canvas that only redraws when something
 * changes. It has no edges, so dragging east long enough comes back round. The still part (land,
 * borders, settled colours) is drawn once on a sheet a little bigger than the view, and the sheet
 * slides; names, pins and whatever is moving go on top.
 */

export interface MapLabel {
  readonly text: string;
  readonly at: LngLat;
  /** Give this name up before the others when room is short. */
  readonly soft?: boolean;
}

export interface MapTag {
  readonly text: string;
  readonly at: LngLat;
  /** Pixels between the tag's point and the place. */
  readonly lift?: number;
  /** Point upwards from below the country, e.g. at the southern end of a route. */
  readonly below?: boolean;
  /** A hover tag: other names don't move out of its way. */
  readonly passing?: boolean;
}

export interface MapPin {
  readonly at: LngLat;
  /** For clickable previews, the entire marker selects the country at its tip. */
  readonly countryCode?: string;
  /** A round marker instead of Locato's pin. */
  readonly dot?: boolean;
  readonly fill?: string;
}

/** What is on the map. Change it with `set`; anything left out stays as it was. */
export interface MapScene {
  /** Filled countries by code. */
  readonly fills: Readonly<Record<string, string>>;
  /** Resting colours under the fills, e.g. how well each country is known. */
  readonly base: Readonly<Record<string, string>>;
  readonly names: readonly MapLabel[];
  readonly tags: readonly MapTag[];
  readonly pins: readonly MapPin[];
  /** Lines between places; each is drawn from its first point to its last. */
  readonly lines: readonly (readonly LngLat[])[];
  /** Countries drawn round with a dashed line. */
  readonly outlined: readonly string[];
  /** A dashed circle, its radius in degrees. */
  readonly ring: { readonly at: LngLat; readonly degrees: number } | null;
  /** Land borders; without them the land is one shape. */
  readonly borders: boolean;
  /** Dots for countries too small to see: all of them, none, or just these. */
  readonly dots: boolean | readonly string[];
  /** One flat world, not a wrapping one: for small pictures of the whole map. */
  readonly single: boolean;
}

export interface FitOptions {
  /** Pixels kept free round the edge. */
  readonly pad?: number;
  /** How much of the free part to fill; below 1 leaves surroundings in view. */
  readonly zoom?: number;
  /** The least of the world to show, in radians. */
  readonly min?: number;
  readonly now?: boolean;
  /** For the next question of a run: there in about a quarter of a second. */
  readonly quick?: boolean;
}

export interface WorldCanvas {
  readonly set: (scene: Partial<MapScene>) => void;
  readonly scene: () => MapScene;
  readonly at: (place: LngLat) => readonly [number, number];
  readonly from: (px: number, py: number) => LngLat | null;
  /** The middle of the part no card covers. */
  readonly middle: () => readonly [number, number];
  readonly fit: (places: readonly (string | LngLat)[], options?: FitOptions) => void;
  readonly whole: (options?: { readonly now?: boolean }) => void;
  /** Puts one place at one spot on the screen, at one scale. */
  readonly frame: (place: (width: number, height: number, covered: number) => { readonly at: LngLat; readonly to: readonly [number, number]; readonly scale: number }, options?: { readonly now?: boolean }) => void;
  /** `pace` is how quickly it gets there; Infinity is at once. */
  readonly zoom: (factor: number, px?: number, py?: number, pace?: number) => void;
  readonly pan: (dx: number, dy: number) => void;
  readonly fling: (vx: number, vy: number) => void;
  readonly step: (dx: number, dy: number) => void;
  /** The country at a point on screen; small ones can be hit from nearby. */
  readonly hit: (px: number, py: number) => string | null;
  readonly hold: (code: string | null) => void;
  /** Where a country's name goes, once the shapes are here. */
  readonly labelPlace: (code: string) => LngLat | null;
  /** West, south, east, north of its home landmass. */
  readonly countryBounds: (code: string) => Readonly<Bounds> | null;
  /** The country a shape belongs to, going by where it is and how big it is. */
  readonly countryShaped: (outline: readonly LngLat[]) => string | null;
  /** Runs once the shapes are here. */
  readonly whenReady: (run: () => void) => void;
  readonly setCrosshair: (shown: boolean) => void;
  /** Pixels hidden at the bottom, e.g. under an answer tray. */
  readonly setInsetBottom: (pixels: number) => void;
  /** Starts from where the last map was looking, so one round carries on from another. */
  readonly carryOn: () => void;
  /** Draws at once instead of on the next frame. */
  readonly drawNow: () => void;
  readonly onMove: (listener: () => void) => void;
  readonly destroy: () => void;
}

interface View {
  x: number;
  y: number;
  /** Pixels per radian. */
  s: number;
}

/** A zoom under way: the place under one point of the screen stays put until the scale is reached. */
interface Pull {
  readonly s: number;
  readonly px: number;
  readonly py: number;
  readonly pace: number;
}

interface Fade {
  from: string;
  to: string;
  now: string;
  amount: number;
}

interface Sheet {
  readonly view: View;
  readonly width: number;
  readonly height: number;
  readonly density: number;
  readonly marginX: number;
  readonly marginY: number;
  readonly level: number;
  readonly palette: MapPalette;
  readonly base: MapScene["base"];
  readonly borders: boolean;
  readonly fills: Readonly<Record<string, string>>;
}

interface NameSpot {
  readonly x: number;
  readonly y: number;
  readonly fill: string;
  readonly halo: string | null;
  readonly cost: number;
}

const FONT = '"Familjen Grotesk", "Helvetica Neue", Arial, sans-serif';
const INK = MAP_COLOURS.ink;
const WHITE = "#ffffff";
const CLOSEST_SCALE = 9000;
/** How fast the view travels. Quick is for the next question, which has to be in sight in about a quarter of a second. */
const CALM_PACE = 6;
const QUICK_PACE = 12;
const NORTH = projectY(84);
const SOUTH = projectY(-56);
const POLE = projectY(-90);
const MIDDLE = (NORTH + POLE) / 2;
/** Countries drawn smaller than this many square pixels get a dot. */
const SPECK_AREA = 26;
const PIN_SCALE = 1.75;

const EMPTY_SCENE: MapScene = { fills: {}, base: {}, names: [], tags: [], pins: [], lines: [], outlined: [], ring: null, borders: true, dots: true, single: false };

const easeOut = (t: number): number => 1 - (1 - t) ** 3;

/** Where the last map was looking when it closed. */
let lastView: View | null = null;
const openMaps = new Set<() => void>();
let themeObserver: MutationObserver | null = null;

function watchTheme(redraw: () => void): () => void {
  openMaps.add(redraw);
  if (!themeObserver && typeof MutationObserver === "function") {
    themeObserver = new MutationObserver(() => { for (const refresh of openMaps) refresh(); });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }
  return () => openMaps.delete(redraw);
}

export function createWorldCanvas(canvas: HTMLCanvasElement): WorldCanvas {
  const context = typeof Path2D === "function" ? canvas.getContext("2d") : null;
  // No canvas here (an old browser, or a test): the game still runs, its map just stays plain sea.
  if (!context) return createSilentCanvas();
  return createLiveCanvas(canvas, context);
}

function createSilentCanvas(): WorldCanvas {
  let scene = EMPTY_SCENE;
  const nothing = (): void => undefined;
  return {
    set: (next) => { scene = { ...scene, ...next }; },
    scene: () => scene,
    at: () => [0, 0], from: () => null, middle: () => [0, 0],
    fit: nothing, whole: nothing, frame: nothing, zoom: nothing, pan: nothing, fling: nothing, step: nothing,
    hit: () => null, hold: nothing, labelPlace: () => null, countryBounds: () => null, countryShaped: () => null, whenReady: nothing, setCrosshair: nothing, setInsetBottom: nothing, carryOn: nothing, drawNow: nothing, onMove: nothing, destroy: nothing,
  };
}

function createLiveCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): WorldCanvas {
  let geometry: AtlasGeometry | null = atlasGeometry();
  let scene = EMPTY_SCENE;
  let width = canvas.clientWidth;
  let height = canvas.clientHeight;
  let insetBottom = 0;
  let crosshair = false;
  let held: string | null = null;
  let moved: (() => void) | null = null;

  const view: View = { x: toRadians(CENTRE_LONGITUDE), y: 0, s: 0 };
  let goal: View | null = null;
  let goalPace = CALM_PACE;
  let pull: Pull | null = null;
  /** How fast the scale is changing. Carried from one turn of the wheel to the next, so zooming never stutters. */
  let rush = 0;
  let glide: [number, number] | null = null;
  /** The last thing the map was asked to show, repeated when its size changes. */
  let refit: (() => void) | null = null;

  const fades = new Map<string, Fade>();
  const pinDrops = new Map<string, number>();
  let lineShown = 0;
  let lineKey = "";
  const paper = document.createElement("canvas");
  let sheet: Sheet | null = null;
  const nameSpots = new Map<string, readonly NameSpot[]>();
  let nameSpotsFor = "";

  const country = (code: string): AtlasCountry | undefined => geometry?.byCode.get(code);
  const isSpeck = (item: AtlasCountry): boolean => item.area * toRadians(view.s) ** 2 < SPECK_AREA;
  const nearView = (x: number): number => x - TURN * Math.round((x - view.x) / TURN);
  const least = (): number => Math.max(width / (TURN * 1.16), height / 4.3);

  /** Ignore trays laid out below the canvas. */
  function card(): HTMLElement | null {
    const found = canvas.closest("[data-map-stage]")?.querySelector<HTMLElement>("[data-map-card]") ?? null;
    return found && !found.hidden && found.offsetTop < height - 40 ? found : null;
  }

  function insets(): { left: number; bottom: number } {
    const found = card();
    if (found && getComputedStyle(found).getPropertyValue("--map-dock").trim() === "bottom") {
      // Keep the camera steady as guesses accumulate. Labels avoid the full card below.
      const dock = Math.min(110, height / 3, height - found.offsetTop);
      return { left: 0, bottom: Math.max(insetBottom, dock) };
    }
    const left = found && found.offsetWidth < width * 0.7 ? found.offsetLeft + found.offsetWidth : 0;
    return { left, bottom: insetBottom };
  }

  /** How far the view's middle can be from the map's before its top or bottom edge shows. */
  const roomAt = (s: number): number => Math.max(0, (POLE - NORTH) / 2 - height / 2 / s + 30 / s);

  /** Never further out than the whole world, and never dragged off its top or bottom. */
  function keep(next: View, from: View = next): View {
    next.s = Math.max(scene.single ? 0 : least(), Math.min(CLOSEST_SCALE, next.s));
    const room = roomAt(next.s);
    next.y = Math.max(Math.min(MIDDLE - room, from.y), Math.min(Math.max(MIDDLE + room, from.y), next.y));
    return next;
  }

  function aim(next: View, now = false, quick = false): void {
    glide = null;
    pull = null;
    next.x = nearView(next.x);
    if (now || !view.s || prefersStillness()) {
      Object.assign(view, next);
      goal = null;
    } else goal = next;
    goalPace = quick ? QUICK_PACE : CALM_PACE;
    loop.wake();
  }

  function at(place: LngLat): readonly [number, number] {
    return [(nearView(projectX(place[0])) - view.x) * view.s + width / 2, (projectY(place[1]) - view.y) * view.s + height / 2];
  }
  function from(px: number, py: number): LngLat | null {
    const place = unproject((px - width / 2) / view.s + view.x, (py - height / 2) / view.s + view.y);
    return place && [wrapLongitude(place[0]), place[1]];
  }
  function middle(): readonly [number, number] {
    const { left, bottom } = insets();
    return [(width + left) / 2, (height - bottom) / 2];
  }

  function fit(places: readonly (string | LngLat)[], { pad = 40, zoom = 1, min = 0, now = false, quick = false }: FitOptions = {}): void {
    refit = () => fit(places, { pad, zoom, min, now: true });
    if (!width || !geometry) return;
    const box: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
    let reference: number | null = null;
    for (const place of places) {
      const bounds: Bounds | undefined = typeof place === "string" ? country(place)?.box : [place[0], place[1], place[0], place[1]];
      if (!bounds) continue;
      const centre = toRadians((bounds[0] + bounds[2]) / 2);
      reference ??= centre;
      const turn = -TURN * Math.round((centre - reference) / TURN);
      box[0] = Math.min(box[0], toRadians(bounds[0]) + turn);
      box[2] = Math.max(box[2], toRadians(bounds[2]) + turn);
      box[1] = Math.min(box[1], projectY(bounds[3]));
      box[3] = Math.max(box[3], projectY(bounds[1]));
    }
    if (reference === null) return;
    const { left, bottom } = insets();
    const availableWidth = Math.max(40, width - left - pad * 2);
    const availableHeight = Math.max(40, height - bottom - pad * 2);
    const close = Math.max(1, Math.min(
      availableWidth / Math.max(box[2] - box[0], min, 1e-3),
      availableHeight / Math.max(box[3] - box[1], min, 1e-3),
      CLOSEST_SCALE / zoom,
    ) * zoom);
    if (close < least() * 0.75) {
      // Places all round the world: show the world once, not several of it.
      const again = refit;
      whole({ now });
      refit = again;
      return;
    }
    const scale = Math.max(least(), close);
    const next = { s: scale, x: (box[0] + box[2]) / 2 - left / 2 / scale, y: (box[1] + box[3]) / 2 + bottom / 2 / scale };
    // On a tall phone, folding the question can raise the minimum zoom. Keep the route
    // centred if it still fits, even when some of the extra scenery no longer does.
    const fits = (box[2] - box[0]) * scale <= availableWidth && (box[3] - box[1]) * scale <= availableHeight;
    aim(close < scale && !fits ? keep(next, { ...next, y: MIDDLE }) : next, now, quick);
  }

  /** The whole world. With a card beside it, the card gets the empty South Pacific and every country stays in sight. */
  function whole({ now = false }: { readonly now?: boolean } = {}): void {
    refit = () => whole({ now: true });
    if (!width) return;
    const tall = SOUTH - NORTH;
    if (scene.single) {
      aim({ s: Math.min((width - 8) / TURN, (height - 16) / tall), x: toRadians(CENTRE_LONGITUDE), y: (NORTH + SOUTH) / 2 }, now);
      return;
    }
    const { left, bottom } = insets();
    const free = height - bottom;
    const filled = left ? Math.min((width - left - 20) / toRadians(273), (free - 24) / tall) : Math.min(width / TURN, free / tall);
    const scale = Math.max(least(), filled, width < 700 ? free / 2.9 : 0);
    const top = Math.max(14, Math.min(76, (free - tall * scale) * 0.36));
    aim({
      s: scale,
      x: left ? toRadians(-82) + (width / 2 - left - 12) / scale : toRadians(14),
      y: free > tall * scale ? NORTH + (height / 2 - top) / scale : (NORTH + SOUTH) / 2 + bottom / 2 / scale,
    }, now);
  }

  const frame: WorldCanvas["frame"] = (place, { now = false } = {}) => {
    refit = () => frame(place, { now: true });
    if (!width) return;
    const { at: spot, to, scale } = place(width, height, insets().left);
    aim({ s: scale, x: projectX(spot[0]) - (to[0] - width / 2) / scale, y: projectY(spot[1]) - (to[1] - height / 2) / scale }, now);
  };

  /** The view at another scale with one point of the screen held still. One that is past the map's edge may stay as far past it, so it never jumps. */
  function scaled(s: number, px: number, py: number): View {
    const shift = 1 / view.s - 1 / s;
    const reach = roomAt(s) + Math.max(0, Math.abs(view.y - MIDDLE) - roomAt(view.s));
    return { s, x: view.x + (px - width / 2) * shift, y: Math.max(MIDDLE - reach, Math.min(MIDDLE + reach, view.y + (py - height / 2) * shift)) };
  }

  function zoom(factor: number, px = middle()[0], py = middle()[1], pace = 14): void {
    if (!view.s) return;
    const s = Math.max(least(), Math.min(CLOSEST_SCALE, (pull ?? view).s * factor));
    goal = null;
    glide = null;
    // Fingers on the glass move the map themselves, so there is nothing to ease.
    const isInstant = pace === Infinity || prefersStillness();
    if (isInstant) Object.assign(view, scaled(s, px, py));
    pull = isInstant || s === view.s ? null : { s, px, py, pace };
    loop.wake();
  }

  function pan(dx: number, dy: number): void {
    goal = null;
    pull = null;
    glide = null;
    const before = { ...view };
    view.x -= dx / view.s;
    view.y -= dy / view.s;
    keep(view, before);
    loop.wake();
  }

  function hit(px: number, py: number): string | null {
    if (!geometry || !view.s) return null;
    for (const pin of scene.pins) {
      if (!pin.countryCode || pin.dot) continue;
      const [x, y] = at(pin.at);
      // The logo spans x=2..22 and y=2..22, anchored at (12, 17).
      if (Math.abs(px - x) <= 10 * PIN_SCALE && py >= y - 15 * PIN_SCALE && py <= y + 5 * PIN_SCALE) return pin.countryCode;
    }
    let best: string | null = null;
    let nearest = 14;
    for (const item of geometry.countries) {
      const [x, y] = at(item.at);
      if (Math.abs(x - px) > 60 || Math.abs(y - py) > 60) continue;
      if (!isSpeck(item) && toRadians(item.box[3] - item.box[1]) * view.s >= 12) continue;
      const distance = Math.hypot(x - px, y - py);
      if (distance >= nearest) continue;
      nearest = distance;
      best = item.code;
    }
    if (best) return best;
    const place = from(px, py);
    return place ? geometry.countryAt(place[0], place[1]) : null;
  }

  /** How many times round the world the view goes. */
  function turnsBetween(left: number, right: number): readonly number[] {
    if (scene.single) return [0];
    const turns: number[] = [];
    for (let n = Math.floor((left - WEST_EDGE) / TURN); n <= Math.floor((right - WEST_EDGE) / TURN); n += 1) turns.push(n * TURN);
    return turns;
  }
  const borderWidth = (s: number): number => (scene.single ? 0.6 : Math.min(1.6, 0.7 + s / 1500)) / s;
  const filledBorderWidth = (s: number): number => (scene.single ? 0.8 : Math.min(2, 1 + s / 1500)) / s;

  /** Draws the land, borders and lakes round the view, with every settled colour. */
  function drawSheet(shapes: DetailShapes, palette: MapPalette, density: number, level: number): Sheet {
    const { x, y, s } = view;
    const marginX = scene.single ? 0 : Math.round(Math.min(240, width * 0.18));
    const marginY = scene.single ? 0 : Math.round(Math.min(160, height * 0.18));
    const paperWidth = Math.round((width + marginX * 2) * density);
    const paperHeight = Math.round((height + marginY * 2) * density);
    if (paper.width !== paperWidth || paper.height !== paperHeight) {
      paper.width = paperWidth;
      paper.height = paperHeight;
    }
    const fills: Record<string, string> = { ...scene.base };
    for (const [code, fade] of fades) {
      if (code !== held && fade.amount >= 1) fills[code] = fade.now;
      else if (fade.amount < 1 && sheet?.fills[code]) fills[code] = sheet.fills[code]!;
    }
    const k = density * s;
    const left = x - paperWidth / 2 / k;
    const right = x + paperWidth / 2 / k;
    const top = y - paperHeight / 2 / k;
    const bottom = y + paperHeight / 2 / k;
    const isSeen = (box: Bounds, turn: number, by = 0): boolean => box[2] + turn + by > left && box[0] + turn - by < right && box[3] + by > top && box[1] - by < bottom;
    const lit = Object.entries(fills).flatMap(([code, colour]) => {
      const shape = shapes.countries.get(code);
      return shape ? [{ shape, colour }] : [];
    });

    const p = paper.getContext("2d")!;
    p.setTransform(1, 0, 0, 1, 0, 0);
    p.clearRect(0, 0, paperWidth, paperHeight);
    p.lineJoin = "round";
    p.lineCap = "round";
    for (const turn of turnsBetween(left, right)) {
      p.setTransform(k, 0, 0, k, paperWidth / 2 + (turn - x) * k, paperHeight / 2 - y * k);
      p.fillStyle = palette.otherLand;
      if (!scene.single && bottom > shapes.iceTop) {
        p.fill(shapes.ice);
        p.fillRect(WEST_EDGE, POLE - 0.002, TURN + 0.002, 4);
      }
      if (!scene.borders) p.fillStyle = palette.land;
      p.fill(shapes.extra);
      p.fillStyle = palette.land;
      if (s <= 330 || !scene.borders) p.fill(shapes.land, "evenodd");
      else for (const shape of shapes.countries.values()) if (isSeen(shape.box, turn)) p.fill(shape.path, "evenodd");
      if (!scene.borders) {
        // One silhouette: cover the hairline gaps where countries meet.
        p.strokeStyle = palette.land;
        p.lineWidth = 1.5 / s;
        for (const border of shapes.borders) if (isSeen(border.box, turn, 2 / s)) p.stroke(border.path);
      }
      for (const { shape, colour } of lit) {
        if (!isSeen(shape.box, turn)) continue;
        p.fillStyle = colour;
        p.fill(shape.path, "evenodd");
      }
      if (scene.borders) {
        p.strokeStyle = palette.border;
        p.lineWidth = borderWidth(s);
        for (const border of shapes.borders) if (isSeen(border.box, turn, 2 / s)) p.stroke(border.path);
      }
      // A filled country has clean white borders.
      p.strokeStyle = WHITE;
      p.lineWidth = filledBorderWidth(s);
      for (const { shape } of lit) if (isSeen(shape.box, turn)) p.stroke(shape.edge);
      p.fillStyle = palette.water;
      for (const lake of shapes.lakes) if (isSeen(lake.box, turn)) p.fill(lake.path);
    }
    return { view: { x, y, s }, width, height, density, marginX, marginY, level, palette, base: scene.base, borders: scene.borders, fills };
  }

  function moveView(seconds: number): boolean {
    let busy = false;
    if (pull) {
      const { s, px, py, pace } = pull;
      const away = Math.log(view.s / s);
      const isThere = Math.abs(away) < 5e-4 && Math.abs(rush) < 0.05;
      // A spring that settles without bouncing.
      const push = (rush + pace * away) * seconds;
      const settle = Math.exp(-pace * seconds);
      rush = (rush - pace * push) * settle;
      const next = isThere ? s : s * Math.exp((away + push) * settle);
      Object.assign(view, scaled(Math.max(least(), Math.min(CLOSEST_SCALE, next)), px, py));
      if (isThere) pull = null;
      else busy = true;
    } else rush = 0;
    if (goal) {
      const k = 1 - Math.exp(-seconds * goalPace);
      view.x += (goal.x - view.x) * k;
      view.y += (goal.y - view.y) * k;
      view.s *= (goal.s / view.s) ** k;
      if (Math.abs(goal.s / view.s - 1) < 1e-3 && Math.hypot(goal.x - view.x, goal.y - view.y) * view.s < 0.3) {
        Object.assign(view, goal);
        goal = null;
      } else busy = true;
    }
    if (glide) {
      const before = { ...view };
      view.x -= (glide[0] * seconds) / view.s;
      view.y -= (glide[1] * seconds) / view.s;
      keep(view, before);
      const slow = Math.exp(-seconds * 5.5);
      glide = [glide[0] * slow, glide[1] * slow];
      if (Math.hypot(...glide) < 12) glide = null;
      else busy = true;
    }
    return busy;
  }

  /** What colour each country is on its way to. */
  function moveFades(seconds: number, palette: MapPalette): boolean {
    let busy = false;
    const start = (code: string): void => {
      if (fades.has(code) || !country(code)) return;
      const now = scene.base[code] ?? palette.land;
      fades.set(code, { from: now, to: now, now, amount: 1 });
    };
    for (const code of Object.keys(scene.fills)) start(code);
    if (held) start(held);
    for (const [code, fade] of fades) {
      const rest = scene.base[code] ?? palette.land;
      const fill = scene.fills[code];
      const to = fill
        ? held === code ? mixColours(fill, WHITE, 0.14) : fill
        : held === code ? (scene.base[code] ? mixColours(rest, WHITE, 0.2) : palette.held) : rest;
      if (fade.to !== to) {
        fade.from = fade.now;
        fade.to = to;
        fade.amount = 0;
      }
      fade.amount = prefersStillness() ? 1 : Math.min(1, fade.amount + seconds * (fill ? 4.5 : 9));
      fade.now = mixColours(fade.from, to, easeOut(fade.amount));
      if (fade.amount < 1) busy = true;
      else if (to === rest) fades.delete(code);
    }
    return busy;
  }

  /** The sheet is drawn again when it runs out, when the scale has moved on, or when a colour has settled. */
  function isStale(palette: MapPalette, density: number, level: number, busy: boolean): boolean {
    if (!sheet) return true;
    if (sheet.width !== width || sheet.height !== height || sheet.density !== density || sheet.level !== level) return true;
    if (sheet.palette !== palette || sheet.base !== scene.base || sheet.borders !== scene.borders) return true;
    const stretch = view.s / sheet.view.s;
    if (busy ? Math.abs(Math.log(stretch)) > 0.04 : Math.abs(stretch - 1) >= 1e-6) return true;
    const reaches = (a: number, b: number, half: number, more: number): boolean => Math.abs(a - b) * view.s <= (half + more) * stretch - half;
    if (!reaches(view.x, sheet.view.x, width / 2, sheet.marginX) || !reaches(view.y, sheet.view.y, height / 2, sheet.marginY)) return true;
    for (const [code, fade] of fades) if (fade.amount >= 1 && code !== held && fade.now !== (sheet.fills[code] ?? palette.land)) return true;
    return Object.entries(sheet.fills).some(([code, colour]) => !fades.has(code) && colour !== (scene.base[code] ?? palette.land));
  }

  /** Countries changing colour, or under the pointer, go on top of the sheet. */
  function drawChanging(shapes: DetailShapes, palette: MapPalette, originX: number, originY: number, k: number): void {
    const current = sheet!;
    const changing = [...fades].filter(([code, fade]) => fade.now !== (current.fills[code] ?? palette.land));
    if (changing.length === 0) return;
    const { s } = view;
    const left = -originX / k;
    const right = (canvas.width - originX) / k;
    const top = -originY / k;
    const bottom = (canvas.height - originY) / k;
    const isLit = (code: string): boolean => Boolean(scene.fills[code] ?? scene.base[code]);
    for (const turn of turnsBetween(left, right)) {
      ctx.setTransform(k, 0, 0, k, originX + turn * k, originY);
      const here = changing.flatMap(([code, fade]) => {
        const shape = shapes.countries.get(code);
        const seen = shape && shape.box[2] + turn > left && shape.box[0] + turn < right && shape.box[3] > top && shape.box[1] < bottom;
        return shape && seen ? [{ code, fade, shape }] : [];
      });
      if (here.length === 0) continue;
      for (const { fade, shape } of here) {
        ctx.fillStyle = fade.now;
        ctx.fill(shape.path, "evenodd");
      }
      if (scene.borders) {
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = borderWidth(s);
        for (const { code, shape } of here) if (!isLit(code)) ctx.stroke(shape.edge);
      }
      ctx.strokeStyle = WHITE;
      ctx.lineWidth = filledBorderWidth(s);
      const touched = new Set(here.flatMap(({ code, shape }) => [code, ...shape.neighbours]));
      for (const code of touched) if (isLit(code)) ctx.stroke(shapes.countries.get(code)!.edge);
      ctx.fillStyle = palette.water;
      for (const lake of shapes.lakes) {
        const touches = here.some(({ shape: { box } }) => lake.box[2] > box[0] && lake.box[0] < box[2] && lake.box[3] > box[1] && lake.box[1] < box[3]);
        if (touches) ctx.fill(lake.path);
      }
    }
  }

  function drawOutlines(shapes: DetailShapes, originX: number, originY: number, k: number): void {
    const { s } = view;
    ctx.save();
    ctx.setLineDash([5 / s, 4 / s]);
    ctx.lineWidth = 2 / s;
    ctx.strokeStyle = INK;
    for (const turn of turnsBetween(-originX / k, (canvas.width - originX) / k)) {
      ctx.setTransform(k, 0, 0, k, originX + turn * k, originY);
      for (const code of scene.outlined) {
        const shape = shapes.countries.get(code);
        if (shape) ctx.stroke(shape.path);
      }
    }
    ctx.restore();
  }

  /** Countries too small to see get a dot you can aim for. */
  function drawDots(palette: MapPalette): void {
    if (!scene.dots) return;
    const { s } = view;
    const items = scene.dots === true ? geometry!.countries : scene.dots.flatMap((code) => country(code) ?? []);
    const outlined = new Set(scene.outlined);
    for (const item of items) {
      if (!isSpeck(item)) continue;
      const [x, y] = at(item.at);
      if (y < -9 || y > height + 9) continue;
      const lit = scene.fills[item.code] ?? scene.base[item.code];
      const isHeld = held === item.code;
      const radius = (lit ? 4 : s > 260 ? 3 : 2.5) + (isHeld ? 2 : 0);
      for (let px = x - TURN * s * Math.floor((x + 9) / (TURN * s)); px < width + 9; px += TURN * s) {
        ctx.beginPath();
        ctx.arc(px, y, radius, 0, 7);
        ctx.fillStyle = lit ?? (isHeld ? INK : palette.dot);
        ctx.fill();
        if (lit || isHeld) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = WHITE;
          ctx.stroke();
        }
        if (outlined.has(item.code)) {
          ctx.beginPath();
          ctx.setLineDash([4, 3]);
          ctx.arc(px, y, 9, 0, 7);
          ctx.lineWidth = 2;
          ctx.strokeStyle = INK;
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (scene.single) break;
      }
    }
  }

  function drawLines(seconds: number): boolean {
    const key = JSON.stringify(scene.lines);
    if (key !== lineKey) {
      lineKey = key;
      lineShown = prefersStillness() ? 1 : 0;
    }
    if (scene.lines.length === 0) return false;
    const busy = lineShown < 1;
    lineShown = Math.min(1, lineShown + seconds * 1.8);
    for (const line of scene.lines) {
      const points = line.map(at);
      if (points.length < 2) continue;
      const lengths = points.slice(1).map((point, i) => Math.hypot(point[0] - points[i]![0], point[1] - points[i]![1]));
      let left = lengths.reduce((sum, length) => sum + length, 0) * easeOut(lineShown);
      ctx.beginPath();
      ctx.moveTo(...(points[0] as [number, number]));
      for (let i = 0; i < lengths.length && left > 0; i += 1) {
        const share = Math.min(1, left / (lengths[i] || 1));
        const [ax, ay] = points[i]!;
        const [bx, by] = points[i + 1]!;
        ctx.lineTo(ax + (bx - ax) * share, ay + (by - ay) * share);
        left -= lengths[i]!;
      }
      ctx.lineCap = "round";
      ctx.strokeStyle = WHITE;
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    return busy;
  }

  function drawRing(): void {
    if (!scene.ring) return;
    const [x, y] = at(scene.ring.at);
    ctx.beginPath();
    ctx.setLineDash([7, 5]);
    ctx.arc(x, y, Math.max(26, toRadians(scene.ring.degrees) * view.s), 0, 7);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** Pins come down from just above and stand on their point. */
  function drawPins(seconds: number): boolean {
    let busy = false;
    for (const pin of scene.pins) {
      const id = `${pin.at.join()}${pin.dot ? "dot" : ""}${pin.fill ?? ""}`;
      const t = prefersStillness() ? 1 : Math.min(1, (pinDrops.get(id) ?? 0) + seconds * 3);
      pinDrops.set(id, t);
      if (t < 1) busy = true;
      const landed = easeOut(t);
      const [x, y] = at(pin.at);
      ctx.globalAlpha = Math.min(1, t * 2.5);
      if (pin.dot) {
        ctx.beginPath();
        ctx.arc(x, y, 6 + (1 - landed) * 6, 0, 7);
        ctx.fillStyle = pin.fill ?? WHITE;
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = pin.fill ? WHITE : INK;
        ctx.stroke();
      } else {
        const size = PIN_SCALE;
        ctx.save();
        ctx.translate(x - 12 * size, y - 17 * size - (1 - landed) * 26);
        ctx.scale(size, size);
        ctx.lineJoin = "round";
        ctx.strokeStyle = WHITE;
        ctx.lineWidth = 2.2;
        ctx.stroke(brandPinPath());
        ctx.fillStyle = pin.fill ?? INK;
        ctx.fill(brandPinPath());
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
    return busy;
  }

  /**
   * Where a name could go, best first: inside its country or beside it, clear of anything filled
   * in. Each spot comes with the colours that read there.
   */
  function spotsFor(label: MapLabel, half: number, palette: MapPalette): readonly NameSpot[] {
    const { s } = view;
    const now = `${Math.round(Math.log(s) * 16)}:${Object.entries(scene.fills).join()}:${lineKey.length}`;
    if (now !== nameSpotsFor) {
      nameSpots.clear();
      nameSpotsFor = now;
    }
    const kept = nameSpots.get(label.text);
    if (kept) return kept;
    const [ax, ay] = at(label.at);
    const own = geometry!.countryAt(label.at[0], label.at[1]);
    const ownCountry = own ? country(own) : undefined;
    const tiny = !ownCountry || isSpeck(ownCountry);
    const codeAt = (x: number, y: number): string | null => {
      const place = from(x, y);
      return place && geometry!.countryAt(place[0], place[1]);
    };
    /** Pixels from the label's place to the country's edge in one direction. */
    const edge = (dx: number, dy: number, most: number): number => {
      let distance = 0;
      for (; distance < most; distance += 4) if (codeAt(ax + dx * distance, ay + dy * distance) !== own) break;
      return tiny ? 5 : distance;
    };
    const routes = scene.lines.map((line) => line.map((point) => {
      const [x, y] = at(point);
      return [x - ax, y - ay] as const;
    }));
    const isCrossed = (x: number, y: number): boolean => routes.some((route) => route.slice(1).some((point, i) => {
      const before = route[i]!;
      for (let t = 0; t <= 1; t += 0.04) {
        if (Math.abs(before[0] + (point[0] - before[0]) * t - x) < half + 4 && Math.abs(before[1] + (point[1] - before[1]) * t - y) < 13) return true;
      }
      return false;
    }));
    const roomy = !tiny && toRadians(ownCountry!.box[2] - ownCountry!.box[0]) * s > half * 1.5;
    const above = edge(0, -1, 120);
    const below = edge(0, 1, 120);
    const places: readonly (readonly [number, number])[] = [
      [0, 0],
      ...(routes.length ? [[0, -22], [0, 22], [0, -40], [0, 40], [-half, 26], [half, 26], [-half, -26], [half, -26]] as const : []),
      [edge(1, 0, 180) + half + 6, 0], [-edge(-1, 0, 180) - half - 6, 0],
      [0, -above - 14], [0, below + 14], [-half * 0.7, below + 14], [half * 0.7, below + 14], [-half * 0.7, -above - 14], [half * 0.7, -above - 14],
    ];
    const spots = places.map(([x, y], order): NameSpot => {
      let filled = 0;
      let mine = 0;
      let sea = 0;
      let away = 0;
      for (const across of [-1, -0.5, 0, 0.5, 1]) {
        for (const down of [-5, 5]) {
          const code = codeAt(ax + x + across * half, ay + y + down);
          if (!code) sea += 1;
          else if (code === own) {
            if (scene.fills[code]) {
              filled += 0.3;
              mine += 1;
            }
          } else {
            away += 1;
            if (scene.fills[code]) filled += 1.6;
          }
        }
      }
      const fill = own ? scene.fills[own] : undefined;
      const crossed = routes.length > 0 && isCrossed(x, y) ? 60 : 0;
      if (mine === 10 && !tiny) return { x, y, fill: fill && isDarkColour(fill) ? WHITE : INK, halo: null, cost: crossed - 1 };
      const lonely = label.soft && roomy && away > 4 ? 30 : 0;
      const onDarkWater = sea > 5 && isDarkColour(palette.water);
      return { x, y, fill: onDarkWater ? WHITE : INK, halo: sea > 5 ? palette.water : WHITE, cost: filled * 3 + order * 0.5 + crossed + (tiny && order === 0 ? 99 : 0) + lonely };
    }).sort((a, b) => a.cost - b.cost);
    nameSpots.set(label.text, spots);
    return spots;
  }

  // On short maps allow route labels to move closer to their endpoint before flipping sides.
  function tagOffset(tag: MapTag, x: number, y: number, halfWidth: number, box: HTMLElement | null): number {
    const lift = tag.lift ?? 10;
    if (tag.below === undefined) return lift;
    const edge = width < 800 ? 12 : 24;
    const overControls = x + halfWidth > width - 132 - edge;
    const overCard = box && x + halfWidth > box.offsetLeft && x - halfWidth < box.offsetLeft + box.offsetWidth;
    const floor = Math.min(overCard ? box.offsetTop : height, overControls ? height - 44 - edge : height);
    const below = floor - y - 44;
    const above = y - 44;
    if ((tag.below && below > 0) || (above <= 0 && below > above)) return -Math.max(1, Math.min(below, lift));
    return Math.max(1, Math.min(above, lift));
  }

  /** Names never cover each other: one that would is moved beside its country, or left out until there is room. */
  function drawNames(palette: MapPalette, box: HTMLElement | null): void {
    type Taken = readonly [x: number, y: number, halfWidth: number, height: number];
    const taken: Taken[] = [];
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    ctx.font = `600 15px ${FONT}`;
    for (const tag of scene.tags) {
      if (tag.passing) continue;
      const [x, y] = at(tag.at);
      const half = ctx.measureText(tag.text).width / 2 + 10;
      const offset = tagOffset(tag, x, y, half, box);
      taken.push([x, y - offset - (offset < 0 ? -22 : 22), half, 44]);
    }
    if (box) taken.push([box.offsetLeft + box.offsetWidth / 2, box.offsetTop + box.offsetHeight / 2, box.offsetWidth / 2 + 6, box.offsetHeight]);
    const isFree = (x: number, y: number, half: number, tall: number): boolean => !taken.some((other) => Math.abs(other[1] - y) < (tall + other[3]) / 2 && Math.abs(other[0] - x) < other[2] + half);

    ctx.lineWidth = 3.5;
    ctx.font = `600 14px ${FONT}`;
    for (const label of scene.names) {
      const [ax, ay] = at(label.at);
      const half = ctx.measureText(label.text).width / 2 + 3;
      if (ax < -half || ax > width + half || ay < -40 || ay > height + 40) continue;
      const spot = spotsFor(label, half, palette).find(({ x, y, cost }) => {
        const inside = ax + x > half && ax + x < width - half && ay + y > 14 && ay + y < height - 12;
        return inside && !(label.soft && cost > 4) && isFree(ax + x, ay + y, half, 17);
      });
      if (!spot) continue;
      const x = ax + spot.x;
      const y = ay + spot.y;
      taken.push([x, y, half, 17]);
      if (spot.halo) {
        ctx.strokeStyle = spot.halo;
        ctx.strokeText(label.text, x, y + 5);
      }
      ctx.fillStyle = spot.fill;
      ctx.fillText(label.text, x, y + 5);
    }
  }

  function drawTags(box: HTMLElement | null, density: number): void {
    ctx.textAlign = "center";
    ctx.font = `600 15px ${FONT}`;
    for (const tag of scene.tags) {
      const [x, y] = at(tag.at);
      if (x < -60 || x > width + 60 || y < 0 || y > height + 40) continue;
      const wide = ctx.measureText(tag.text).width + 20;
      const centre = Math.max(wide / 2 + 8, Math.min(width - wide / 2 - 8, x));
      const offset = tagOffset(tag, x, y, wide / 2, box);
      const direction = offset < 0 ? -1 : 1;
      const point = y - offset;
      const top = point - direction * 35;
      const bottom = top + direction * 29;
      const left = centre - wide / 2;
      const right = centre + wide / 2;
      ctx.beginPath();
      ctx.moveTo(left + 6, top);
      ctx.arcTo(right, top, right, bottom, 6);
      ctx.arcTo(right, bottom, x, bottom, 6);
      ctx.lineTo(x + 6, bottom);
      ctx.lineTo(x, point);
      ctx.lineTo(x - 6, bottom);
      ctx.arcTo(left, bottom, left, top, 6);
      ctx.arcTo(left, top, right, top, 6);
      ctx.closePath();
      ctx.save();
      ctx.shadowColor = "#0d2b3338";
      ctx.shadowOffsetY = 2 * density;
      ctx.shadowBlur = 7 * density;
      ctx.fillStyle = WHITE;
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = INK;
      ctx.fillText(tag.text, centre, Math.min(top, bottom) + 19);
    }
  }

  /** The aim point, only while the map is being steered with the keyboard. */
  function drawCrosshair(): void {
    if (!crosshair) return;
    const [x, y] = middle();
    ctx.lineCap = "round";
    for (const [colour, wide] of [[WHITE, 3.5], [INK, 1.5]] as const) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = wide;
      ctx.beginPath();
      ctx.moveTo(x - 8, y);
      ctx.lineTo(x + 8, y);
      ctx.moveTo(x, y - 8);
      ctx.lineTo(x, y + 8);
      ctx.stroke();
    }
  }

  function draw(seconds: number): boolean {
    const nextWidth = canvas.clientWidth;
    const nextHeight = canvas.clientHeight;
    if (!nextWidth || !nextHeight || !geometry) return false;
    const density = Math.min(2, window.devicePixelRatio || 1);
    const pixelWidth = Math.round(nextWidth * density);
    const pixelHeight = Math.round(nextHeight * density);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    if (nextWidth !== width || nextHeight !== height) {
      width = nextWidth;
      height = nextHeight;
      refit?.();
    }
    if (!view.s) {
      if (refit) refit();
      if (!view.s) whole({ now: true });
    }
    const palette = mapPalette();
    const moving = moveView(seconds);
    moved?.();
    const fading = moveFades(seconds, palette);
    let busy = moving || fading;

    const { s } = view;
    const level = scene.single || s < 380 ? 0 : s < 820 ? 1 : s < 1900 ? 2 : LAST_LEVEL;
    const shapes = geometry.shapes(level);
    if (isStale(palette, density, level, busy)) sheet = drawSheet(shapes, palette, density, level);
    const current = sheet!;
    const k = density * s;
    const stretch = s / current.view.s;
    const snap = (value: number): number => Math.abs(stretch - 1) < 1e-6 ? Math.round(value) : value;
    const left = snap(pixelWidth / 2 + (current.view.x - view.x) * k - (paper.width * stretch) / 2);
    const top = snap(pixelHeight / 2 + (current.view.y - view.y) * k - (paper.height * stretch) / 2);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pixelWidth, pixelHeight);
    ctx.drawImage(paper, left, top, paper.width * stretch, paper.height * stretch);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const originX = left + (paper.width * stretch) / 2 - current.view.x * k;
    const originY = top + (paper.height * stretch) / 2 - current.view.y * k;
    drawChanging(shapes, palette, originX, originY, k);
    if (scene.outlined.length) drawOutlines(shapes, originX, originY, k);

    ctx.setTransform(density, 0, 0, density, 0, 0);
    drawDots(palette);
    if (drawLines(seconds)) busy = true;
    drawRing();
    if (drawPins(seconds)) busy = true;
    const box = card();
    drawNames(palette, box);
    drawTags(box, density);
    drawCrosshair();
    return busy;
  }

  function countryShaped(outline: readonly LngLat[]): string | null {
    if (!geometry || outline.length === 0) return null;
    const box: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [lng, lat] of outline) {
      box[0] = Math.min(box[0], lng);
      box[1] = Math.min(box[1], lat);
      box[2] = Math.max(box[2], lng);
      box[3] = Math.max(box[3], lat);
    }
    let best: string | null = null;
    let least = Infinity;
    for (const item of geometry.countries) {
      const whole = item.landmasses.reduce<Bounds>((all, part) => [Math.min(all[0], part.box[0]), Math.min(all[1], part.box[1]), Math.max(all[2], part.box[2]), Math.max(all[3], part.box[3])], [Infinity, Infinity, -Infinity, -Infinity]);
      const apart = whole.reduce((sum, value, i) => sum + Math.abs(value - box[i]!), 0);
      if (apart >= least) continue;
      least = apart;
      best = item.code;
    }
    return best;
  }

  const waiting: (() => void)[] = [];
  const loop = createFrameLoop(draw);
  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(() => loop.wake()) : null;
  resizeObserver?.observe(canvas);
  const stopWatchingTheme = watchTheme(() => loop.wake());
  let destroyed = false;
  if (!geometry) {
    void loadAtlasGeometry().then((shapes) => {
      if (destroyed) return;
      geometry = shapes;
      for (const run of waiting.splice(0)) run();
      loop.wake();
    }).catch(() => undefined);
  }
  void document.fonts?.ready.then(() => { if (!destroyed) loop.wake(); });

  return {
    set(next) {
      scene = { ...scene, ...next };
      loop.wake();
    },
    scene: () => scene,
    at,
    from,
    middle,
    fit,
    whole,
    frame,
    zoom,
    pan,
    fling(vx, vy) {
      if (prefersStillness() || Math.hypot(vx, vy) <= 60) return;
      glide = [vx, vy];
      loop.wake();
    },
    step(dx, dy) {
      const start = goal ?? (pull ? scaled(pull.s, pull.px, pull.py) : view);
      if (start.s) aim(keep({ s: start.s, x: start.x - dx / start.s, y: start.y - dy / start.s }, start));
    },
    hit,
    hold(code) {
      if (held === code) return;
      held = code;
      loop.wake();
    },
    labelPlace: (code) => country(code)?.at ?? null,
    countryBounds: (code) => country(code)?.box ?? null,
    countryShaped,
    whenReady(run) {
      if (geometry) run();
      else waiting.push(run);
    },
    setCrosshair(shown) {
      if (crosshair === shown) return;
      crosshair = shown;
      loop.wake();
    },
    setInsetBottom(pixels) {
      insetBottom = pixels;
    },
    carryOn() {
      if (lastView && !prefersStillness()) Object.assign(view, lastView);
    },
    drawNow() {
      draw(0.001);
      loop.wake();
    },
    onMove(listener) {
      moved = listener;
    },
    destroy() {
      destroyed = true;
      if (!scene.single && view.s) lastView = { ...view };
      loop.stop();
      resizeObserver?.disconnect();
      stopWatchingTheme();
    },
  };
}
