import { describe, expect, it } from "vitest";
import { COUNTRIES, COUNTRY_BY_CODE, exactMatch, suggest } from "../src/engine/countries";
import { SEA_CODES_FOR_TEST } from "./helpers";

describe("country dataset", () => {
  it("has the full set with the fields the engine needs", () => {
    expect(COUNTRIES.length).toBeGreaterThanOrEqual(190);
    for (const c of COUNTRIES) {
      expect(Number.isFinite(c.lat) && Number.isFinite(c.lng), c.code).toBe(true);
      expect(c.popM, c.code).toBeGreaterThan(0);
      expect(c.areaKm2, c.code).toBeGreaterThan(0);
      for (const b of c.borders) expect(COUNTRY_BY_CODE.has(b), `${c.code} border ${b}`).toBe(true);
    }
  });
  it("keeps land borders symmetric", () => {
    for (const c of COUNTRIES) for (const b of c.borders) expect(COUNTRY_BY_CODE.get(b)!.borders, `${c.code}<->${b}`).toContain(c.code);
  });
  it("knows the equator countries", () => {
    expect(COUNTRIES.filter((c) => c.equator).map((c) => c.code).sort()).toEqual(["BR", "CD", "CG", "CO", "EC", "GA", "ID", "KE", "KI", "SO", "ST", "UG"]);
  });
  it("sea coastlines refer to real countries", () => {
    for (const code of SEA_CODES_FOR_TEST) expect(COUNTRY_BY_CODE.has(code), code).toBe(true);
    expect(COUNTRY_BY_CODE.get("TR")!.seas).toEqual(expect.arrayContaining(["Mediterranean Sea", "Black Sea"]));
    expect(COUNTRY_BY_CODE.get("DE")!.seas).toEqual(expect.arrayContaining(["Baltic Sea", "North Sea"]));
  });
  it("counts transcontinental countries in each continent", () => {
    expect(COUNTRY_BY_CODE.get("TR")!.continents).toEqual(expect.arrayContaining(["Asia", "Europe"]));
    expect(COUNTRY_BY_CODE.get("EG")!.continents).toEqual(expect.arrayContaining(["Africa", "Asia"]));
  });
});

describe("answer matching", () => {
  it("matches names, aliases, codes and diacritics", () => {
    expect(exactMatch("kenya")?.code).toBe("KE");
    expect(exactMatch("  KENYA ")?.code).toBe("KE");
    expect(exactMatch("USA")?.code).toBe("US");
    expect(exactMatch("UK")?.code).toBe("GB");
    expect(exactMatch("UAE")?.code).toBe("AE");
    expect(exactMatch("Cote d'Ivoire")?.code).toBe("CI");
    expect(exactMatch("Côte d’Ivoire")?.code).toBe("CI");
    expect(exactMatch("nowhere")).toBeNull();
  });
  it("suggests by prefix first, then by word", () => {
    expect(suggest("ken")[0]?.code).toBe("KE");
    expect(suggest("sou").map((c) => c.code)).toEqual(expect.arrayContaining(["ZA"]));
    expect(suggest("states").map((c) => c.code)).toContain("US");
    expect(suggest("")).toEqual([]);
  });
  it("does not surface two-letter code noise for partial input", () => {
    // "ma" is a prefix of Malaysia, Mali, Malta... and must not be dragged around by two-letter codes.
    const out = suggest("ma", 8).map((c) => c.name);
    expect(out).toEqual(expect.arrayContaining(["Malaysia", "Mali", "Malta"]));
  });
});
