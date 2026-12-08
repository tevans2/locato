import { normalizeAnswer, rawCountries, type Continent, type Country } from "../countries";
import { COUNTRY_BORDERS } from "../countries/borders.data";
import { fameTier } from "../countries/fame";
import type { HintFacts } from "../countries/hintFacts";
import { WORLD_SPLIT_POPULATION_MILLIONS } from "../worldsplit/population";
import { TERRITORY_SOVEREIGNTY } from "./territoryHints";
import type { Hint } from "./types";

// Number of distinct hints before the hint button flips to "Reveal answer".
export const TOTAL_HINTS = 3;

/**
 * How hints are chosen
 *
 * A hint is only worth a penalty if it tells the player something they don't already know. Two
 * things already tell them a lot:
 *
 * - The mode. A flag, an outline or a highlighted spot on the map is on screen, so hints never
 *   describe it (no "where in the world" when the map shows where, no outline description in
 *   Outlines, no first letter in Codes when the code already starts with it).
 * - The scope: every country the answer could be. In a world run that's ~200 countries, in a
 *   daily it's the theme's list, in Territories it's the territories. A fact most of the scope
 *   shares ("It's in Africa" on an Africa daily, "No land borders" on Island hopping, "French is
 *   spoken" on the French-speaking daily) is dropped.
 *
 * The ladder then runs from broad to near-certain:
 *   1. The fact that best cuts the scope down to a handful (≈ √n: 14 of 196, 4 of 20).
 *   2. A sharp clue that singles the country out among what's left: its neighbours, where it
 *      sits, its sights, its capital or its flag — whichever the mode doesn't already show.
 *   3. The answer's spelling with letters blanked out (or, where the name is on screen, one
 *      last pointer to where it is).
 */
export interface HintContext {
  /**
   * Every country the answer could be: the run's pool, or the daily theme's countries. Defaults
   * to the whole world.
   */
  readonly scope?: readonly HintScopeCountry[];
}

export type HintScopeCountry = Pick<Country, "code" | "name" | "continent" | "geographyLabel">;

type HintTarget = Pick<Country, "code" | "name" | "aliases" | "continent" | "capital" | "capitalAliases" | "geographyLabel">;

// --- Hint facts ---------------------------------------------------------------------------
// Profile facts (languages, landmarks, …) ship with the game screens rather than the main
// bundle, so whoever runs games installs them once. Without them hints fall back to the
// clues the main bundle can answer: region, borders, population and the name.

let hintFacts: Readonly<Record<string, HintFacts>> = {};

export function installHintFacts(facts: Readonly<Record<string, HintFacts>>): void {
  hintFacts = facts;
}

function factsOf(code: string): HintFacts | undefined {
  return hintFacts[code];
}

// --- Clues --------------------------------------------------------------------------------

type ClueFamily =
  | "region" | "coast" | "border-count" | "size" | "population" | "language" | "currency" | "traffic" | "latitude" | "sovereignty"
  | "neighbours" | "story" | "nearby" | "landmarks" | "capital" | "flag" | "spelling";

interface Clue {
  readonly family: ClueFamily;
  readonly title: string;
  readonly message: string;
  /** Whether another country in scope fits this clue too. Absent: the clue singles it out. */
  readonly fits?: (country: HintScopeCountry) => boolean;
}

const NAMES_BY_CODE: ReadonlyMap<string, string> = new Map(rawCountries.map((country) => [country.code, country.name]));
const WORLD_SCOPE: readonly HintScopeCountry[] = rawCountries;

const CONTINENT_PHRASES: Readonly<Record<Continent, string>> = {
  Africa: "Africa",
  Asia: "Asia",
  Europe: "Europe",
  "North America": "the Americas, north of South America",
  Oceania: "Oceania",
  "South America": "South America",
};

// Words too common in country names to give one away on their own.
const COMMON_NAME_WORDS = new Set(["south", "north", "east", "west", "new", "saint", "san", "sao", "united", "republic", "democratic", "islands", "island", "central", "equatorial", "kingdom", "states", "the", "and", "of", "city", "federated", "arab", "african"]);

