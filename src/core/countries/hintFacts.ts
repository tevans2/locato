// The slice of a country profile that hints draw on, kept small enough to ship with the game
// screens. The full profile data (profiles.data.ts + profiles.curated.ts) is ~250 KB and stays
// lazy; scripts/generate-hint-facts.mjs runs deriveHintFacts over it and commits the result as
// hintFacts.data.ts.
//
// This file must keep type-only imports: the generator loads it straight into Node.
import type { CuratedCountryProfile, DrivingSide, GeneratedCountryProfile } from "./profiles.types";

export interface HintFacts {
  /** Region phrase that reads after "It's in", e.g. "West Africa", "the Caribbean". */
  readonly region: string;
  readonly landlocked: boolean;
  readonly areaKm2: number;
  /** Country centroid, [lat, lng]. */
  readonly latlng: readonly [number, number];
  /** Primary capital, [lat, lng]. */
  readonly capitalLatLng: readonly [number, number] | null;
  /** The country's largest landmass, from the world map outline. */
  readonly mainland: Mainland | null;
  readonly languages: readonly string[];
  readonly currencies: readonly string[];
  readonly demonym: string;
  readonly drivingSide: DrivingSide;
  /** One-line description of where and what the country is. */
  readonly hook: string;
  /** What the flag looks like. */
  readonly flagNote: string;
  readonly landmarks: readonly string[];
}

export interface Mainland {
  /** Bounding box, [south, west, north, east]. East passes 180 when it crosses the antimeridian. */
  readonly box: readonly [number, number, number, number];
  /** Centre of area, [lat, lng]. */
  readonly centre: readonly [number, number];
  /** Standard deviation of the land around the centre, in km: [north–south, east–west]. */
  readonly spreadKm: readonly [number, number];
}

// The dataset's UN subregions, reworded as players say them. Micronesia is a country as well as
// a region, so the region gets a name that can't be mistaken for the answer.
const REGION_LABELS: Readonly<Record<string, string>> = {
  "Western Africa": "West Africa",
  "Eastern Africa": "East Africa",
  "Middle Africa": "Central Africa",
  "Northern Africa": "North Africa",
  "Southern Africa": "southern Africa",
  "Western Asia": "Western Asia",
  "Southern Asia": "South Asia",
  "South-Eastern Asia": "Southeast Asia",
  "Eastern Asia": "East Asia",
  "Central Asia": "Central Asia",
  Caribbean: "the Caribbean",
  "Central America": "Central America",
  "South America": "South America",
  "North America": "northern North America",
  "Northern Europe": "Northern Europe",
  "Southern Europe": "Southern Europe",
  "Southeast Europe": "Southeast Europe",
  "Western Europe": "Western Europe",
  "Central Europe": "Central Europe",
  "Eastern Europe": "Eastern Europe",
  "Australia and New Zealand": "Australasia",
  Melanesia: "Melanesia, in the southwest Pacific",
  Micronesia: "the islands of the northwest Pacific",
  Polynesia: "Polynesia, in the central Pacific",
};

export function hintRegionLabel(subregion: string): string {
  return REGION_LABELS[subregion] ?? subregion;
}

export function deriveHintFacts(generated: GeneratedCountryProfile, curated: CuratedCountryProfile, mainland: HintFacts["mainland"]): HintFacts {
  return {
    region: hintRegionLabel(generated.subregion),
    landlocked: generated.landlocked,
    areaKm2: generated.areaKm2,
    latlng: generated.latlng,
    capitalLatLng: generated.capitalLatLng,
    mainland,
    languages: generated.languages,
    currencies: generated.currencies.map((currency) => currency.name),
    demonym: generated.demonym,
    drivingSide: curated.drivingSide,
    hook: curated.hook,
    flagNote: curated.flagNote,
    landmarks: curated.landmarks,
  };
}
