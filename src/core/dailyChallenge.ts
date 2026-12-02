import { buildPromptSlots, getCategory, type PromptSlot } from "./categories";
import type { CountryId, CountryIndex } from "./countries";
import { fameTier, type FameTier } from "./countries/fame";
import { DAILY_THEME_ROTATION_START, dailyThemeForDate, type DailyTheme } from "./dailyThemes";
import { createSeededRandom, shuffle } from "./game";
import { MAP_TAP_LOCATIONS } from "./maptap/locations";
import { streetViewCountryRounds, streetViewRoundForReplay, type StreetViewCountryRound } from "./streetview";
import { dailyStreetViewRound } from "./streetview/dailyRotation";
import { createThemedOverlandRoute, overlandRouteBetween, type OverlandRound, type OverlandRoute } from "./overland";

export const DAILY_PROMPT_COUNTRY_COUNT = 8;
export const DAILY_MAP_TAP_ROUND_COUNT = 1;
export const DAILY_STREET_VIEW_ROUND_COUNT = 1;
export const DAILY_COUNTRY_COUNT = DAILY_PROMPT_COUNTRY_COUNT + DAILY_MAP_TAP_ROUND_COUNT + DAILY_STREET_VIEW_ROUND_COUNT;
export const DAILY_MAX_SCORE = 100;
export const DAILY_POINTS_PER_ROUND = DAILY_MAX_SCORE / DAILY_COUNTRY_COUNT;
export const DAILY_HINT_PENALTY = 3;
export const DAILY_WRONG_GUESS_PENALTY = 2;
export const DAILY_CATEGORY_IDS = ["flags", "shapes", "capitals", "pick-country", "spot-country"] as const;
export const DAILY_FORMAT = [
  { label: "Flags", rounds: "1–2", icon: "flag" },
  { label: "Capitals", rounds: "3–4", icon: "crown" },
  { label: "Country shapes", rounds: "5–6", icon: "shapes" },
  { label: "Country location", rounds: "7", icon: "map-pin" },
  { label: "Overland", rounds: "8", icon: "route" },
  { label: "Map Tap", rounds: "9", icon: "globe" },
  { label: "Street View", rounds: "10", icon: "binoculars" },
] as const;
/** The order of dailies started before round 8 became an Overland route. */
export const DAILY_FORMAT_WITHOUT_OVERLAND = [
  ...DAILY_FORMAT.slice(0, 3),
  { label: "Country locations", rounds: "7–8", icon: "map-pin" },
  ...DAILY_FORMAT.slice(5),
] as const;

export interface DailyRoundResult {
  readonly categoryId: string;
  readonly countryCode?: string;
  readonly targetId?: string;
  readonly points: number;
  readonly hintsUsed: number;
  readonly wrongGuesses: number;
  readonly missed: boolean;
  readonly distanceKm?: number;
}

/** Validate persisted and API review details with the same bounded schema. */
export function parseDailyRoundResults(value: unknown): readonly DailyRoundResult[] | null {
  if (!Array.isArray(value) || value.length > DAILY_COUNTRY_COUNT) return null;
  const results: DailyRoundResult[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const r = item as DailyRoundResult;
    if (![...DAILY_CATEGORY_IDS, "map-tap", "streetview-country", "overland"].includes(r.categoryId) ||
      !Number.isInteger(r.points) || r.points < 0 || r.points > DAILY_POINTS_PER_ROUND ||
      !Number.isInteger(r.hintsUsed) || r.hintsUsed < 0 || r.hintsUsed > 1000 ||
      !Number.isInteger(r.wrongGuesses) || r.wrongGuesses < 0 || r.wrongGuesses > 1_000_000 ||
      typeof r.missed !== "boolean" || (r.missed && r.points !== 0)) return null;
    if (r.categoryId === "overland") {
      const [start, end] = typeof r.targetId === "string" && /^[A-Z]{2}-[A-Z]{2}$/.test(r.targetId) ? r.targetId.split("-") : [];
      if (!start || !end || !overlandRouteBetween(start, end)) return null;
      results.push({ categoryId: r.categoryId, targetId: r.targetId!, points: r.points, hintsUsed: r.hintsUsed, wrongGuesses: r.wrongGuesses, missed: r.missed });
      continue;
    }
    if (r.categoryId === "map-tap") {
      if (typeof r.targetId !== "string" || !MAP_TAP_LOCATIONS.some((location) => location.id === r.targetId) ||
        (r.distanceKm !== undefined && (!Number.isFinite(r.distanceKm) || r.distanceKm < 0 || r.distanceKm > 21_000))) return null;
    } else if (typeof r.countryCode !== "string" || !/^[A-Z]{2}$/.test(r.countryCode)) return null;
    if (r.categoryId === "streetview-country" && r.targetId !== undefined &&
      (typeof r.targetId !== "string" || r.targetId.length > 80 || !streetViewRoundForReplay(r.countryCode!, r.targetId))) return null;
    results.push({ categoryId: r.categoryId, points: r.points, hintsUsed: r.hintsUsed, wrongGuesses: r.wrongGuesses, missed: r.missed,
      ...(r.categoryId === "map-tap" ? { targetId: r.targetId!, ...(r.distanceKm !== undefined ? { distanceKm: r.distanceKm } : {}) } : { countryCode: r.countryCode!, ...(r.categoryId === "streetview-country" && r.targetId ? { targetId: r.targetId } : {}) }) });
  }
  return results;
}

