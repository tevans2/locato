import { countryMastery, type AcademyProgress, type LearningGroup, type MasteryLevel } from "../../../core/academy";
import type { Continent, CountryCode, CountryId, CountryIndex } from "../../../core/countries";
import type { WorldCountryFeature } from "../../../core/map";
import { el } from "../../dom/createElement";
import { createWorldMapView, type WorldMapView } from "../../dom/renderWorldMap";
import { CENTRE_LONGITUDE } from "../../map/geometry";
import { TURN } from "../../map/projection";

/**
 * The Academy's world map: every country tinted by how well the player knows it. Clicking a
 * country (or a microstate's dot) selects it; the hub opens that country's learning group.
 */

export const MASTERY_LABELS: Readonly<Record<MasteryLevel, string>> = {
  new: "Not started",
  learning: "Learning",
  familiar: "Familiar",
  mastered: "Mastered",
};

/** Hand-framed continent views (west, south, east, north) so e.g. Europe isn't stretched out by all of Russia. */
const CONTINENT_FRAMES: Readonly<Record<Continent, readonly [number, number, number, number]>> = {
  Africa: [-26, -37, 58, 39],
  Asia: [24, -12, 150, 56],
  Europe: [-26, 34, 46, 71],
  "North America": [-170, 6, -50, 74],
  Oceania: [110, -48, 180, 12],
  "South America": [-88, -56, -30, 14],
};

export interface MasteryMapOptions {
  readonly features: readonly WorldCountryFeature[];
  readonly countryIndex: CountryIndex;
  readonly onSelectCountry: (code: CountryCode) => void;
}

export interface MasteryMap {
  readonly element: HTMLElement;
  readonly update: (progress: AcademyProgress) => void;
  /** Highlight a group's countries (null clears) and optionally frame them. */
  readonly showGroup: (group: LearningGroup | null, options?: { readonly focus?: boolean; readonly animate?: boolean }) => void;
  readonly setPicked: (code: CountryCode | null) => void;
  /** Temporarily emphasise one country, e.g. while its row is hovered in the group panel. */
  readonly setHot: (code: CountryCode | null) => void;
  readonly focusContinent: (continent: Continent | null, options?: { readonly animate?: boolean }) => void;
  readonly destroy: () => void;
}

export function createMasteryMap(options: MasteryMapOptions): MasteryMap {
  const { countryIndex } = options;
  let groupIds = new Set<CountryId>();
  let pickedId: CountryId | null = null;
  let hotId: CountryId | null = null;
  let hoveredId: CountryId | null = null;
  let visited: CountryCode[] = [];
  const map: WorldMapView = createWorldMapView(options.features, countryIndex, {
    label: "World mastery map. Countries are shaded by how well you know them; select one to open its learning group. Drag to move, scroll to zoom.",
    browse: true,
    recenter: { label: "Show the whole world", onClick: () => showWorld() },
    nameOf: (id) => groupIds.has(id) || id === pickedId ? null : countryIndex.byId[id]?.name ?? null,
    onCountryHover: (id) => {
      hoveredId = id;
      updateDots();
    },
    onCountryClick: (countryId) => {
      const country = countryIndex.byId[countryId];
      if (country) options.onSelectCountry(country.code);
    },
  });

  // The game view crops to fill small maps. Fit a full turn here, within worldCanvas's zoom limit.
  function showWorld(now = false): void {
    map.map.frame((width, height) => ({
      at: [CENTRE_LONGITUDE, 17],
      to: [width / 2, height / 2 + (height < 400 ? 6 : 0)],
      scale: Math.max(width / TURN, height / 4.3),
    }), { now });
  }
  showWorld(true);

  const legend = el("ul", {
    className: "academy-map-legend",
    attrs: { "aria-label": "Map key" },
    children: (Object.keys(MASTERY_LABELS) as MasteryLevel[]).map((level) =>
      el("li", { attrs: { "data-mastery": level }, children: [el("span", { className: "academy-map-swatch", attrs: { "aria-hidden": "true" } }), document.createTextNode(MASTERY_LABELS[level])] }),
    ),
  });

  // Focusable (programmatically) so focus can return here after a group opened from the map closes.
  const element = el("div", { className: "academy-map", attrs: { tabindex: "-1" }, children: [map.element, legend] });

  function idForCode(code: CountryCode | null): CountryId | null {
    return code ? countryIndex.byCode.get(code.toUpperCase())?.id ?? null : null;
  }

  function toggleOn(id: CountryId | null, className: string, on: boolean): void {
    if (id === null) return;
    map.pathByCountryId.get(id)?.classList.toggle(className, on);
  }

  function update(next: AcademyProgress): void {
    visited = [];
    for (const [id, path] of map.pathByCountryId) {
      const country = countryIndex.byId[id];
      if (!country) continue;
      path.dataset.mastery = countryMastery(next, country.code);
      if (path.dataset.mastery !== "new") visited.push(country.code);
    }
    updateDots();
  }

  // Keep tiny countries pickable everywhere, but show dots only for progress, hover and the current group.
  function updateDots(): void {
    const codes = new Set(visited);
    for (const id of [...groupIds, hoveredId]) {
      const country = id === null ? undefined : countryIndex.byId[id];
      if (country) codes.add(country.code);
    }
    map.map.set({ dots: [...codes] });
  }

  function showGroup(group: LearningGroup | null, showOptions: { readonly focus?: boolean; readonly animate?: boolean } = {}): void {
    for (const id of groupIds) toggleOn(id, "is-in-group", false);
    groupIds = new Set(group ? group.countryCodes.map((code) => idForCode(code)).filter((id): id is CountryId => id !== null) : []);
    for (const id of groupIds) toggleOn(id, "is-in-group", true);
    element.classList.toggle("has-group", group !== null);
    updateDots();
    nameGroup();
    if (!group || !showOptions.focus) return;
    map.focusCountries(group.countryCodes, { pad: 56, min: 0.3, now: showOptions.animate === false });
  }

  /** The open group's countries are named on the map, with a tag on the one picked or pointed at. */
  function nameGroup(): void {
    map.map.whenReady(() => {
      const label = (id: CountryId | null): readonly { readonly text: string; readonly at: readonly [number, number] }[] => {
        const country = id === null ? undefined : countryIndex.byId[id];
        const at = country && map.map.labelPlace(country.code);
        return country && at ? [{ text: country.name, at }] : [];
      };
      const tagged = hotId ?? pickedId;
      map.map.set({ names: [...groupIds].filter((id) => id !== tagged).flatMap(label), tags: groupIds.size ? label(tagged) : [] });
    });
  }

  function setPicked(code: CountryCode | null): void {
    toggleOn(pickedId, "is-picked", false);
    pickedId = idForCode(code);
    toggleOn(pickedId, "is-picked", true);
    nameGroup();
  }

  function setHot(code: CountryCode | null): void {
    toggleOn(hotId, "is-hot", false);
    hotId = idForCode(code);
    toggleOn(hotId, "is-hot", true);
    nameGroup();
  }

  function focusContinent(continent: Continent | null, focusOptions: { readonly animate?: boolean } = {}): void {
    const animate = focusOptions.animate ?? true;
    if (!continent) {
      showWorld(!animate);
      return;
    }
    const [west, south, east, north] = CONTINENT_FRAMES[continent];
    map.map.fit([[west, north], [east, south]], { pad: 16, now: !animate });
  }

  return {
    element,
    update,
    showGroup,
    setPicked,
    setHot,
    focusContinent,
    destroy: map.destroy,
  };
}