interface Leak {
  readonly phrases: readonly string[];
  readonly stems: readonly string[];
}

/** Words and stems that would give an answer away: its names, demonym, and their stems. */
function leakFor(names: readonly string[]): Leak {
  const phrases = names.map(normalizeAnswer).filter((phrase) => phrase.length >= 3);
  const stems = phrases.flatMap((phrase) => phrase.split(" ")).filter((word) => word.length >= 4 && !COMMON_NAME_WORDS.has(word)).map((word) => word.slice(0, Math.min(5, word.length)));
  return { phrases, stems };
}

function leaks(text: string, leak: Leak): boolean {
  const normalized = ` ${normalizeAnswer(text)} `;
  if (leak.phrases.some((phrase) => normalized.includes(` ${phrase} `))) return true;
  const words = normalized.trim().split(" ");
  return leak.stems.some((stem) => words.some((word) => word.startsWith(stem)));
}

function landNeighbours(code: string): readonly string[] {
  return COUNTRY_BORDERS[code] ?? [];
}

function regionOf(country: HintScopeCountry): string {
  return factsOf(country.code)?.region ?? country.geographyLabel ?? country.continent;
}

function bucketOf(value: number, edges: readonly number[]): number {
  let bucket = 0;
  while (bucket < edges.length && value >= edges[bucket]!) bucket += 1;
  return bucket;
}

const AREA_EDGES = [1_000, 10_000, 30_000, 100_000, 300_000, 1_000_000, 3_000_000];
const AREA_PHRASES = [
  "It's tiny — under 1,000 km².",
  "It's small: between 1,000 and 10,000 km².",
  "It's fairly small: between 10,000 and 30,000 km².",
  "It's mid-sized: between 30,000 and 100,000 km².",
  "It's fairly large: between 100,000 and 300,000 km².",
  "It's large: between 300,000 and 1 million km².",
  "It's huge: between 1 and 3 million km².",
  "It's one of the giants — over 3 million km².",
];

const POPULATION_EDGES = [0.1, 1, 5, 20, 50, 100, 200];
const POPULATION_PHRASES = [
  "Fewer than 100,000 people live there.",
  "Between 100,000 and a million people live there.",
  "Between 1 and 5 million people live there.",
  "Between 5 and 20 million people live there.",
  "Between 20 and 50 million people live there.",
  "Between 50 and 100 million people live there.",
  "Between 100 and 200 million people live there.",
  "Over 200 million people live there.",
];

function areaBucket(code: string): number | undefined {
  const area = factsOf(code)?.areaKm2;
  return area === undefined ? undefined : bucketOf(area, AREA_EDGES);
}

function populationBucket(code: string): number | undefined {
  const millions = WORLD_SPLIT_POPULATION_MILLIONS[code];
  return millions === undefined ? undefined : bucketOf(millions, POPULATION_EDGES);
}

type LatitudeBand = "equator" | "south" | "far-north" | "north";

// Only the southern, equatorial and far-northern bands make a clue players can use; "north of the
// equator" is true of most of the world, so the scope check drops it almost everywhere.

function latitudeBand(code: string): LatitudeBand | undefined {
  const lat = factsOf(code)?.latlng[0];
  if (lat === undefined) return undefined;
  if (Math.abs(lat) < 8) return "equator";
  if (lat < 0) return "south";
  return lat >= 55 ? "far-north" : "north";
}

const LATITUDE_PHRASES: Readonly<Record<LatitudeBand, string>> = {
  equator: "It sits close to the equator.",
  south: "It lies south of the equator.",
  "far-north": "It's far north — most of it lies beyond 55°N.",
  north: "It lies north of the equator, but south of 55°N.",
};

const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"] as const;

function bearingDegrees([lat1, lng1]: readonly [number, number], [lat2, lng2]: readonly [number, number]): number {
  const r = Math.PI / 180;
  const y = Math.sin((lng2 - lng1) * r) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lng2 - lng1) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

function distanceKm([lat1, lng1]: readonly [number, number], [lat2, lng2]: readonly [number, number]): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

function compassFor(bearing: number): (typeof COMPASS)[number] {
  return COMPASS[Math.round(bearing / 45) % 8]!;
}