export type DailyRoundMark = "correct" | "hint" | "miss";

export interface DailyChallenge {
  readonly date: string;
  readonly seed: string;
  readonly categoryIds: readonly string[];
  readonly countryIds: readonly CountryId[];
  readonly mapTapTargetId: string;
  readonly streetViewCountryCode: string;
  readonly streetViewRound?: StreetViewCountryRound;
  readonly streetViewRotation?: true;
  readonly promptSlots?: readonly PromptSlot[];
  readonly theme?: DailyTheme;
  /** Round 8: link two of the theme's countries by land. Absent on dailies started before it. */
  readonly overlandRoute?: OverlandRoute;
  readonly challengeVersion?: 2;
  readonly themeScoped?: true;
}

export function getLocalDailyDate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function createLegacyDailyChallenge(index: CountryIndex, date: string): DailyChallenge {
  const seed = `daily:${date}`;
  const eligibleCountryIds = buildPromptSlots(index, DAILY_CATEGORY_IDS, seed).map((slot) => slot.countryId);
  const countryIds = shuffle(eligibleCountryIds, createSeededRandom(`${seed}:countries`)).slice(0, DAILY_PROMPT_COUNTRY_COUNT);
  const mapTapTargetId = shuffle(MAP_TAP_LOCATIONS, createSeededRandom(`${seed}:maptap`))[0]?.id ?? "";
  const eligibleStreetViewRounds = streetViewCountryRounds.filter((round) => index.byCode.has(round.countryCode));
  const streetViewSource = eligibleStreetViewRounds.length > 0 ? eligibleStreetViewRounds : streetViewCountryRounds;
  const streetRound = shuffle(streetViewSource, createSeededRandom(`${seed}:streetview`))[0];

  return {
    date,
    seed,
    categoryIds: DAILY_CATEGORY_IDS,
    countryIds,
    mapTapTargetId,
    streetViewCountryCode: streetRound?.countryCode ?? "",
    ...(streetRound ? { streetViewRound: streetRound } : {}),
  };
}

export function createDailyChallenge(index: CountryIndex, date = getLocalDailyDate(), options: { readonly legacyStreetView?: boolean } = {}): DailyChallenge {
  const rotation = options.legacyStreetView ? undefined : dailyStreetViewRound(date);
  return buildThemedDailyChallenge(index, date, true, `daily:${date}`, true, rotation);
}

/** Preserve the questions of attempts started before every round followed its theme. */
export function createMixedThemeDailyChallenge(index: CountryIndex, date: string): DailyChallenge {
  return buildThemedDailyChallenge(index, date, false);
}

/** Preserve the questions of themed attempts started before round 8 became an Overland route. */
export function createDailyChallengeWithoutOverland(index: CountryIndex, date: string): DailyChallenge {
  return buildThemedDailyChallenge(index, date, true);
}

/** Server callers supply a private seed; the public date must not reveal the ranked queue. */
export function createServerDailyChallenge(index: CountryIndex, date: string, seed: string, streetViewSeed?: string): DailyChallenge {
  return buildThemedDailyChallenge(index, date, true, seed, false, dailyStreetViewRound(date, streetViewSeed ?? seed));
}

