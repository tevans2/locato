import type { MapTapGuessResult } from "../../core/maptap";
import { el } from "../dom/createElement";
import { createWorldMap } from "../map/worldMap";
import type { LngLat } from "../map/projection";

/** The map for Map tap: press where you think a place is, then see the pin, your guess and the line between them. */
export interface PinMapClick {
  readonly lat: number;
  readonly lng: number;
}

export interface PinMapOptions {
  readonly onGuess: (point: PinMapClick) => void;
  readonly signal: AbortSignal;
}

export interface PinMapPlayerGuess {
  readonly lat: number;
  readonly lng: number;
  readonly label: string;
  readonly color: string;
}

export interface PinMap {
  readonly element: HTMLElement;
  readonly reset: () => void;
  readonly reveal: (result: MapTapGuessResult) => void;
  readonly revealMultiplayer: (target: { readonly lat: number; readonly lng: number; readonly name?: string }, guesses: readonly PinMapPlayerGuess[]) => void;
  readonly setAcceptingGuesses: (accepting: boolean) => void;
  readonly destroy: () => void;
}

/** Keep MapLibre out of unrelated games. A multiplayer reveal can arrive while it loads. */
export function createPinMap(options: PinMapOptions): PinMap {
  const element = el("div", { className: "maptap-globe", attrs: { "aria-busy": "true" } });
  let view: PinMap | null = null;
  let accepting = true;
  let reveal: ((map: PinMap) => void) | null = null;
  let destroyed = options.signal.aborted;

  function mount(map: PinMap): void {
    view = map;
    element.replaceChildren(map.element);
    element.removeAttribute("aria-busy");
    map.setAcceptingGuesses(accepting);
    reveal?.(map);
  }

  function fallback(): void {
    if (destroyed) return;
    view?.destroy();
    mount(createFlatPinMap(options));
  }

  void import("./MapTapGlobe").then(({ createMapTapGlobe }) => {
    if (destroyed) return;
    // MapLibre needs WebGL 2. Keep the game playable on devices without it.
    let globe: PinMap;
    try { globe = createMapTapGlobe(options, fallback); }
    catch { fallback(); return; }
    mount(globe);
  }, fallback);

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    options.signal.removeEventListener("abort", destroy);
    view?.destroy();
    view = null;
    reveal = null;
  }
  options.signal.addEventListener("abort", destroy, { once: true });

  return {
    element,
    reset() {
      accepting = true;
      reveal = null;
      view?.reset();
    },
    reveal(result) {
      accepting = false;
      reveal = (map) => map.reveal(result);
      if (view) reveal(view);
    },
    revealMultiplayer(target, guesses) {
      accepting = false;
      reveal = (map) => map.revealMultiplayer(target, guesses);
      if (view) reveal(view);
    },
    setAcceptingGuesses(next) {
      accepting = next;
      view?.setAcceptingGuesses(next);
    },
    destroy,
  };
}

const PLAY_LABEL = "World map. Click where you think the place is. Arrow keys move, plus and minus zoom, Enter drops the pin in the middle.";

function createFlatPinMap(options: PinMapOptions): PinMap {
  let accepting = true;
  let destroyed = false;
  const world = createWorldMap({
    label: PLAY_LABEL,
    aim: true,
    lights: () => false,
    onPoint: ([lng, lat]) => {
      if (accepting && !destroyed) options.onGuess({ lng, lat });
    },
  });
  const { map, element } = world;
  element.classList.add("pin-map");

  /** Both ends in view, with some land round them even when the guess was close. */
  function show(places: readonly LngLat[]): void {
    map.fit(places, { pad: 96, min: 0.12 });
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    world.destroy();
  }
  map.whole({ now: true });

  return {
    element,
    reset() {
      accepting = true;
      map.set({ pins: [], lines: [], tags: [], names: [] });
      map.whole();
    },
    reveal({ guess, target }) {
      accepting = false;
      const from: LngLat = [guess.lng, guess.lat];
      const to: LngLat = [target.lng, target.lat];
      map.set({ pins: [{ at: to }, { at: from, dot: true }], lines: [[from, to]], tags: [{ text: target.name, at: to, lift: 34 }], names: [] });
      show([from, to]);
    },
    revealMultiplayer(target, guesses) {
      accepting = false;
      const to: LngLat = [target.lng, target.lat];
      const places = guesses.map((guess): LngLat => [guess.lng, guess.lat]);
      map.set({
        pins: [{ at: to }, ...guesses.map((guess, i) => ({ at: places[i]!, dot: true, fill: guess.color }))],
        lines: places.map((place) => [place, to]),
        tags: target.name ? [{ text: target.name, at: to, lift: 34 }] : [],
        names: guesses.map((guess, i) => ({ text: guess.label, at: places[i]! })),
      });
      show([to, ...places]);
    },
    setAcceptingGuesses(next) {
      accepting = next;
    },
    destroy,
  };
}
