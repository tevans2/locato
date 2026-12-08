import type { Country } from "./types";

/**
 * Flight constraints are plain data: a serialisable predicate description. The *same* `test`
 * function validates a player's answer during play and drives the solver and puzzle generator, so
 * what the game accepts and what the generator promised can never drift apart. Presentation
 * (`describe`, `short`, `explain`) is kept separate from the predicate.
 */
export type Constraint =
  | { readonly t: "initial"; readonly letter: string }
  | { readonly t: "capitalInitial"; readonly letter: string }
  | { readonly t: "popOver"; readonly m: number }
  | { readonly t: "popUnder"; readonly m: number }
  | { readonly t: "continent"; readonly v: string }
  | { readonly t: "otherContinent" }
  | { readonly t: "subregion"; readonly v: string }
  | { readonly t: "landlocked" }
  | { readonly t: "noLandBorders" }
  | { readonly t: "equator" }
  | { readonly t: "sea"; readonly v: string }
  | { readonly t: "bordersCountry"; readonly code: string }
  | { readonly t: "bordersAtLeast"; readonly n: number }
  | { readonly t: "areaOver"; readonly km2: number }
  | { readonly t: "areaUnder"; readonly km2: number }
  | { readonly t: "smallerPop" }
  | { readonly t: "largerPop" }
  | { readonly t: "drivesLeft" }
  | { readonly t: "hemisphere"; readonly v: "northern" | "southern" }
  | { readonly t: "nameLength"; readonly n: number }
  | { readonly t: "nameEnds"; readonly suffix: string }
  | { readonly t: "capitalSameInitial" }
  | { readonly t: "chain" }
  | { readonly t: "bordersCurrent" };

export type ConstraintKind = Constraint["t"];

/** What a constraint may need to know besides the candidate itself. */
export interface ConstraintContext {
  /** The country the player is flying from (its start city's country on the first flight). */
  readonly current: Country;
  readonly byCode: ReadonlyMap<string, Country>;
}

/** Constraints whose answer depends on where the player currently is. */
export function isRelative(c: Constraint): boolean {
  return c.t === "otherContinent" || c.t === "smallerPop" || c.t === "largerPop" || c.t === "chain" || c.t === "bordersCurrent";
}

export function test(c: Constraint, candidate: Country, ctx: ConstraintContext): boolean {
  switch (c.t) {
    case "initial":
      return startsWith(candidate.name, c.letter);
    case "capitalInitial":
      return startsWith(candidate.capital, c.letter);
    case "popOver":
      return candidate.popM > c.m;
    case "popUnder":
      return candidate.popM < c.m;
    case "continent":
      return candidate.continents.includes(c.v);
    case "otherContinent":
      return !candidate.continents.some((k) => ctx.current.continents.includes(k));
    case "subregion":
      return candidate.subregion === c.v;
    case "landlocked":
      return candidate.landlocked;
    case "noLandBorders":
      return candidate.borders.length === 0;
    case "equator":
      return candidate.equator;
    case "sea":
      return candidate.seas.includes(c.v);
    case "bordersCountry":
      return candidate.borders.includes(c.code);
    case "bordersAtLeast":
      return candidate.borders.length >= c.n;
    case "areaOver":
      return candidate.areaKm2 > c.km2;
    case "areaUnder":
      return candidate.areaKm2 < c.km2;
    case "smallerPop":
      return candidate.popM < ctx.current.popM;
    case "largerPop":
      return candidate.popM > ctx.current.popM;
    case "drivesLeft":
      return candidate.drivesLeft;
    case "hemisphere":
      return c.v === "northern" ? candidate.lat > 0 : candidate.lat < 0;
    case "nameLength":
      return !/\s/.test(candidate.name) && letters(candidate.name).length === c.n;
    case "nameEnds":
      return plain(candidate.name).toLowerCase().endsWith(c.suffix);
    case "capitalSameInitial":
      return initialOf(candidate.capital) === initialOf(candidate.name);
    case "chain":
      return initialOf(candidate.name) === chainLetter(ctx.current);
    case "bordersCurrent":
      return candidate.borders.includes(ctx.current.code);
  }
}

