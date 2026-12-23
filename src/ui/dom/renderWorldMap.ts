import type { CountryId, CountryIndex } from "../../core/countries";
import { MAP_MAX_LATITUDE, MAP_MIN_LATITUDE, MAP_VIEWBOX_HEIGHT, MAP_VIEWBOX_WIDTH, type WorldCountryFeature } from "../../core/map";
import { HEAT_COLOURS, MAP_COLOURS, MASTERY_COLOURS } from "../map/palette";
import type { LngLat } from "../map/projection";
import type { FitOptions, WorldCanvas } from "../map/worldCanvas";
import { createWorldMap } from "../map/worldMap";

/**
 * The world map as the games use it. The map itself is a canvas (src/ui/map). Beside it sits one
 * small element per country that carries that country's state as class names; the canvas is
 * coloured from those. Games switch classes and never touch the drawing.
 */
const SVG_NS = "http://www.w3.org/2000/svg";

/** What each state looks like. The first one a country has wins. */
const TONES: readonly (readonly [className: string, colour: string])[] = [
  ["is-ov-start", MAP_COLOURS.ask],
  ["is-ov-end", MAP_COLOURS.ask],
  ["is-ov-route", MAP_COLOURS.right],
  ["is-ov-close", MAP_COLOURS.part],
  ["is-ov-detour", MAP_COLOURS.nearMiss],
  ["is-ov-off", MAP_COLOURS.miss],
  ["is-ov-missed", MAP_COLOURS.askSoft],
  ["is-my-found", MAP_COLOURS.right],
  ["is-my-answer", MAP_COLOURS.ask],
  ["is-my-hot", HEAT_COLOURS.hot],
  ["is-my-warm", HEAT_COLOURS.warm],
  ["is-my-mild", HEAT_COLOURS.mild],
  ["is-my-cold", HEAT_COLOURS.cold],
  ["is-cp-self", MAP_COLOURS.right],
  ["is-wrong", MAP_COLOURS.miss],
  ["is-target", MAP_COLOURS.ask],
  ["is-review-active", MAP_COLOURS.ask],
  ["is-review-missed", MAP_COLOURS.miss],
  ["is-guessed", MAP_COLOURS.right],
  ["is-missing", MAP_COLOURS.askSoft],
];

export interface MapArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Rings in the map data's own space. */
export type MapOutlines = readonly (readonly (readonly [number, number])[])[];

export interface WorldMapViewOptions {
  readonly onCountryClick?: (countryId: CountryId) => void;
  readonly label?: string;
  /** Replace "show the whole world" with a view of the game's own. */
  readonly recenter?: { readonly label: string; readonly onClick: () => void };
  /** A picture that doesn't drag or zoom. */
  readonly still?: boolean;
  /** A learning or browsing map: the ordinary pointer instead of the crosshair. */
  readonly browse?: boolean;
  /** Whether countries light up under the pointer; by default, whenever they can be picked. */
  readonly lights?: () => boolean;
  /** Name countries as the pointer passes over them. */
  readonly nameOf?: (countryId: CountryId) => string | null;
  readonly onCountryHover?: (countryId: CountryId | null) => void;
}

interface CountryLayers {
  readonly pathByCountryId: ReadonlyMap<CountryId, SVGPathElement>;
  readonly missingDotByCountryId?: ReadonlyMap<CountryId, SVGCircleElement>;
}

export interface WorldMapView extends CountryLayers {
  readonly element: HTMLElement;
  /** The canvas, for pins, names and lines. */
  readonly map: WorldCanvas;
  readonly setLabel: (label: string) => void;
  /** `quick` is for the next question of a run. */
  readonly focusCountry: (countryId: CountryId, options?: { readonly animate?: boolean; readonly quick?: boolean }) => void;
  readonly focusCountries: (codes: readonly string[], options?: FitOptions) => void;
  /** Fit an area given in the map data's own space (`projectWorldMapPosition`). */
  readonly focusBounds: (bounds: MapArea, options?: { readonly animate?: boolean }) => void;
  readonly resetView: (options?: { readonly animate?: boolean }) => void;
  /** A name tag on one country. */
  readonly showCountryLabel: (countryId: CountryId | null) => void;
  /** Colours a country known only by its shape, without saying in the page which one it is. `question` tells one from the next. */
  readonly showAnonymousTarget: (question: string | null, outlines?: MapOutlines) => void;
  readonly destroy: () => void;
}

function svgElement<K extends keyof SVGElementTagNameMap>(name: K): SVGElementTagNameMap[K] {
  return document.createElementNS(SVG_NS, name);
}

/** From the map data's flat space back to longitude and latitude. */
function toLngLat(x: number, y: number): LngLat {
  return [(x / MAP_VIEWBOX_WIDTH) * 360 - 180, MAP_MAX_LATITUDE - (y / MAP_VIEWBOX_HEIGHT) * (MAP_MAX_LATITUDE - MAP_MIN_LATITUDE)];
}

