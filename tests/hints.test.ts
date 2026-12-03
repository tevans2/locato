import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { indexCountries, normalizeAnswer, rawCountries, type Country } from "../src/core/countries";
import { deriveHintFacts } from "../src/core/countries/hintFacts";
import { HINT_FACTS } from "../src/core/countries/hintFacts.data";
import { GENERATED_COUNTRY_PROFILES } from "../src/core/countries/profiles.data";
import { CURATED_COUNTRY_PROFILES } from "../src/core/countries/profiles.curated";
import { DAILY_THEMES } from "../src/core/dailyThemes";
import { createPromptCountryIndex } from "../src/core/flagPools";
import { createHint, createHintLadder, installHintFacts, TOTAL_HINTS } from "../src/core/game/hints";

const index = indexCountries(rawCountries);
const country = (code: string): Country => {
  const found = index.byCode.get(code);
  if (!found) throw new Error(`Unknown country ${code}`);
  return found;
};
const themeScope = (id: string) => DAILY_THEMES.find((theme) => theme.id === id)!.countryCodes.map(country);
const ladder = (code: string, mode: string, scope?: readonly Country[]) => createHintLadder(country(code), mode, scope ? { scope } : undefined);
const titles = (hints: readonly { readonly title: string }[]) => hints.map((hint) => hint.title);

const MODES = ["flags", "flag-colors", "shapes", "codes", "capitals", "spot-country", "pick-country", "capital-recall"];

beforeAll(() => installHintFacts(HINT_FACTS));

describe("hint ladders", () => {
  it("gives three different hints for every country in every mode", { timeout: 60_000 }, () => {
    for (const target of index.countries) {
      for (const mode of MODES) {
        const hints = createHintLadder(target, mode);
        expect(hints).toHaveLength(TOTAL_HINTS);
        expect(new Set(hints.map((hint) => hint.message)).size, `${mode} ${target.name}`).toBe(TOTAL_HINTS);
      }
    }
  });

  it("never names the answer, in any mode, pool or daily theme", { timeout: 120_000 }, () => {
    const scopes = [undefined, ...DAILY_THEMES.map((theme) => themeScope(theme.id))];
    for (const scope of scopes) {
      for (const target of scope ?? index.countries) {
        for (const mode of MODES) {
          const answers = (mode === "capital-recall" ? [target.capital, ...target.capitalAliases] : [target.name, ...target.aliases])
            .map(normalizeAnswer).filter((answer) => answer.length >= 3);
          for (const hint of createHintLadder(target, mode, scope ? { scope } : undefined)) {
            const said = ` ${normalizeAnswer(hint.message)} `;
            for (const answer of answers) expect(said, `${mode} ${target.name}: ${hint.message}`).not.toContain(` ${answer} `);
          }
        }
      }
    }
  });

  it("starts from the region, then names neighbours, then spells the name", () => {
    const hints = ladder("BJ", "flags");
    expect(hints[0]!.message).toBe("It's in West Africa.");
    expect(hints[1]!.message).toBe("It borders Nigeria and Burkina Faso, among 4 neighbours.");
    expect(hints[2]!.title).toBe("The name");
    expect(hints[2]!.message).toBe("B _ _ _ _ (5 letters).");
  });

  it("falls back to a description or a nearby country for islands", () => {
    expect(ladder("JP", "flags")[1]!.title).toBe("Where it is");
    expect(ladder("MT", "shapes", themeScope("islands"))[1]!.message).toBe("It lies south of Italy.");
  });

  it("clamps out-of-range levels", () => {
    expect(createHint(country("BR"), -1, "flags").level).toBe(0);
    expect(createHint(country("BR"), 99, "flags").level).toBe(TOTAL_HINTS - 1);
  });
});

describe("hints skip what the pool or daily theme already gives away", () => {
  const firstHints = (themeId: string, mode = "flags") => themeScope(themeId).map((target) => ladder(target.code, mode, themeScope(themeId))[0]!.message);

  it("never says 'Africa' on the Africa daily", () => {
    for (const message of firstHints("africa")) expect(message).not.toBe("It's in Africa.");
  });

  it("never says 'no land borders' on Island hopping", () => {
    for (const target of themeScope("islands")) {
      for (const hint of ladder(target.code, "flags", themeScope("islands"))) expect(hint.message).not.toMatch(/no land borders/);
    }
  });

  it("never says 'landlocked' on the landlocked daily", () => {
    for (const message of firstHints("landlocked")) expect(message).not.toMatch(/landlocked/);
  });

  it("never names the shared language on language-themed dailies", () => {
    for (const message of firstHints("francophone")) expect(message).not.toMatch(/French/);
    for (const message of firstHints("spanish-americas")) expect(message).not.toMatch(/Spanish/);
  });

  it("never says 'south of the equator' on the Southern hemisphere daily", () => {
    for (const message of firstHints("southern")) expect(message).not.toMatch(/south of the equator/);
  });

  it("uses a narrower region when the continent is already known", () => {
    expect(ladder("KE", "flags", themeScope("africa"))[0]!.message).toBe("It's in East Africa.");
    expect(ladder("KE", "flags")[0]!.message).toBe("It's in East Africa.");
  });

  it("uses the territory pool for territories", () => {
    const territories = createPromptCountryIndex(index, ["flags"], "territories");
    const greenland = territories.byCode.get("GL")!;
    const hints = createHintLadder(greenland, "flags", { scope: territories.countries });
    expect(hints.map((hint) => hint.message)).toContain("It's a self-governing part of the Danish realm.");
    expect(hints[2]!.message).toBe("G _ _ _ _ _ _ _ _ (9 letters).");
  });
});

