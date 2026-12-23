import { currentTheme } from "../theme";

/** The map's own colours, once per theme. Land stays light in both, so answers read the same. */
export interface MapPalette {
  readonly water: string;
  readonly land: string;
  /** Land that isn't one of the 196. */
  readonly otherLand: string;
  readonly border: string;
  readonly dot: string;
  /** A country under the pointer. */
  readonly held: string;
}

const LIGHT: MapPalette = { water: "#b5dcea", land: "#fbf8f0", otherLand: "#f1eee4", border: "#cbc3b1", dot: "#a0967f", held: "#ebe1c8" };
const DARK: MapPalette = { water: "#1f4a59", land: "#d9d5c8", otherLand: "#c6c2b5", border: "#a39c8b", dot: "#8d8470", held: "#efe9d6" };

export function mapPalette(): MapPalette {
  return currentTheme() === "dark" ? DARK : LIGHT;
}

/**
 * What a filled country means, on every map: green is right, light green partly right, coral wrong,
 * yellow the one being asked about.
 */
export const MAP_COLOURS = {
  right: "#0f9568",
  part: "#7ccf9f",
  nearMiss: "#f7a68f",
  miss: "#f0604a",
  ask: "#ffc02e",
  askSoft: "#ffdf94",
  ink: "#0d2b33",
} as const;

/** How well a country is known, from its `data-mastery`. */
export const MASTERY_COLOURS: Readonly<Record<string, string>> = { learning: "#c4e8d2", familiar: MAP_COLOURS.part, mastered: MAP_COLOURS.right };

/** How close a guess is, from boiling to cold. */
export const HEAT_COLOURS = { hot: "#d3321d", warm: "#f0704a", mild: "#ffb84d", cold: "#6f93c4" } as const;

/** An answered country's colour, by the share of its points that were won. */
export function earnedColour(points: number, most: number): string {
  if (points <= 0) return MAP_COLOURS.miss;
  return points >= most ? MAP_COLOURS.right : MAP_COLOURS.part;
}

type Rgb = readonly [number, number, number];

function toRgb(hex: string): Rgb {
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
}

export function mixColours(from: string, to: string, amount: number): string {
  const a = toRgb(from);
  const b = toRgb(to);
  return `#${a.map((value, i) => Math.round(value + (b[i]! - value) * amount).toString(16).padStart(2, "0")).join("")}`;
}

export function isDarkColour(hex: string): boolean {
  const [r, g, b] = toRgb(hex).map((value) => (value / 255) ** 2.2) as unknown as Rgb;
  return 0.21 * r + 0.72 * g + 0.07 * b < 0.25;
}
