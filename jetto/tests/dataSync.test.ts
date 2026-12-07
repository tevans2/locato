import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COUNTRIES, DATASET_VERSION } from "../src/engine/countries";

// Jetto vendors its data from Locato (scripts/build-data.ts) so it can deploy alone. When it sits inside the
// Locato repo, this guard fails if Locato's data has moved on and the vendored copy needs a rebuild.
const locato = new URL("../../src/core/countries/countries.ts", import.meta.url);

describe.skipIf(!existsSync(locato))("vendored data matches Locato's", () => {
  it("has the same countries, capitals, coordinates, population and area", async () => {
    const { rawCountries } = await import("../../src/core/countries/countries");
    const { GENERATED_COUNTRY_PROFILES } = await import("../../src/core/countries/profiles.data");
    const { WORLD_SPLIT_POPULATION_MILLIONS } = await import("../../src/core/worldsplit/population");
    const mine = new Map(COUNTRIES.map((c) => [c.code, c]));
    for (const raw of rawCountries) {
      const g = GENERATED_COUNTRY_PROFILES[raw.code];
      if (!g?.capitalLatLng || WORLD_SPLIT_POPULATION_MILLIONS[raw.code] === undefined) continue;
      const c = mine.get(raw.code);
      expect(c, `${raw.code} missing from Jetto's data: run \`npm run data\``).toBeDefined();
      expect(c!.name, raw.code).toBe(raw.name);
      expect(c!.capital, raw.code).toBe(raw.capital);
      expect(c!.lat, raw.code).toBeCloseTo(g.capitalLatLng[0], 1);
      expect(c!.lng, raw.code).toBeCloseTo(g.capitalLatLng[1], 1);
      expect(c!.popM, raw.code).toBe(WORLD_SPLIT_POPULATION_MILLIONS[raw.code]);
      expect(c!.areaKm2, raw.code).toBe(g.areaKm2);
      expect([...c!.borders].sort(), raw.code).toEqual([...g.borders].sort());
    }
    expect(DATASET_VERSION).toMatch(/^\d{4}\.\d{2}\.\d+$/);
  });
});