export function createWorldMapView(features: readonly WorldCountryFeature[], countryIndex: CountryIndex, options: WorldMapViewOptions = {}): WorldMapView {
  const states = svgElement("svg");
  states.setAttribute("class", "world-map-svg");
  states.setAttribute("aria-hidden", "true");
  states.setAttribute("hidden", "");

  const pathByCountryId = new Map<CountryId, SVGPathElement>();
  const codeByPath = new Map<SVGPathElement, string>();
  for (const feature of features) {
    const country = countryIndex.byCode.get(feature.code.toUpperCase());
    if (!country) continue;
    const path = svgElement("path");
    path.classList.add("world-map-country");
    path.dataset.countryId = String(country.id);
    pathByCountryId.set(country.id, path);
    codeByPath.set(path, country.code);
    states.append(path);
  }

  const idOf = (code: string): CountryId | null => countryIndex.byCode.get(code)?.id ?? null;
  const pick = (countryId: CountryId | null): void => { if (countryId !== null) options.onCountryClick?.(countryId); };
  const { nameOf, onCountryHover, recenter } = options;
  const world = createWorldMap({
    label: options.label ?? "World map. Drag to move, scroll to zoom.",
    aim: !options.browse,
    still: options.still ?? false,
    lights: options.lights ?? (() => options.onCountryClick !== undefined),
    onPick: (code) => pick(idOf(code)),
    ...(nameOf ? { nameOf: (code: string) => {
      const id = idOf(code);
      return id === null ? null : nameOf(id);
    } } : {}),
    ...(onCountryHover ? { onHover: (code: string | null) => onCountryHover(code === null ? null : idOf(code)) } : {}),
    ...(recenter ? { recentre: recenter } : {}),
  });
  const { map, element } = world;
  element.prepend(states);

  states.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest<SVGPathElement>("[data-country-id]") : null;
    const id = Number(target?.dataset.countryId);
    if (target && Number.isInteger(id)) pick(id);
  });

  let anonymous: string | null = null;
  let anonymousQuestion: string | null = null;
  function paint(): void {
    const fills: Record<string, string> = {};
    const base: Record<string, string> = {};
    for (const [path, code] of codeByPath) {
      const tone = TONES.find(([className]) => path.classList.contains(className));
      if (tone) fills[code] = tone[1];
      const known = path.dataset.mastery ? MASTERY_COLOURS[path.dataset.mastery] : undefined;
      if (known) base[code] = known;
    }
    if (anonymous) fills[anonymous] = MAP_COLOURS.ask;
    map.set({ fills, base, outlined: [...codeByPath].filter(([path]) => path.classList.contains("is-ov-hinted")).map(([, code]) => code) });
  }
  const observer = typeof MutationObserver === "function" ? new MutationObserver(paint) : null;
  observer?.observe(states, { subtree: true, attributes: true, attributeFilter: ["class", "data-mastery"] });

  return {
    element,
    map,
    pathByCountryId,
    setLabel: world.setLabel,
    focusCountry(countryId, { animate = true, quick = false } = {}) {
      const code = countryIndex.byId[countryId]?.code;
      if (code) map.fit([code], { pad: 56, zoom: 0.4, min: 0.1, now: !animate, quick });
    },
    focusCountries(codes, fit = {}) {
      map.fit(codes, fit);
    },
    focusBounds(bounds, { animate = true } = {}) {
      map.fit([toLngLat(bounds.x, bounds.y), toLngLat(bounds.x + bounds.width, bounds.y + bounds.height)], { pad: 16, now: !animate });
    },
    resetView({ animate = true } = {}) {
      map.whole({ now: !animate });
    },
    showCountryLabel(countryId) {
      const country = countryId === null ? undefined : countryIndex.byId[countryId];
      if (!country) {
        map.set({ tags: [] });
        return;
      }
      map.whenReady(() => {
        const at = map.labelPlace(country.code);
        if (at) map.set({ tags: [{ text: country.name, at }] });
      });
    },
    showAnonymousTarget(question, outlines = []) {
      if (question === anonymousQuestion) return;
      anonymousQuestion = question;
      states.querySelector(".anonymous-map-highlight")?.remove();
      anonymous = null;
      if (question && outlines.length) {
        const path = svgElement("path");
        path.setAttribute("class", "is-target anonymous-map-highlight");
        states.append(path);
        map.whenReady(() => {
          if (path.parentNode !== states) return;
          anonymous = map.countryShaped(outlines.flat().map(([x, y]) => toLngLat(x, y)));
          paint();
          if (anonymous) map.fit([anonymous], { pad: 56, zoom: 0.4, min: 0.1, quick: true });
        });
      }
      paint();
    },
    destroy() {
      observer?.disconnect();
      world.destroy();
    },
  };
}

function setClass(view: CountryLayers, className: string, has: (countryId: CountryId) => boolean): void {
  for (const [id, path] of view.pathByCountryId) {
    const active = has(id);
    path.classList.toggle(className, active);
    view.missingDotByCountryId?.get(id)?.classList.toggle(className, active);
  }
}

export function setWorldMapTargetCountry(view: CountryLayers, countryId: CountryId | null): void {
  setClass(view, "is-target", (id) => id === countryId);
}

/** Countries still to be found, while the player has asked to see them. */
export function setWorldMapMissingCountries(view: CountryLayers, countryIds: ReadonlySet<CountryId>): void {
  setClass(view, "is-missing", (id) => countryIds.has(id));
}

export function setWorldMapReviewCountries(view: CountryLayers, countryIds: ReadonlySet<CountryId>, activeCountryId: CountryId | null): void {
  setClass(view, "is-review-missed", (id) => countryIds.has(id));
  setClass(view, "is-review-active", (id) => id === activeCountryId);
}

export function updateWorldMapView(view: CountryLayers, guessedCountryIds: ReadonlySet<CountryId>): void {
  setClass(view, "is-guessed", (id) => guessedCountryIds.has(id));
}
