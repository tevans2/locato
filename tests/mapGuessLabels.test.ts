// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { indexCountries, type CountryId, type RawCountry } from "../src/core/countries";
import type { WorldMapViewOptions } from "../src/ui/dom/renderWorldMap";
import { createCountryGuessingScreen, type CountryGuessingScreenOptions } from "../src/ui/screens/CountryGuessingScreen";
import type { ShellContext } from "../src/ui/shell/types";

/** What the map was asked to name, and a way to click a country on it. */
const seen = vi.hoisted(() => ({ labels: [] as (number | null)[], click: (_id: number): void => {} }));
vi.mock("../src/ui/dom/renderWorldMap", async (original) => {
  const real = await original<typeof import("../src/ui/dom/renderWorldMap")>();
  return {
    ...real,
    createWorldMapView: (...[features, index, options]: Parameters<typeof real.createWorldMapView>) => {
      seen.click = (id) => (options as WorldMapViewOptions).onCountryClick?.(id);
      const view = real.createWorldMapView(features, index, options);
      return { ...view, showCountryLabel: (id: CountryId | null) => { seen.labels.push(id); view.showCountryLabel(id); } };
    },
  };
});

const countries = [
  { name: "Japan", code: "JP", aliases: [], continent: "Asia", flagSrc: "assets/flags/jp.svg", capital: "Tokyo", capitalAliases: [] },
  { name: "Brazil", code: "BR", aliases: [], continent: "South America", flagSrc: "assets/flags/br.svg", capital: "Brasília", capitalAliases: ["Brasilia"] },
  { name: "Kenya", code: "KE", aliases: [], continent: "Africa", flagSrc: "assets/flags/ke.svg", capital: "Nairobi", capitalAliases: [] },
] as const satisfies readonly RawCountry[];
const index = indexCountries(countries);

const shell: ShellContext = {
  openSection() {}, goHome() {}, goBack() {}, openGame() {}, openGamePicker() {}, openCountry() {}, openLeaderboards() {}, openAccount() {},
  controls: document.createElement("div"), confirmLeave: async () => true, signedIn: () => false, storage: window.localStorage,
};

const screens: { destroy: () => void }[] = [];
afterEach(() => {
  for (const screen of screens.splice(0)) screen.destroy();
  document.body.replaceChildren();
  window.localStorage.clear();
  seen.labels.length = 0;
});

function setup(overrides: Pick<CountryGuessingScreenOptions, "initialMode" | "run" | "nameAllContinent">) {
  const worldCountryFeatures = countries.map(({ name, code, continent }) => ({
    name, code, continent, geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } as const,
  }));
  const screen = createCountryGuessingScreen({ shell, countryIndex: index, worldCountryFeatures, storage: window.localStorage, onRecordGame: vi.fn(), getAuthUser: () => null, ...overrides });
  screens.push(screen);
  document.body.append(screen.element);
  const $ = <T extends Element = HTMLElement>(selector: string) => screen.element.querySelector<T>(selector)!;
  const type = (value: string): void => {
    $<HTMLInputElement>("#guess-input").value = value;
    $<HTMLInputElement>("#guess-input").dispatchEvent(new Event("input"));
  };
  return { $, type, root: screen.element };
}
const named = () => seen.labels.filter((label) => label !== null);

describe("names on the map", () => {
  it("shows a dot for each country still missing and keeps the button in sync with the menu", () => {
    const { $, type, root } = setup({ initialMode: "name-all" });
    const toggle = $<HTMLButtonElement>(".missing-countries-toggle");
    const dots = () => [...root.querySelectorAll(".world-map-missing-dot.is-missing")];
    expect(toggle.hidden).toBe(false);
    expect(toggle.textContent).toBe("Show missing countries");
    expect(dots()).toHaveLength(0);
    toggle.click();
    expect(toggle.textContent).toBe("Hide missing countries");
    expect(dots()).toHaveLength(3);
    type("Japan");
    expect(dots()).toHaveLength(2);
    expect(root.querySelector(".world-map-missing-dot.is-guessed.is-missing")).toBeNull();
    $(".shell-gamebar-more").click();
    [...root.querySelectorAll<HTMLButtonElement>(".shell-menu button")].find((item) => item.textContent === "Hide missing countries")!.click();
    expect(dots()).toHaveLength(0);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    toggle.click();
    const scope = $<HTMLSelectElement>("#name-all-continent");
    scope.value = "Asia";
    scope.dispatchEvent(new Event("change"));
    expect(dots()).toHaveLength(0);
    expect(toggle.textContent).toBe("Show missing countries");
  });

  it("limits dots to the timed continent and clears them at completion", () => {
    const { $, type, root } = setup({ initialMode: "name-all", run: "timed", nameAllContinent: "Africa" });
    const toggle = $(".missing-countries-toggle");
    toggle.click();
    expect(root.querySelectorAll(".world-map-missing-dot.is-missing")).toHaveLength(1);
    const dot = $(".world-map-missing-dot.is-missing");
    expect(dot.dataset.countryId).toBe(String(index.byCode.get("KE")!.id));
    const radius = Number(dot.getAttribute("r"));
    $('[aria-label="Zoom in"]').click();
    const width = Number($(".world-map-svg").getAttribute("viewBox")!.split(" ")[2]);
    expect(width).toBeLessThan(1000);
    expect(Number(dot.getAttribute("r")) / width).toBeCloseTo(radius / 1000, 5);
    type("Kenya");
    expect(dot.classList.contains("is-missing")).toBe(false);
    expect(toggle.hidden).toBe(true);
  });

  it("a typed country is filled in but not named, until a missed one is asked about after giving up", async () => {
    const { $, type } = setup({ initialMode: "name-all" });
    type("Japan");
    type("Brazil");
    expect($(".feedback").textContent).toBe("Brazil found.");
    const label = $(".name-all-map .world-map-country-label");
    expect(label.hidden).toBe(true);

    [...document.querySelectorAll<HTMLButtonElement>(".round-tools button")].find((button) => button.textContent === "Give up")!.click();
    await vi.waitFor(() => expect($("h1").textContent).toBe("Round over"));
    expect(label.hidden).toBe(true);
    const kenya = index.byCode.get("KE")!.id;
    expect($(".world-map-missing-dot.is-review-missed").getAttribute("data-country-id")).toBe(String(kenya));
    $(`.world-map-country[data-country-id="${kenya}"]`).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(label.hidden).toBe(false);
    expect(label.textContent).toBe("Kenya");
  });

  it("neither a wrong click nor a right one is named", () => {
    const { $, root } = setup({ initialMode: "click-country" });
    expect(root.querySelector(".missing-countries-toggle")).toBeNull();
    const target = index.countries.find((country) => $(".panel-title h1").textContent === `Find ${country.name}`)!;
    const wrong = index.countries.find((country) => country !== target)!;
    seen.click(wrong.id);
    expect($(".feedback").textContent).toBe(`That’s ${wrong.name}.`);
    seen.click(target.id);
    expect($(".feedback").textContent).toBe(`${target.name} found.`);
    expect(named()).toEqual([]);
  });
});
