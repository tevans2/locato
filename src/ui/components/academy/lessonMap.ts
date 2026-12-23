import type { CountryCode, CountryIndex } from "../../../core/countries";
import type { WorldCountryFeature } from "../../../core/map";
import { el } from "../../dom/createElement";
import { MAP_COLOURS } from "../../map/palette";
import { createWorldMap } from "../../map/worldMap";

/**
 * The world map as lessons use it. One instance is shared by every step of a lesson and moved into
 * each step in turn, so the map carries on from where it was.
 */
export type MapTone = "target" | "good" | "picked";
/** static: a fixed picture; explore: move and zoom to look around, but clicks don't answer; interactive: click to answer. */
export type MapMode = "static" | "explore" | "interactive";

export interface FrameOptions {
  readonly animate?: boolean;
  /** How much wider than the countries themselves the view is. */
  readonly pad?: number;
  /** The least of the map to show, in thousandths of the way round the world. */
  readonly minWidth?: number;
}

export interface LessonMap {
  readonly element: HTMLElement;
  readonly hasCountry: (code: CountryCode) => boolean;
  readonly setMode: (mode: MapMode) => void;
  readonly setTone: (code: CountryCode, tone: MapTone | null) => void;
  readonly clearTones: () => void;
  /** Zoom to one country with some surroundings for context. */
  readonly frameCountry: (code: CountryCode, options?: FrameOptions) => void;
  /** Zoom so every listed country is visible. */
  readonly frameCountries: (codes: readonly CountryCode[], options?: FrameOptions) => void;
  /** A dashed circle roughly (not exactly) centred on the country. */
  readonly showHint: (code: CountryCode, random: () => number) => void;
  readonly clearHint: () => void;
  readonly showLabel: (text: string | null, tone?: "neutral" | "warm") => void;
  /** Pixels at the bottom covered by an overlay (the feedback tray); framing keeps targets above it. */
  readonly setInsetBottom: (px: number) => void;
  /** Re-apply the last framing (e.g. after the inset changed). */
  readonly reframe: (animate?: boolean) => void;
  onCountryClick: ((code: CountryCode) => void) | null;
  readonly destroy: () => void;
}

const TONES: Readonly<Record<MapTone, string>> = { target: MAP_COLOURS.ask, good: MAP_COLOURS.right, picked: MAP_COLOURS.miss };
const LABELS: Readonly<Record<MapMode, string>> = {
  static: "World map",
  explore: "World map with the country highlighted. Drag to move, scroll or pinch to zoom out and see where it is.",
  interactive: "World map. Drag to move, scroll or pinch to zoom, click a country to answer.",
};
const SVG_NS = "http://www.w3.org/2000/svg";
/** A hint circle is never smaller than this many degrees across its radius. */
const LEAST_HINT_DEGREES = 2.2;

