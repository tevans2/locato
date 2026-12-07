import { describe, expect, it } from "vitest";
import { chainLetter, describe as text, explain, matching, short, test, type Constraint, type ConstraintContext } from "../src/engine/constraints";
import { COUNTRIES, COUNTRY_BY_CODE, country } from "../src/engine/countries";

const ctx = (code: string): ConstraintContext => ({ current: country(code), byCode: COUNTRY_BY_CODE });
const names = (c: Constraint, from = "ZA"): string[] => matching(c, COUNTRIES, ctx(from)).map((x) => x.code);

describe("constraint predicates", () => {
  it("name and capital initials ignore diacritics and case", () => {
    expect(test({ t: "initial", letter: "m" }, country("ML"), ctx("ZA"))).toBe(true);
    expect(test({ t: "initial", letter: "M" }, country("KE"), ctx("ZA"))).toBe(false);
    expect(test({ t: "capitalInitial", letter: "N" }, country("KE"), ctx("ZA"))).toBe(true); // Nairobi
  });
  it("population thresholds are strict", () => {
    expect(test({ t: "popOver", m: 80 }, country("DE"), ctx("ZA"))).toBe(true);
    expect(test({ t: "popOver", m: 80 }, country("FR"), ctx("ZA"))).toBe(false);
    expect(test({ t: "popUnder", m: 1 }, country("MT"), ctx("ZA"))).toBe(true);
  });
  it("equator: Kenya and Gabon qualify, Egypt does not", () => {
    const a = names({ t: "equator" });
    expect(a).toEqual(expect.arrayContaining(["KE", "GA", "EC"]));
    expect(a).not.toContain("EG");
  });
  it("seas, borders, landlocked, no land borders, left-hand driving", () => {
    expect(names({ t: "sea", v: "Mediterranean Sea" })).toEqual(expect.arrayContaining(["IT", "EG", "TR"]));
    expect(names({ t: "sea", v: "Mediterranean Sea" })).not.toContain("PT");
    expect(names({ t: "bordersCountry", code: "AR" }).sort()).toEqual(["BO", "BR", "CL", "PY", "UY"]);
    expect(names({ t: "landlocked" })).toEqual(expect.arrayContaining(["CH", "ET", "BO"]));
    expect(names({ t: "noLandBorders" })).toEqual(expect.arrayContaining(["JP", "AU"]));
    expect(names({ t: "drivesLeft" }, "FR")).toEqual(expect.arrayContaining(["GB", "JP", "IN", "ZA"]));
  });
  it("hemisphere uses the capital", () => {
    expect(test({ t: "hemisphere", v: "southern" }, country("EC"), ctx("ZA"))).toBe(true); // Quito
    expect(test({ t: "hemisphere", v: "northern" }, country("UG"), ctx("ZA"))).toBe(true); // Kampala
  });
  it("transcontinental countries count for each of their continents", () => {
    expect(test({ t: "continent", v: "Europe" }, country("TR"), ctx("ZA"))).toBe(true);
    expect(test({ t: "continent", v: "Asia" }, country("TR"), ctx("ZA"))).toBe(true);
  });
  it("relative constraints follow the current country", () => {
    expect(test({ t: "smallerPop" }, country("KE"), ctx("NG"))).toBe(true);
    expect(test({ t: "smallerPop" }, country("NG"), ctx("KE"))).toBe(false);
    expect(test({ t: "largerPop" }, country("NG"), ctx("KE"))).toBe(true);
    expect(test({ t: "otherContinent" }, country("JP"), ctx("ZA"))).toBe(true);
    expect(test({ t: "otherContinent" }, country("KE"), ctx("ZA"))).toBe(false);
    // Turkey is in Europe and Asia, so it shares a continent with Germany and with Japan.
    expect(test({ t: "otherContinent" }, country("TR"), ctx("DE"))).toBe(false);
  });
  it("never offers the current country as a match", () => {
    expect(names({ t: "landlocked" }, "CH")).not.toContain("CH");
  });
});

describe("word-play and relative questions", () => {
  it("name length counts letters of single-word names", () => {
    expect(names({ t: "nameLength", n: 4 }).sort()).toEqual(["CU", "FJ", "IQ", "IR", "LA", "ML", "OM", "PE", "TD", "TG"]);
    expect(test({ t: "nameLength", n: 4 }, country("CR"), ctx("ZA"))).toBe(false); // Costa Rica: two words
  });
  it("name endings", () => {
    expect(names({ t: "nameEnds", suffix: "stan" })).toEqual(expect.arrayContaining(["KZ", "PK", "AF"]));
    expect(names({ t: "nameEnds", suffix: "land" }).sort()).toEqual(["CH", "FI", "IE", "IS", "NZ", "PL", "TH"]);
  });
  it("capital sharing the country's initial (diacritics ignored)", () => {
    expect(test({ t: "capitalSameInitial" }, country("BR"), ctx("ZA"))).toBe(true); // Brasília
    expect(test({ t: "capitalSameInitial" }, country("ST"), ctx("ZA"))).toBe(true); // São Tomé
    expect(test({ t: "capitalSameInitial" }, country("FR"), ctx("ZA"))).toBe(false); // Paris
  });
  it("word chain starts with the last letter of the current country's name", () => {
    expect(chainLetter(country("IR"))).toBe("N");
    expect(chainLetter(country("TR"))).toBe("E"); // Turkiye, as the game names it
    expect(test({ t: "chain" }, country("NP"), ctx("IR"))).toBe(true);
    expect(test({ t: "chain" }, country("KE"), ctx("IR"))).toBe(false);
    expect(text({ t: "chain" }, ctx("IR"))).toContain("beginning with N, the last letter of Iran");
  });
  it("neighbour of the current country; none for an island", () => {
    expect(names({ t: "bordersCurrent" }, "FR")).toEqual(expect.arrayContaining(["ES", "DE", "BE"]));
    expect(names({ t: "bordersCurrent" }, "FR")).not.toContain("GB");
    expect(names({ t: "bordersCurrent" }, "JP")).toEqual([]);
    expect(explain({ t: "bordersCurrent" }, country("JP"), ctx("FR"))).toContain("France");
  });
});

describe("constraint text", () => {
  it("describes, abbreviates and explains", () => {
    const c: Constraint = { t: "equator" };
    expect(text(c)).toBe("Name a country crossed by the equator.");
    expect(short(c)).toBe("Crossed by the equator");
    expect(explain(c, country("EG"), ctx("ZA"))).toContain("Egypt");
    expect(text({ t: "bordersCountry", code: "AR" }, ctx("ZA"))).toContain("Argentina");
    expect(text({ t: "smallerPop" }, ctx("NG"))).toContain("Nigeria");
  });
});