function buildThemedDailyChallenge(index: CountryIndex, date: string, themeScoped: boolean, seed = `daily:${date}`, withOverland = false, rotation?: StreetViewCountryRound): DailyChallenge {
  const theme = dailyThemeForDate(date);
  // With an Overland round 8, the prompt stage keeps the first seven rounds.
  const categories = ["flags", "flags", "capitals", "capitals", "shapes", "shapes", "pick-country", "spot-country"].slice(0, withOverland ? 7 : 8);
  const tiers: readonly FameTier[] = [1, 1, 2, 2, 1, 3, 2, 3];
  const used = new Set<CountryId>();
  const candidates = shuffle(index.countries.filter((country) => !country.allowedCategoryIds &&
    (!themeScoped || theme.countryCodes.includes(country.code))), createSeededRandom(`${seed}:balanced`));
  const promptSlots: PromptSlot[] = [];
  categories.forEach((categoryId, position) => {
    const eligible = candidates.filter((country) => !used.has(country.id) && getCategory(categoryId)?.eligible(country));
    const tier = eligible.filter((country) => fameTier(country.code) === tiers[position]);
    const themed = !themeScoped && position % 2 === 0;
    const country = (themed ? tier.find((country) => theme.countryCodes.includes(country.code)) : undefined) ?? tier[0] ?? eligible[0];
    if (country) {
      used.add(country.id);
      promptSlots.push({ countryId: country.id, categoryId });
    }
  });
  const themedLocations = MAP_TAP_LOCATIONS.filter((location) => theme.mapTapTargetIds.includes(location.id));
  const approachableLocations = themedLocations.filter((location) => location.difficulty !== "hard");
  const mapTapTargetId = shuffle(approachableLocations.length ? approachableLocations : themedLocations, createSeededRandom(`${seed}:maptap`))[0]?.id ?? MAP_TAP_LOCATIONS[0]!.id;
  const streetRounds = streetViewCountryRounds.filter((round) => index.byCode.has(round.countryCode));
  const themedStreetRounds = streetRounds.filter((round) => theme.countryCodes.includes(round.countryCode));
  const mediumStreetRounds = themedStreetRounds.filter((round) => fameTier(round.countryCode) === 2);
  const streetSource = mediumStreetRounds.length ? mediumStreetRounds : themedStreetRounds.length ? themedStreetRounds
    : themeScoped ? streetViewCountryRounds.filter((round) => theme.countryCodes.includes(round.countryCode))
    : streetRounds.length ? streetRounds : streetViewCountryRounds;
  const useRotation = rotation !== undefined && index.byCode.has(rotation.countryCode);
  const streetRound = useRotation ? rotation : shuffle(streetSource, createSeededRandom(`${seed}:streetview`))[0];
  const streetViewCountryCode = streetRound?.countryCode ?? "";
  return { date, seed, categoryIds: DAILY_CATEGORY_IDS, countryIds: promptSlots.map((slot) => slot.countryId), promptSlots, theme, challengeVersion: 2,
    ...(themeScoped ? { themeScoped: true } : {}), mapTapTargetId, streetViewCountryCode, ...(streetRound ? { streetViewRound: streetRound } : {}),
    ...(useRotation ? { streetViewRotation: true } : {}),
    ...(withOverland ? { overlandRoute: createThemedOverlandRoute(theme.countryCodes, seed, date >= DAILY_THEME_ROTATION_START) } : {}) };
}

export function formatDailyTime(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function scoreDailyRound(hintsUsed: number, missed = false, wrongGuesses = 0): number {
  if (missed) return 0;
  const penalty = Math.max(0, hintsUsed) * DAILY_HINT_PENALTY + Math.max(0, wrongGuesses) * DAILY_WRONG_GUESS_PENALTY;
  return Math.max(0, Math.round(DAILY_POINTS_PER_ROUND - penalty));
}

/**
 * A finished Overland round as a daily round. Every guess beyond the shortest route's length
 * counts as a wrong guess and hints cost as usual, so the server's standard check applies.
 */
export function scoreDailyOverlandRound(round: OverlandRound): DailyRoundResult {
  const missed = round.status !== "solved";
  const wrongGuesses = Math.max(0, round.guesses.length - round.route.minimum);
  return { categoryId: "overland", targetId: `${round.route.start}-${round.route.end}`, points: scoreDailyRound(round.hintsUsed, missed, wrongGuesses), hintsUsed: round.hintsUsed, wrongGuesses, missed };
}

/** The daily mark for a scored round: full points, points lost, or none. */
export function dailyRoundMark(round: DailyRoundResult): DailyRoundMark {
  return round.missed ? "miss" : round.hintsUsed > 0 || round.wrongGuesses > 0 ? "hint" : "correct";
}

export function scoreDailyMapTapRound(score: number, maxScore: number): number {
  if (!Number.isFinite(score) || !Number.isFinite(maxScore) || maxScore <= 0) return 0;
  return Math.max(0, Math.min(DAILY_POINTS_PER_ROUND, Math.round((score / maxScore) * DAILY_POINTS_PER_ROUND)));
}

export function createDailyShareText(date: string, score: number, timeMs: number, marks: readonly DailyRoundMark[]): string {
  const grid = marks.map((mark) => (mark === "correct" ? "🟩" : mark === "hint" ? "🟨" : "🟥")).join("");

  return `Locato Daily ${date}
Score: ${score}/${DAILY_MAX_SCORE}
Time: ${formatDailyTime(timeMs)}
${grid}`;
}

/** "Tuesday 21 October" / "Tue 21 Oct" for a daily's YYYY-MM-DD date. */
export function formatDailyDate(date: string, style: "long" | "short" = "long"): string {
  const parsed = new Date(`${date}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString("en-GB", style === "long" ? { weekday: "long", day: "numeric", month: "long" } : { weekday: "short", day: "numeric", month: "short" });
}
