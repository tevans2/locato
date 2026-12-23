import type { CountryIndex } from "../../core/countries";
import type { WorldCountryFeature } from "../../core/map";
import type { OverlandVerdict } from "../../core/overland";
import { createWorldMapView } from "../dom/renderWorldMap";
import { prefersReducedMotion } from "../shell/layer";

/**
 * The Overland map. Land is drawn as one shape with no borders, so the map shows where the two
 * ends are without giving the route away. Each guessed country is filled in with its verdict's
 * colour (the card lists them by name), hints add dashed outlines, and a finished route turns the borders on, draws
 * the way through and fills in what was missed.
 */
export type OverlandMapTone = "start" | "end" | OverlandVerdict | "missed";
const TONE_CLASSES = ["start", "end", "route", "close", "detour", "off", "missed"].map((tone) => `is-ov-${tone}`);

export interface OverlandMap {
  readonly element: HTMLElement;
  /** Clear the map for a new route: only its two ends are filled in, and they're framed. */
  readonly showRoute: (start: string, end: string) => void;
  readonly mark: (code: string, tone: OverlandMapTone) => void;
  /** Take a country off the map again. */
  readonly unmark: (code: string) => void;
  /** Dashed outlines drawn by hints (replaces the previous set). */
  readonly setOutlined: (codes: readonly string[]) => void;
  /** Country borders: hidden while playing, shown once a route is over. */
  readonly setBordersVisible: (visible: boolean) => void;
  /** Fit every filled-in and outlined country in view. */
  readonly frame: (options?: { readonly animate?: boolean }) => void;
  readonly destroy: () => void;
}

export function createOverlandMap(features: readonly WorldCountryFeature[], countryIndex: CountryIndex): OverlandMap {
  const tones = new Map<string, OverlandMapTone>();
  let outlined = new Set<string>();

  const view = createWorldMapView(features, countryIndex, {
    label: "Map of the route. Drag to move, scroll to zoom.",
    recenter: { label: "Show the whole route", onClick: () => frame({ animate: true }) },
  });
  view.element.classList.add("overland-map");

  const pathByCode = new Map<string, SVGPathElement>();
  for (const [countryId, path] of view.pathByCountryId) {
    const code = countryIndex.byId[countryId]?.code;
    if (code) pathByCode.set(code, path);
  }

  /** The two ends carry tags, being the question; what was missed is written on at the end. A guess is only coloured in. */
  function nameMarked(): void {
    view.map.whenReady(() => {
      const labels = [...tones].flatMap(([code, tone]) => {
        const at = view.map.labelPlace(code);
        return at ? [{ text: countryIndex.byCode.get(code)?.name ?? code, at, tone }] : [];
      });
      // Put the endpoint tags outside the route, leaving the countries in between visible.
      const ends = labels.filter(({ tone }) => tone === "start" || tone === "end").sort((a, b) => a.at[1] - b.at[1]);
      view.map.set({
        tags: ends.map((end, i) => ({ ...end, below: i === 0 })),
        names: labels.filter(({ tone }) => tone === "missed"),
      });
    });
  }

  function clearTone(code: string): void {
    pathByCode.get(code)?.classList.remove(...TONE_CLASSES);
  }

  function mark(code: string, tone: OverlandMapTone): void {
    const path = pathByCode.get(code);
    if (!path) return;
    clearTone(code);
    tones.set(code, tone);
    path.classList.add(`is-ov-${tone}`);
    nameMarked();
  }

  function setOutlined(codes: readonly string[]): void {
    for (const code of outlined) pathByCode.get(code)?.classList.remove("is-ov-hinted");
    outlined = new Set(codes);
    for (const code of outlined) pathByCode.get(code)?.classList.add("is-ov-hinted");
  }

  function frame({ animate = false }: { readonly animate?: boolean } = {}): void {
    view.map.whenReady(() => {
      // A continent-sized endpoint can push the other end off a phone screen. Fit the two
      // labelled locations, keeping the whole shape of each intervening guess and hint.
      const places = [...tones].map(([code, tone]) =>
        tone === "start" || tone === "end" ? view.map.labelPlace(code) ?? code : code,
      );
      view.map.fit([...places, ...outlined], { pad: 32, min: 0.28, zoom: 0.78, now: !animate || prefersReducedMotion() });
    });
  }

  function setBordersVisible(visible: boolean): void {
    view.element.classList.toggle("has-borders", visible);
    view.map.set({ borders: visible });
  }

  return {
    element: view.element,
    showRoute(start, end) {
      for (const code of tones.keys()) clearTone(code);
      tones.clear();
      setOutlined([]);
      setBordersVisible(false);
      // Dots would give away where the small countries are.
      view.map.set({ dots: [start, end] });
      mark(start, "start");
      mark(end, "end");
      frame({ animate: true });
    },
    mark(code, tone) {
      mark(code, tone);
      view.map.set({ dots: [...tones.keys(), ...outlined] });
    },
    unmark(code) {
      clearTone(code);
      tones.delete(code);
      nameMarked();
    },
    setOutlined(codes) {
      setOutlined(codes);
      view.map.set({ dots: [...tones.keys(), ...outlined] });
    },
    setBordersVisible,
    frame,
    destroy() {
      view.destroy();
      view.element.remove();
    },
  };
}
