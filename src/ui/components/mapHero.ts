import "../../styles/home.css";
import { el } from "../dom/createElement";
import { createWorldMap } from "../map/worldMap";
import type { WorldCanvas } from "../map/worldCanvas";

export interface MapHeroOptions {
  readonly label: string;
  readonly className?: string;
  readonly words: readonly HTMLElement[];
  /** Says what is on the map, once its shapes are here. */
  readonly show: (map: WorldCanvas) => void;
  readonly onPick?: (code: string) => void;
  readonly nameOf?: (code: string) => string | null;
}

export interface MapHero {
  readonly element: HTMLElement;
  readonly map: WorldCanvas;
  readonly destroy: () => void;
}

/** The top of a page: a card of words over a still map that fills the width. */
export function createMapHero(options: MapHeroOptions): MapHero {
  const world = createWorldMap({
    label: options.label,
    still: true,
    ...(options.onPick ? { onPick: options.onPick } : {}),
    ...(options.nameOf ? { nameOf: options.nameOf } : {}),
  });
  const picture = el("div", { className: "hero-map", children: [world.element] });
  const words = el("div", { className: "hero-words", attrs: { "data-map-card": "" }, children: [...options.words] });
  const element = el("section", { className: `hero${options.className ? ` ${options.className}` : ""}`, attrs: { "data-map-stage": "" }, children: [picture, words] });
  let gone = false;
  // Never before this returns, even when the shapes are already here: `show` may use the hero itself.
  queueMicrotask(() => {
    if (!gone) world.map.whenReady(() => { if (!gone) options.show(world.map); });
  });
  return {
    element,
    map: world.map,
    destroy() {
      gone = true;
      world.destroy();
    },
  };
}

/** Moves in on a set of countries, or shows the whole world when they are spread all over it. */
export function showCountries(map: WorldCanvas, codes: readonly string[], first: boolean): void {
  const longitudes = codes.flatMap((code) => map.labelPlace(code)?.[0] ?? []);
  if (longitudes.length === 0 || Math.max(...longitudes) - Math.min(...longitudes) > 150) {
    map.whole({ now: first });
    return;
  }
  if (first) map.fit(codes, { pad: 40, zoom: 0.94, now: true });
  map.fit(codes, { pad: 40 });
}
