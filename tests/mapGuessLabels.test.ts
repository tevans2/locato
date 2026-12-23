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

function setup(overrides: Pick<CountryGuessingScreenOptions, "initialMode">) {
  const screen = createCountryGuessingScreen({ shell, countryIndex: index, worldCountryFeatures: [], storage: window.localStorage, onRecordGame: vi.fn(), getAuthUser: () => null, ...overrides });
  screens.push(screen);
  document.body.append(screen.element);
  const $ = <T extends Element = HTMLElement>(selector: string) => screen.element.querySelector<T>(selector)!;
  const type = (value: string): void => {
    $<HTMLInputElement>("#guess-input").value = value;
    $<HTMLInputElement>("#guess-input").dispatchEvent(new Event("input"));
  };
  return { $, type };
}
const named = () => seen.labels.filter((label) => label !== null);

describe("names on the map", () => {
  it("a typed country is filled in but not named, until a missed one is asked about after giving up", async () => {
    const { $, type } = setup({ initialMode: "name-all" });
    type("Japan");
    type("Brazil");
    expect($(".feedback").textContent).toBe("Brazil found.");
    expect(named()).toEqual([]);

    [...document.querySelectorAll<HTMLButtonElement>(".round-tools button")].find((button) => button.textContent === "Give up")!.click();
    await vi.waitFor(() => expect($("h1").textContent).toBe("Round over"));
    expect(named()).toEqual([]);
    const kenya = index.byCode.get("KE")!.id;
    seen.click(kenya);
    expect(named()).toEqual([kenya]);
  });

  it("neither a wrong click nor a right one is named", () => {
    const { $ } = setup({ initialMode: "click-country" });
    const target = index.countries.find((country) => $(".panel-title h1").textContent === `Find ${country.name}`)!;
    const wrong = index.countries.find((country) => country !== target)!;
    seen.click(wrong.id);
    expect($(".feedback").textContent).toBe(`That’s ${wrong.name}.`);
    seen.click(target.id);
    expect($(".feedback").textContent).toBe(`${target.name} found.`);
    expect(named()).toEqual([]);
  });
});