describe("hints never repeat what the mode shows", () => {
  it("doesn't describe location on the map when the map already shows it", () => {
    for (const target of index.countries) {
      expect(titles(ladder(target.code, "spot-country"))).not.toEqual(expect.arrayContaining(["Region"]));
      for (const title of titles(ladder(target.code, "spot-country"))) {
        expect(["Region", "Continent", "Neighbours", "Nearby", "Where it is", "Size", "Coastline", "Latitude", "Land borders"]).not.toContain(title);
      }
    }
  });

  it("doesn't describe the outline in Outlines, or the flag in Flags", () => {
    for (const target of index.countries) {
      expect(titles(ladder(target.code, "shapes"))).not.toContain("Where it is");
      expect(titles(ladder(target.code, "flags"))).not.toContain("The flag");
    }
  });

  it("doesn't repeat the capital in Capitals", () => {
    for (const target of index.countries) {
      const capital = normalizeAnswer(target.capital);
      for (const hint of ladder(target.code, "capitals").slice(0, 2)) {
        expect(` ${normalizeAnswer(hint.message)} `, `${target.name}: ${hint.message}`).not.toContain(` ${capital} `);
      }
    }
  });

  it("shows the last letter in Codes, where the code often gives away the first", () => {
    expect(ladder("BR", "codes")[2]!.message).toBe("B _ _ _ _ L (6 letters).");
    expect(ladder("BR", "flags")[2]!.message).toBe("B _ _ _ _ _ (6 letters).");
  });

  it("only points to where the country is in Pick the country, whose name is on screen", () => {
    for (const target of index.countries) {
      const hints = ladder(target.code, "pick-country");
      expect(titles(hints)).not.toContain("The name");
      expect(titles(hints)).not.toContain("Capital");
    }
  });
});

describe("capital recall", () => {
  it("says where the capital is inside the country, then spells it out", () => {
    const hints = ladder("RU", "capital-recall");
    expect(hints[0]!.message).toBe("It's in the west of the country. Its name has 6 letters.");
    expect(hints[1]!.message).toBe("M _ _ _ _ _.");
    expect(hints[2]!.message).toMatch(/^M _ S _ O _\./);
  });

  it("notices capitals away from the main landmass", () => {
    for (const code of ["NZ", "DK", "GQ", "MY", "ID"]) {
      expect(ladder(code, "capital-recall")[0]!.message).toMatch(/^It isn't on the country's largest landmass\./);
    }
    expect(ladder("NO", "capital-recall")[0]!.message).toMatch(/^It's in the south of the country\./);
    expect(ladder("ES", "capital-recall")[0]!.message).toMatch(/^It's near the middle of the country\./);
    expect(ladder("AU", "capital-recall")[0]!.message).toMatch(/^It's in the south-east of the country\./);
  });

  it("points out capitals named after their country", () => {
    expect(ladder("KW", "capital-recall")[0]!.message).toBe("It shares its name with the country. Its name has 2 words, 10 letters.");
  });

  it("never offers country facts", () => {
    for (const target of index.countries) {
      for (const title of titles(ladder(target.code, "capital-recall"))) expect(["Where to look", "Capital size", "First letters", "Half the letters"]).toContain(title);
    }
  });
});

describe("hint facts", () => {
  afterEach(() => installHintFacts(HINT_FACTS));

  it("match the country profiles (re-run scripts/generate-hint-facts.mjs if this fails)", () => {
    for (const [code, facts] of Object.entries(HINT_FACTS)) {
      const { mainland, ...derived } = deriveHintFacts(GENERATED_COUNTRY_PROFILES[code]!, CURATED_COUNTRY_PROFILES[code]!, facts.mainland);
      expect({ ...derived, mainland }, code).toEqual(facts);
    }
    expect(Object.keys(HINT_FACTS).sort()).toEqual(rawCountries.map((raw) => raw.code).sort());
  });

  it("still gives three hints before the facts are installed", () => {
    installHintFacts({});
    const hints = ladder("BJ", "flags");
    expect(hints).toHaveLength(TOTAL_HINTS);
    expect(hints[0]!.message).toBe("It's in Africa.");
    expect(hints[2]!.title).toBe("The name");
  });
});
