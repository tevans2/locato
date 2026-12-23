import type { Country, CountryId, CountryIndex } from "../../core/countries";
import { MAP_COLOURS } from "../map/palette";
import { createWorldMap } from "../map/worldMap";

/** The map behind Capital recall: the country being asked about in yellow, every capital already named in green. */
export interface CapitalRecallMapView {
  readonly element: HTMLElement;
  readonly update: (guessedCountryIds: ReadonlySet<CountryId>, currentCountryId: CountryId | null, latestCountryId: CountryId | null) => void;
  readonly destroy: () => void;
}

/** Capitals written on the map at once: the latest ones. */
const NAMED_CAPITALS = 14;

export function createCapitalRecallMapView(countryIndex: CountryIndex, options: { readonly signal?: AbortSignal } = {}): CapitalRecallMapView {
  const world = createWorldMap({
    label: "World map with the capitals you have named. Drag to move, scroll to zoom.",
    aim: true,
    lights: () => false,
    recentre: { label: "Show the whole world", onClick: () => world.map.whole() },
  });
  const { map, element } = world;
  element.classList.add("capital-recall-map");
  options.signal?.addEventListener("abort", () => world.destroy(), { once: true });
  let shown: CountryId | null = null;

  const countryOf = (id: CountryId | null): Country | undefined => id === null ? undefined : countryIndex.byId[id] ?? undefined;

  function update(guessedCountryIds: ReadonlySet<CountryId>, currentCountryId: CountryId | null, latestCountryId: CountryId | null): void {
    const solved = [...guessedCountryIds].flatMap((id) => countryOf(id) ?? []);
    const current = countryOf(currentCountryId);
    const fills: Record<string, string> = Object.fromEntries(solved.map((country) => [country.code, MAP_COLOURS.right]));
    // In free play the "current" country is the one just named, so it stays green.
    const asking = current && !guessedCountryIds.has(current.id) ? current : null;
    if (asking) fills[asking.code] = MAP_COLOURS.ask;
    // One that was passed on: still yellow while its capital is shown.
    const passed = asking ? undefined : countryOf(latestCountryId);
    if (passed) fills[passed.code] ??= MAP_COLOURS.ask;
    map.set({ fills });
    map.whenReady(() => {
      const latest = countryOf(latestCountryId);
      const label = (country: Country, text: string): readonly { readonly text: string; readonly at: readonly [number, number] }[] => {
        const at = map.labelPlace(country.code);
        return at ? [{ text, at }] : [];
      };
      map.set({
        names: solved.slice(-NAMED_CAPITALS).reverse().filter((country) => asking || country !== latest).flatMap((country) => label(country, country.capital)),
        tags: asking ? label(asking, asking.name) : latest ? label(latest, latest.capital) : [],
      });
    });
    const target = asking?.id ?? latestCountryId;
    if (target === shown) return;
    shown = target;
    const focus = countryOf(target);
    if (focus) map.fit([focus.code], { pad: 72, zoom: 0.5, min: 0.35 });
    else map.whole();
  }

  update(new Set(), null, null);
  return { element, update, destroy: world.destroy };
}