const plain = (text: string): string => text.normalize("NFD").replace(/[̀-ͯ]/g, "");
const letters = (text: string): string => plain(text).replace(/[^A-Za-z]/g, "");
const initialOf = (text: string): string => letters(text).charAt(0).toUpperCase();

/** The letter a word-chain answer must begin with: the last letter of the current country's name. */
export function chainLetter(current: Country): string {
  return letters(current.name).slice(-1).toUpperCase();
}

function startsWith(text: string, letter: string): boolean {
  return plain(text).toUpperCase().startsWith(letter.toUpperCase());
}

export function matching(c: Constraint, countries: readonly Country[], ctx: ConstraintContext): Country[] {
  return countries.filter((country) => country.code !== ctx.current.code && test(c, country, ctx));
}

// ---- presentation -------------------------------------------------------------------------------------

const the = (sea: string): string => (sea === "Persian Gulf" ? "the Persian Gulf" : `the ${sea}`);

function bigNumber(n: number): string {
  if (n >= 1_000_000) return `${n / 1_000_000} million`;
  return n.toLocaleString("en-US");
}

/** The full prompt shown to the player. */
export function describe(c: Constraint, ctx?: ConstraintContext): string {
  switch (c.t) {
    case "initial":
      return `Name a country whose name begins with ${c.letter}.`;
    case "capitalInitial":
      return `Name a country whose capital begins with ${c.letter}.`;
    case "popOver":
      return `Name a country with more than ${c.m} million people.`;
    case "popUnder":
      return `Name a country with fewer than ${c.m} million people.`;
    case "continent":
      return `Name a country in ${c.v}.`;
    case "otherContinent":
      return "Name a country on a different continent from where you are now.";
    case "subregion":
      return `Name a country in ${c.v}.`;
    case "landlocked":
      return "Name a landlocked country.";
    case "noLandBorders":
      return "Name a country with no land borders.";
    case "equator":
      return "Name a country crossed by the equator.";
    case "sea":
      return `Name a country with a coastline on ${the(c.v)}.`;
    case "bordersCountry":
      return `Name a country that shares a land border with ${ctx?.byCode.get(c.code)?.name ?? c.code}.`;
    case "bordersAtLeast":
      return `Name a country that borders at least ${c.n} other countries.`;
    case "areaOver":
      return `Name a country larger than ${bigNumber(c.km2)} km².`;
    case "areaUnder":
      return `Name a country smaller than ${bigNumber(c.km2)} km².`;
    case "smallerPop":
      return ctx ? `Name a country with a smaller population than ${ctx.current.name}.` : "Name a country with a smaller population than where you are.";
    case "largerPop":
      return ctx ? `Name a country with a larger population than ${ctx.current.name}.` : "Name a country with a larger population than where you are.";
    case "drivesLeft":
      return "Name a country where traffic drives on the left.";
    case "hemisphere":
      return `Name a country whose capital is in the ${c.v === "northern" ? "Northern" : "Southern"} Hemisphere.`;
    case "nameLength":
      return `Name a country whose name has just ${numberWord(c.n)} letters.`;
    case "nameEnds":
      return `Name a country whose name ends in “${c.suffix}”.`;
    case "capitalSameInitial":
      return "Name a country whose capital begins with the same letter as the country.";
    case "chain":
      return ctx
        ? `Word chain: name a country beginning with ${chainLetter(ctx.current)}, the last letter of ${ctx.current.name}.`
        : "Word chain: name a country beginning with the last letter of the country you're in.";
    case "bordersCurrent":
      return ctx ? `Name a country that shares a land border with ${ctx.current.name}.` : "Name a country that borders the one you're in.";
  }
}

const numberWord = (n: number): string => ["zero", "one", "two", "three", "four", "five", "six", "seven"][n] ?? String(n);

