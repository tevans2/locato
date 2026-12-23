// Locator map for the country profile: the world map framed on one country, with its neighbours
// named and its capital marked.

import type { CountryId, CountryIndex } from "../../../core/countries";
import { mainLandmassBounds, projectWorldMapPosition, unionMapRects, type MapRect, type WorldCountryFeature } from "../../../core/map";
import type { CountryProfile } from "../../../core/countries/profiles";
import { createWorldMapView, type WorldMapView } from "../../dom/renderWorldMap";

const SVG_NS = "http://www.w3.org/2000/svg";

export interface ProfileLocatorOptions {
  readonly profile: CountryProfile;
  readonly neighbourCodes: readonly string[];
  readonly features: readonly WorldCountryFeature[];
  readonly countryIndex: CountryIndex;
  readonly onOpenCountry: (code: string) => void;
}

export interface ProfileLocator {
  readonly element: HTMLElement;
  readonly view: WorldMapView;
  readonly destroy: () => void;
}

export type Rect = MapRect;

/**
 * Map-space rectangle worth framing for a country: the landmass group round the capital (see
 * `mainLandmassBounds`), so far-flung territories (French Guiana, Svalbard, Chukotka across the
 * date line) don't zoom the map out to the whole world. The capital itself is always in frame.
 */
export function countryFrame(feature: WorldCountryFeature | undefined, anchorLatLng: readonly [number, number] | null): Rect | null {
  const anchor = anchorLatLng ? projectWorldMapPosition([anchorLatLng[1], anchorLatLng[0]]) : null;
  const anchorRect = anchor ? { x: anchor[0], y: anchor[1], width: 0, height: 0 } : null;
  const land = feature ? mainLandmassBounds(feature, { anchor: anchorLatLng ? [anchorLatLng[1], anchorLatLng[0]] : null }) : null;
  if (!land) return feature ? null : anchorRect;
  return anchorRect ? unionMapRects([land, anchorRect]) : land;
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function createProfileLocator(options: ProfileLocatorOptions): ProfileLocator {
  const { profile, countryIndex } = options;
  const neighbours = new Set(options.neighbourCodes);
  const neighbourText = options.neighbourCodes.length ? ` The countries next to it are named.` : "";

  const view = createWorldMapView(options.features, countryIndex, {
    label: `Map of ${profile.name} and the countries around it.${neighbourText} Its capital, ${profile.capital}, is marked.`,
    browse: true,
    onCountryClick: (countryId: CountryId) => {
      const country = countryIndex.byId[countryId];
      if (country && country.code !== profile.code) options.onOpenCountry(country.code);
    },
    // Every country names itself under the pointer, so the map doubles as a way to wander.
    nameOf: (countryId) => {
      const country = countryIndex.byId[countryId];
      return country && country.code !== profile.code && !neighbours.has(country.code) ? country.name : null;
    },
    recenter: { label: `Go back to ${profile.name}`, onClick: () => frame(!prefersReducedMotion()) },
  });
  for (const [countryId, path] of view.pathByCountryId) {
    const code = countryIndex.byId[countryId]?.code;
    if (code === profile.code) path.classList.add("is-cp-self");
    else if (code && neighbours.has(code)) path.classList.add("is-cp-neighbour");
  }

  // Large countries nearly fill the map; small ones keep the coast and the neighbours in view.
  const zoom = profile.areaKm2 > 3_000_000 ? 0.8 : 0.46;
  const least = profile.borders.length === 0 && profile.areaKm2 < 30_000 ? 0.09 : 0.03;
  function frame(animate: boolean): void {
    view.focusCountries([profile.code], { pad: 56, zoom, min: least, now: !animate });
  }
  frame(false);

  view.map.whenReady(() => {
    const capital = profile.capitalLatLng;
    view.map.set({
      names: options.neighbourCodes.flatMap((code) => {
        const at = view.map.labelPlace(code);
        const name = countryIndex.byCode.get(code)?.name;
        return at && name ? [{ text: name, at }] : [];
      }),
      ...(capital ? { pins: [{ at: [capital[1], capital[0]] as const, dot: true }], tags: [{ text: profile.capital, at: [capital[1], capital[0]] as const, lift: 14 }] } : {}),
    });
  });

  const element = document.createElement("div");
  element.className = "cp-locator";
  element.append(view.element);
  return { element, view, destroy: view.destroy };
}

/**
 * Outline drawn from the map geometry, for archipelagos whose outline asset is unusable
 * (date-line artefacts, or atolls too small to see). Frames the island group round the capital.
 */
export function createFeatureSilhouette(feature: WorldCountryFeature, anchorLatLng: readonly [number, number] | null, label: string): SVGSVGElement | null {
  const frame = countryFrame(feature, anchorLatLng);
  if (!frame) return null;
  const size = Math.max(frame.width, frame.height, 0.5) * 1.15;
  const cx = frame.x + frame.width / 2;
  const cy = frame.y + frame.height / 2;
  const svg = svgEl("svg", {
    class: "cp-feature-shape",
    viewBox: `${(cx - size / 2).toFixed(3)} ${(cy - size / 2).toFixed(3)} ${size.toFixed(3)} ${size.toFixed(3)}`,
    role: "img",
    "aria-label": label,
    preserveAspectRatio: "xMidYMid meet",
  });
  const polygons = feature.geometry.type === "Polygon" ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  const d = polygons
    .map((polygon) => polygon.map((ring) => ring.map((position, i) => {
      const [x, y] = projectWorldMapPosition(position);
      return `${i === 0 ? "M" : "L"}${x.toFixed(3)} ${y.toFixed(3)}`;
    }).join("") + "Z").join(""))
    .join("");
  // A non-scaling stroke keeps specks of atoll visible at any size.
  svg.append(svgEl("path", { d, "vector-effect": "non-scaling-stroke" }));
  return svg;
}