// Names that read wrong without "the": "It borders the Dominican Republic".
const NEEDS_ARTICLE = /^(United|Dominican Republic|Central African|Democratic Republic|Czech Republic|Netherlands|Philippines|Bahamas|Gambia|Maldives|Marshall Islands|Solomon Islands|Comoros|Seychelles)/;

function countryName(code: string): string {
  const name = NAMES_BY_CODE.get(code) ?? code;
  return NEEDS_ARTICLE.test(name) ? `the ${name}` : name;
}

function joinNames(names: readonly string[]): string {
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Neighbours a player is most likely to know, first. */
function byRecognition(codes: readonly string[]): readonly string[] {
  return [...codes].sort((a, b) => fameTier(a) - fameTier(b) || (WORLD_SPLIT_POPULATION_MILLIONS[b] ?? 0) - (WORLD_SPLIT_POPULATION_MILLIONS[a] ?? 0));
}

/** The point of a country's largest landmass closest to `point` (its centre if unmapped). */
function closestPoint(facts: HintFacts, [lat, lng]: readonly [number, number]): readonly [number, number] {
  if (!facts.mainland) return facts.latlng;
  const [south, west, north, east] = facts.mainland.box;
  const shifted = lng < west && east > 180 ? lng + 360 : lng;
  const clampedLng = Math.min(Math.max(shifted, west), east);
  return [Math.min(Math.max(lat, south), north), clampedLng > 180 ? clampedLng - 360 : clampedLng];
}

/**
 * The best-known country close by, and which way the target lies from it. Distance is measured
 * to the neighbour's mainland rather than its centre, so Malta comes out south of Italy, not
 * south-west of Greece.
 */
function nearbyClue(code: string): Clue | null {
  const own = factsOf(code);
  if (!own) return null;
  const others = Object.entries(hintFacts)
    .filter(([other]) => other !== code)
    .map(([other, facts]) => {
      const from = closestPoint(facts, own.latlng);
      return { code: other, from, km: distanceKm(from, own.latlng) };
    })
    .sort((a, b) => a.km - b.km);
  const nearest = others[0];
  if (!nearest) return null;
  // A better-known country wins only when it's about as close.
  const anchor = others.filter((other) => other.km <= nearest.km * 1.2 + 50).sort((a, b) => fameTier(a.code) - fameTier(b.code) || a.km - b.km)[0]!;
  const direction = anchor.km < 1 ? null : compassFor(bearingDegrees(anchor.from, own.latlng));
  if (!direction) return null;
  return { family: "nearby", title: "Nearby", message: `It lies ${direction} of ${countryName(anchor.code)}.` };
}

/** The part of a flag note that describes the flag, without the "tell it apart from…" tail. */
function flagDescription(note: string): string {
  const description = note.split(/\s+[—–]\s+|;\s+/)[0]!.trim();
  return /[.!?]$/.test(description) ? description : `${description}.`;
}

function currencyLabel(currency: string, leak: Leak): string | null {
  const words = currency.split(" ");
  const kept = words.filter((word) => !leaks(word, leak));
  if (kept.length === 0) return null;
  return kept.join(" ");
}

function buildClues(country: HintTarget, categoryId: string): Map<ClueFamily, Clue[]> {
  const clues = new Map<ClueFamily, Clue[]>();
  const add = (clue: Clue | null) => {
    if (!clue) return;
    clues.set(clue.family, [...(clues.get(clue.family) ?? []), clue]);
  };
  const facts = factsOf(country.code);
  const answerLeak = leakFor([country.name, ...country.aliases, ...(facts ? [facts.demonym] : [])]);
  // In Capitals the capital is the prompt: anything that names it only repeats the screen.
  const shownLeak = leakFor(categoryId === "capitals" ? [country.name, ...country.aliases, ...(facts ? [facts.demonym] : []), country.capital, ...country.capitalAliases] : []);
  const usable = (text: string) => !leaks(text, answerLeak) && (categoryId !== "capitals" || !leaks(text, shownLeak));

  // Where it is.
  const region = regionOf(country);
  if (region !== country.continent && usable(region)) {
    add({ family: "region", title: "Region", message: `It's in ${region}.`, fits: (other) => regionOf(other) === region });
  }
  // A territory whose own geography names it (Antarctica) only has a placeholder continent.
  if (region === country.continent || usable(region)) {
    add({ family: "region", title: "Continent", message: `It's in ${CONTINENT_PHRASES[country.continent]}.`, fits: (other) => other.continent === country.continent });
  }

  const band = latitudeBand(country.code);
  if (band) add({ family: "latitude", title: "Latitude", message: LATITUDE_PHRASES[band], fits: (other) => latitudeBand(other.code) === band });

  // Borders and coast.
  const neighbours = landNeighbours(country.code);
  if (facts) {
    if (facts.landlocked) {
      add({ family: "coast", title: "Coastline", message: "It's landlocked — no coastline at all.", fits: (other) => factsOf(other.code)?.landlocked === true });
    } else if (neighbours.length === 0) {
      add({ family: "coast", title: "Coastline", message: "It has no land borders — it's surrounded by sea.", fits: (other) => factsOf(other.code) !== undefined && landNeighbours(other.code).length === 0 });
    } else {
      add({ family: "coast", title: "Coastline", message: "It has land borders as well as a coastline.", fits: (other) => factsOf(other.code)?.landlocked === false && landNeighbours(other.code).length > 0 });
    }
  }
  if (neighbours.length > 0) {
    add({
      family: "border-count",
      title: "Land borders",
      message: neighbours.length === 1 ? "It shares a land border with just one country." : `It shares land borders with ${neighbours.length} countries.`,
      fits: (other) => landNeighbours(other.code).length === neighbours.length,
    });
    // A neighbour that shares the answer's name (North Korea, DR Congo) would give it away.
    const nameable = neighbours.filter((code) => !leaks(NAMES_BY_CODE.get(code) ?? code, answerLeak));
    const named = byRecognition(nameable).slice(0, 2);
    const names = named.map(countryName);
    const message = named.length === 0
      ? (neighbours.length === 1 ? "Its only land neighbour shares part of its name." : "Its neighbours share part of its name.")
      : neighbours.length === 1 ? `Its only land neighbour is ${names[0]}.`
      : neighbours.length === 2 && named.length === 2 ? `It borders ${joinNames(names)}.`
      : `It borders ${joinNames(names)}, among ${neighbours.length} neighbours.`;
    add({ family: "neighbours", title: "Neighbours", message, fits: named.length > 0
      ? (other) => named.every((code) => landNeighbours(other.code).includes(code))
      : (other) => landNeighbours(other.code).length === neighbours.length });
  }
  add(nearbyClue(country.code));

  // Size and people.
  const area = areaBucket(country.code);
  if (area !== undefined) add({ family: "size", title: "Size", message: AREA_PHRASES[area]!, fits: (other) => areaBucket(other.code) === area });
  const population = populationBucket(country.code);
  if (population !== undefined) add({ family: "population", title: "Population", message: POPULATION_PHRASES[population]!, fits: (other) => populationBucket(other.code) === population });

  if (facts) {
    // A language named after the country ("Thai", "German" for Germany) gives it away.
    const languages = facts.languages.filter((language) => !leaks(language, answerLeak));
    for (const language of languages) {
      add({
        family: "language",
        title: "Language",
        message: facts.languages.length === 1 ? `Its official language is ${language}.` : `${language} is one of its official languages.`,
        fits: (other) => factsOf(other.code)?.languages.includes(language) === true,
      });
    }
    const currency = facts.currencies[0];
    const label = currency ? currencyLabel(currency, answerLeak) : null;
    // "Bolivian boliviano" → "boliviano" still says Bolivia; skip a currency named after the country.
    if (currency && label && !leaks(label, answerLeak)) {
      add({ family: "currency", title: "Currency", message: `People there pay in ${/^euro$/i.test(label) ? "euros" : `the ${label}`}.`, fits: (other) => factsOf(other.code)?.currencies.includes(currency) === true });
    }
    add({
      family: "traffic",
      title: "On the road",
      message: `Traffic drives on the ${facts.drivingSide} there.`,
      fits: (other) => factsOf(other.code)?.drivingSide === facts.drivingSide,
    });

    // Sharp, hand-written clues.
    if (usable(facts.hook)) add({ family: "story", title: "Where it is", message: facts.hook });
    const sights = facts.landmarks.filter(usable).slice(0, 2);
    if (sights.length > 0) add({ family: "landmarks", title: "Famous sights", message: `${joinNames(sights)}.` });
    const flag = flagDescription(facts.flagNote);
    if (usable(flag)) add({ family: "flag", title: "The flag", message: flag });
  }

  // The capital, unless it shares the country's name (Mexico City, Singapore).
  if (country.capital && !leaks(country.capital, answerLeak) && !leaks(country.name, leakFor([country.capital]))) {
    add({ family: "capital", title: "Capital", message: `Its capital is ${country.capital}.` });
  }

  const sovereignty = TERRITORY_SOVEREIGNTY[country.code];
  if (sovereignty) {
    add({ family: "sovereignty", title: "Belongs to", message: sovereignty.message, fits: (other) => TERRITORY_SOVEREIGNTY[other.code]?.sovereign === sovereignty.sovereign });
  }

  return clues;
}

// --- Mode profiles ------------------------------------------------------------------------

interface ModeProfile {
  /** Families for the first hint, most fitting first. */
  readonly broad: readonly ClueFamily[];
  /** Families for the second hint, in order of preference. */
  readonly sharp: readonly ClueFamily[];
  /** The third hint: spell the name, or (where the name is the prompt) say where to look. */
  readonly last: "spelling" | "location";
}

// Border counts stay out of the first hint: the second usually names the neighbours outright.
const PLACE: readonly ClueFamily[] = ["region", "coast", "sovereignty", "latitude"];
const PEOPLE: readonly ClueFamily[] = ["language", "currency", "population", "size", "traffic"];

const MODE_PROFILES: Readonly<Record<string, ModeProfile>> = {
  // The flag is on screen: say where it is, then who it borders.
  flags: { broad: [...PLACE, ...PEOPLE], sharp: ["neighbours", "story", "nearby", "sovereignty", "landmarks", "capital"], last: "spelling" },
  // The flag fills in colour by colour, so describing it is fair game.
  "flag-colors": { broad: [...PLACE, ...PEOPLE], sharp: ["neighbours", "flag", "story", "nearby", "landmarks", "capital"], last: "spelling" },
  // The outline is on screen, but not its size or where it sits. The written description is
  // mostly about the outline, so it's left out.
  shapes: { broad: ["region", "size", "coast", "latitude", ...PEOPLE], sharp: ["neighbours", "nearby", "capital", "landmarks", "flag"], last: "spelling" },
  codes: { broad: [...PLACE, ...PEOPLE], sharp: ["neighbours", "story", "nearby", "landmarks", "capital", "flag"], last: "spelling" },
  // The capital is on screen.
  capitals: { broad: [...PLACE, ...PEOPLE], sharp: ["neighbours", "story", "nearby", "landmarks", "flag"], last: "spelling" },
  // The map shows where it is, how big it is and who it borders: only say what a map can't.
  "spot-country": { broad: ["language", "currency", "population", "traffic"], sharp: ["capital", "landmarks", "flag"], last: "spelling" },
  // The name is on screen and the player has to find it: every hint is about where to look.
  "pick-country": { broad: ["region", "coast", "latitude", "size"], sharp: ["neighbours", "nearby", "story"], last: "location" },
};

const LOCATION_CLUES: readonly ClueFamily[] = ["story", "nearby", "neighbours", "border-count", "landmarks"];

// --- Ladders ------------------------------------------------------------------------------

/** A fact at least this share of the scope has is already known from the mode or theme. */
const KNOWN_SHARE = 0.75;

function fitCount(clue: Clue, target: string, among: readonly HintScopeCountry[]): number {
  if (!clue.fits) return 1;
  return among.filter((other) => other.code === target || clue.fits!(other)).length;
}

function resolveScope(country: HintTarget, scope: readonly HintScopeCountry[] | undefined): readonly HintScopeCountry[] {
  const base = scope && scope.length >= 4 ? scope : WORLD_SCOPE;
  return base.some((other) => other.code === country.code) ? base : [...base, country];
}

function toHint(clue: Clue, level: number): Hint {
  return { title: clue.title, message: clue.message, level };
}

function isLetter(char: string): boolean {
  return /\p{L}/u.test(char);
}

/** "B _ _ _ _ _" with the letters `reveal` keeps; words are set apart by an em space. */
function spellOut(name: string, reveal: (letterIndex: number, wordLetters: number, wordIndex: number) => boolean): string {
  return name.split(/\s+/).filter(Boolean).map((word, wordIndex) => {
    const chars = [...word];
    const wordLetters = chars.filter(isLetter).length;
    let letterIndex = 0;
    // A hyphen starts a new part: Porto-Novo spells as "P _ _ _ _ - N _ _ _".
    let partStart = true;
    return chars.map((char) => {
      if (!isLetter(char)) {
        partStart = char === "-";
        return char;
      }
      const shown = reveal(letterIndex++, wordLetters, wordIndex) || (partStart && letterIndex > 1);
      partStart = false;
      return shown ? char.toUpperCase() : "_";
    }).join(" ");
  }).join(" ");
}

function lengthNote(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const letters = [...name].filter(isLetter).length;
  return words.length > 1 ? `${words.length} words, ${letters} letters` : `${letters} letters`;
}

function spellingClue(country: HintTarget, categoryId: string): Clue {
  // In Codes the code usually starts with the name's first letter, so show the last one too.
  const showLast = categoryId === "codes";
  const pattern = spellOut(country.name, (index, wordLetters) => index === 0 || (showLast && index === wordLetters - 1 && wordLetters > 3));
  return { family: "spelling", title: "The name", message: `${pattern} (${lengthNote(country.name)}).` };
}

function nameLadder(country: HintTarget, categoryId: string, scopeInput: readonly HintScopeCountry[] | undefined): readonly Hint[] {
  const profile = MODE_PROFILES[categoryId] ?? MODE_PROFILES.flags!;
  const clues = buildClues(country, categoryId);
  const scope = resolveScope(country, scopeInput);
  const total = scope.length;
  const goal = Math.max(2, Math.round(Math.sqrt(total)));
  const cluesOf = (family: ClueFamily) => clues.get(family) ?? [];

  // 1. The broad fact that cuts the scope closest to a handful, skipping what the scope implies.
  let first: Clue | undefined;
  let firstScore = Infinity;
  profile.broad.forEach((family, rank) => {
    for (const clue of cluesOf(family)) {
      const fits = fitCount(clue, country.code, scope);
      if (fits < 2 || fits >= total || fits >= total * KNOWN_SHARE) continue;
      // Earlier families are what players reach for first ("West Africa" over "5–20 million
      // people"), so each step down the list has to cut the scope noticeably better to win.
      const score = Math.abs(Math.log(fits / goal)) + rank * 0.2;
      if (score < firstScore) {
        first = clue;
        firstScore = score;
      }
    }
  });

  const sharp = profile.sharp.flatMap(cluesOf);
  const broad = profile.broad.flatMap(cluesOf);
  const ladder: Clue[] = [];
  const unused = (clue: Clue) => !ladder.includes(clue);
  if (first) ladder.push(first);

  // 2. A sharp clue that narrows what's left. Without a first clue, the scope is what's left.
  const remaining = first?.fits ? scope.filter((other) => other.code === country.code || first!.fits!(other)) : scope;
  const narrows = (clue: Clue) => !clue.fits || remaining.length <= 1 || fitCount(clue, country.code, remaining) < remaining.length;
  const fresh = (clue: Clue) => unused(clue) && clue.family !== first?.family && narrows(clue);
  const second = sharp.find(fresh)
    // No sharp clue for this one (a territory, say): the broad fact that narrows most.
    ?? broad.filter(fresh).sort((a, b) => fitCount(a, country.code, remaining) - fitCount(b, country.code, remaining))[0];
  if (second) ladder.push(second);
  while (ladder.length < TOTAL_HINTS - 1) {
    const extra = [...sharp, ...broad].find(unused);
    if (!extra) break;
    ladder.push(extra);
  }

  // 3. The spelling, or for Pick the country one more pointer to where it is.
  const third = profile.last === "location" ? [...LOCATION_CLUES.flatMap(cluesOf), ...broad].find(unused) : undefined;
  ladder.push(third ?? spellingClue(country, categoryId));
  while (ladder.length < TOTAL_HINTS) ladder.push(spellingClue(country, categoryId));
  return ladder.slice(0, TOTAL_HINTS).map(toHint);
}

// --- Capital recall -----------------------------------------------------------------------
// The country is on screen, so country facts are worthless. The ladder points to where the
// capital is inside the country, then spells it out a little at a time.

/** How far off-centre, in standard deviations of the land, before a capital is "in the north". */
const OFF_CENTRE = 0.75;

function capitalPlacement(country: HintTarget): string | null {
  const facts = factsOf(country.code);
  if (leaks(country.capital, leakFor([country.name])) || leaks(country.name, leakFor([country.capital]))) {
    return "It shares its name with the country.";
  }
  if (!facts?.capitalLatLng || !facts.mainland || facts.areaKm2 < 2_000) return null;
  const { box: [south, west, north, east], centre, spreadKm: [spreadNorthSouth, spreadEastWest] } = facts.mainland;
  const [lat, rawLng] = facts.capitalLatLng;
  const lng = rawLng < west - 1 && east > 180 ? rawLng + 360 : rawLng;
  const margin = 0.3;
  if (lat < south - margin || lat > north + margin || lng < west - margin || lng > east + margin) {
    return "It isn't on the country's largest landmass.";
  }
  // Measured against the land's spread rather than its bounding box, so a long tail (Norway's
  // far north-east) doesn't push Oslo into "the west".
  const kmPerDegree = 111.32;
  const northward = ((lat - centre[0]) * kmPerDegree) / Math.max(spreadNorthSouth, 1);
  const eastward = ((lng - centre[1]) * Math.cos((lat * Math.PI) / 180) * kmPerDegree) / Math.max(spreadEastWest, 1);
  const vertical = northward > OFF_CENTRE ? "north" : northward < -OFF_CENTRE ? "south" : "";
  const horizontal = eastward > OFF_CENTRE ? "east" : eastward < -OFF_CENTRE ? "west" : "";
  const direction = vertical && horizontal ? `${vertical}-${horizontal}` : vertical || horizontal;
  return direction ? `It's in the ${direction} of the country.` : "It's near the middle of the country.";
}

function capitalRecallLadder(country: HintTarget): readonly Hint[] {
  const capital = country.capital;
  const placement = capitalPlacement(country);
  const first: Hint = placement
    ? { title: "Where to look", message: `${placement} Its name has ${lengthNote(capital)}.`, level: 0 }
    : { title: "Capital size", message: `Its name has ${lengthNote(capital)}.`, level: 0 };
  const second: Hint = {
    title: "First letters",
    message: `${spellOut(capital, (index) => index === 0)}.`,
    level: 1,
  };
  const third: Hint = {
    title: "Half the letters",
    message: `${spellOut(capital, (index) => index % 2 === 0)}.${country.capitalAliases.length > 0 ? " Other spellings are accepted too." : ""}`,
    level: 2,
  };
  return [first, second, third];
}

// --- Entry point --------------------------------------------------------------------------

/** The whole three-step ladder for a round. Each call recomputes it, so it never drifts. */
export function createHintLadder(country: HintTarget, categoryId: string, context?: HintContext): readonly Hint[] {
  if (categoryId === "capital-recall") return capitalRecallLadder(country);
  return nameLadder(country, categoryId, context?.scope);
}

export function createHint(country: HintTarget, level: number, categoryId: string, context?: HintContext): Hint {
  const hintLevel = Math.min(Math.max(level, 0), TOTAL_HINTS - 1);
  const hint = createHintLadder(country, categoryId, context)[hintLevel]!;
  return { ...hint, level: hintLevel };
}