/** A compact label for the itinerary. */
export function short(c: Constraint, byCode?: ReadonlyMap<string, Country>): string {
  switch (c.t) {
    case "initial":
      return `Name starts with ${c.letter}`;
    case "capitalInitial":
      return `Capital starts with ${c.letter}`;
    case "popOver":
      return `Over ${c.m} million people`;
    case "popUnder":
      return `Under ${c.m} million people`;
    case "continent":
    case "subregion":
      return `In ${c.v}`;
    case "otherContinent":
      return "Another continent";
    case "landlocked":
      return "Landlocked";
    case "noLandBorders":
      return "No land borders";
    case "equator":
      return "Crossed by the equator";
    case "sea":
      return `On ${the(c.v)}`;
    case "bordersCountry":
      return `Borders ${byCode?.get(c.code)?.name ?? c.code}`;
    case "bordersAtLeast":
      return `${c.n}+ land neighbours`;
    case "areaOver":
      return `Over ${bigNumber(c.km2)} km²`;
    case "areaUnder":
      return `Under ${bigNumber(c.km2)} km²`;
    case "smallerPop":
      return "Fewer people than your last stop";
    case "largerPop":
      return "More people than your last stop";
    case "drivesLeft":
      return "Drives on the left";
    case "hemisphere":
      return `Capital in the ${c.v === "northern" ? "north" : "south"}`;
    case "nameLength":
      return `${c.n}-letter name`;
    case "nameEnds":
      return `Name ends in “${c.suffix}”`;
    case "capitalSameInitial":
      return "Capital shares its initial";
    case "chain":
      return "Word chain";
    case "bordersCurrent":
      return "Neighbour of your last stop";
  }
}

/** One short sentence on why a wrong answer does not qualify. */
export function explain(c: Constraint, candidate: Country, ctx: ConstraintContext): string {
  const n = candidate.name;
  switch (c.t) {
    case "initial":
      return `${n} doesn't begin with ${c.letter}.`;
    case "capitalInitial":
      return `${n}'s capital is ${candidate.capital}, which doesn't begin with ${c.letter}.`;
    case "popOver":
    case "popUnder":
    case "smallerPop":
    case "largerPop":
      return `${n} has about ${formatPop(candidate.popM)} people, which isn't right for this flight.`;
    case "continent":
    case "subregion":
      return `${n} isn't in ${c.v}.`;
    case "otherContinent":
      return `${n} is on the same continent as ${ctx.current.name}.`;
    case "landlocked":
      return `${n} has a coastline.`;
    case "noLandBorders":
      return `${n} shares a land border with another country.`;
    case "equator":
      return `The equator doesn't cross ${n}.`;
    case "sea":
      return `${n} has no coastline on ${the(c.v)}.`;
    case "bordersCountry":
      return `${n} doesn't border ${ctx.byCode.get(c.code)?.name ?? c.code}.`;
    case "bordersAtLeast":
      return `${n} only has ${candidate.borders.length} land ${candidate.borders.length === 1 ? "neighbour" : "neighbours"}.`;
    case "areaOver":
      return `${n} is too small for this flight.`;
    case "areaUnder":
      return `${n} is too large for this flight.`;
    case "drivesLeft":
      return `${n} drives on the right.`;
    case "hemisphere":
      return `${n}'s capital, ${candidate.capital}, is in the ${c.v === "northern" ? "Southern" : "Northern"} Hemisphere.`;
    case "nameLength":
      return /\s/.test(n) ? `${n} is more than one word.` : `${n} has ${letters(n).length} letters, not ${c.n}.`;
    case "nameEnds":
      return `${n} doesn't end in “${c.suffix}”.`;
    case "capitalSameInitial":
      return `${n}'s capital is ${candidate.capital}, which starts with a different letter.`;
    case "chain":
      return `${n} doesn't begin with ${chainLetter(ctx.current)}, the last letter of ${ctx.current.name}.`;
    case "bordersCurrent":
      return `${n} doesn't share a land border with ${ctx.current.name}.`;
  }
}

export function formatPop(m: number): string {
  if (m >= 100) return `${Math.round(m)} million`;
  if (m >= 1) return `${m.toFixed(m >= 10 ? 0 : 1)} million`;
  return `${Math.round(m * 1000)} thousand`;
}