export function createLessonMap(features: readonly WorldCountryFeature[], countryIndex: CountryIndex): LessonMap {
  let mode: MapMode = "static";
  let lastFrame: { readonly codes: readonly CountryCode[]; readonly options: FrameOptions } | null = null;
  const tones = new Map<CountryCode, MapTone>();

  const world = createWorldMap({
    label: LABELS.static,
    lights: () => mode === "interactive",
    onPick: (code) => pick(code),
    recentre: { label: "Recentre the map", onClick: () => reframe() },
  });
  const { map } = world;

  // One element per country says what state it is in; the canvas is coloured to match.
  const states = document.createElementNS(SVG_NS, "svg");
  states.setAttribute("class", "lx-map-svg");
  states.setAttribute("aria-hidden", "true");
  states.setAttribute("hidden", "");
  const paths = new Map<CountryCode, SVGPathElement>();
  for (const feature of features) {
    const code = feature.code.toUpperCase();
    if (!countryIndex.byCode.has(code)) continue;
    const path = document.createElementNS(SVG_NS, "path");
    path.dataset.code = code;
    paths.set(code, path);
    states.append(path);
  }
  states.addEventListener("click", (event) => {
    const code = event.target instanceof Element ? event.target.closest<SVGPathElement>("[data-code]")?.dataset.code : undefined;
    if (code) pick(code);
  });

  const label = el("p", { className: "lx-map-label", attrs: { hidden: "" } });
  const element = el("div", { className: "lx-map is-static", children: [world.element, label] });
  world.element.prepend(states);

  function pick(code: CountryCode): void {
    if (mode === "interactive" && paths.has(code)) lessonMap.onCountryClick?.(code);
  }

  function paint(): void {
    map.set({ fills: Object.fromEntries([...tones].map(([code, tone]) => [code, TONES[tone]])) });
  }

  function frame(codes: readonly CountryCode[], options: FrameOptions): void {
    lastFrame = { codes, options };
    map.fit(codes, { pad: 24, zoom: 1 / (options.pad ?? 1.35), min: ((options.minWidth ?? 60) / 1000) * Math.PI * 2 / (options.pad ?? 1.35), now: !options.animate });
  }
  function reframe(animate = true): void {
    if (lastFrame) frame(lastFrame.codes, { ...lastFrame.options, animate });
  }

  function setTone(code: CountryCode, tone: MapTone | null): void {
    const upper = code.toUpperCase();
    const path = paths.get(upper);
    if (!path) return;
    path.classList.remove("is-target", "is-good", "is-picked");
    if (tone) {
      path.classList.add(`is-${tone}`);
      tones.set(upper, tone);
    } else tones.delete(upper);
    paint();
  }

  const lessonMap: LessonMap = {
    element,
    hasCountry: (code) => paths.has(code.toUpperCase()),
    setMode(next) {
      mode = next;
      element.classList.toggle("is-static", next === "static");
      element.classList.toggle("is-explore", next === "explore");
      element.classList.toggle("is-interactive", next === "interactive");
      world.setStill(next === "static");
      world.setAim(next === "interactive");
      world.setLabel(LABELS[next]);
      // Dots for the smallest countries, so they can be found and hit.
      map.set({ dots: next !== "static" });
    },
    setTone,
    clearTones() {
      for (const code of [...tones.keys()]) setTone(code, null);
    },
    frameCountry(code, options = {}) {
      frame([code.toUpperCase()], { pad: 3.2, minWidth: 70, ...options });
    },
    frameCountries(codes, options = {}) {
      frame(codes.map((code) => code.toUpperCase()), { pad: 1.35, minWidth: 60, ...options });
    },
    showHint(code, random) {
      const upper = code.toUpperCase();
      map.whenReady(() => {
        const at = map.labelPlace(upper);
        const box = map.countryBounds(upper);
        if (!at || !box) return;
        const degrees = Math.max(LEAST_HINT_DEGREES, Math.max(box[2] - box[0], box[3] - box[1]) * 0.8);
        const angle = random() * Math.PI * 2;
        const offset = degrees * (0.2 + random() * 0.3);
        const centre: [number, number] = [at[0] + Math.cos(angle) * offset, Math.max(-70, Math.min(80, at[1] + Math.sin(angle) * offset))];
        map.set({ ring: { at: centre, degrees } });
        // Glide towards the circle, so the smallest countries can be hit.
        map.fit([[centre[0] - degrees, centre[1]], [centre[0] + degrees, centre[1]]], { pad: 24, zoom: 1 / 2.8 });
      });
    },
    clearHint() {
      map.set({ ring: null });
    },
    showLabel(text, tone = "neutral") {
      label.hidden = !text;
      label.textContent = text ?? "";
      label.classList.toggle("is-warm", tone === "warm");
    },
    setInsetBottom(px) {
      map.setInsetBottom(Math.max(0, px));
    },
    reframe,
    onCountryClick: null,
    destroy() {
      world.destroy();
      element.remove();
    },
  };
  return lessonMap;
}
