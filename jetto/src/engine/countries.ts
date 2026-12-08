import data from "../data/countries.json";
import { normalizeAnswer } from "./normalize";
import type { Country } from "./types";

export const DATASET_VERSION: string = data.version;
export const COUNTRIES: readonly Country[] = data.countries as Country[];
export const COUNTRY_BY_CODE: ReadonlyMap<string, Country> = new Map(COUNTRIES.map((c) => [c.code, c]));

export function country(code: string): Country {
  const c = COUNTRY_BY_CODE.get(code);
  if (!c) throw new Error(`Unknown country code: ${code}`);
  return c;
}

// ---- answer matching ----------------------------------------------------------------------------------

interface AnswerEntry {
  readonly country: Country;
  /** The text matched (normalised). */
  readonly key: string;
  /** Lower is better: 0 primary name, 1 short alias/code, 2 long alias. */
  readonly rank: number;
}

const ENTRIES: readonly AnswerEntry[] = COUNTRIES.flatMap((c) => {
  const out: AnswerEntry[] = [{ country: c, key: normalizeAnswer(c.name), rank: 0 }];
  out.push({ country: c, key: normalizeAnswer(c.code), rank: 1 });
  for (const alias of c.aliases) {
    const key = normalizeAnswer(alias);
    if (key && key !== out[0]!.key) out.push({ country: c, key, rank: alias.length <= 6 ? 1 : 2 });
  }
  return out;
});

/** The country a typed answer names exactly (a name, alias or code), if any. */
export function exactMatch(text: string): Country | null {
  const key = normalizeAnswer(text);
  if (!key) return null;
  const hits = ENTRIES.filter((e) => e.key === key);
  const first = hits.sort((a, b) => a.rank - b.rank)[0];
  return first?.country ?? null;
}

/**
 * Autocomplete suggestions: prefix matches first (best-ranked names first), then word-prefix
 * matches ("states" finds United States), then substring matches. Diacritics and punctuation are
 * ignored. At most `limit` distinct countries.
 */
export function suggest(text: string, limit = 6): Country[] {
  const q = normalizeAnswer(text);
  if (!q) return [];
  const scored = new Map<string, { c: Country; score: number }>();
  for (const e of ENTRIES) {
    let score: number;
    if (e.key === q) score = 0;
    else if (e.key.startsWith(q)) score = 10 + e.rank;
    else if (e.key.split(" ").some((w) => w.startsWith(q))) score = 20 + e.rank;
    else if (q.length >= 3 && e.key.includes(q)) score = 30 + e.rank;
    else continue;
    // Two-letter codes are only suggested on an exact hit, so typing "ma" doesn't surface noise.
    if (e.rank === 1 && e.key.length <= 3 && score > 0 && e.key !== q) continue;
    const prev = scored.get(e.country.code);
    if (!prev || score < prev.score) scored.set(e.country.code, { c: e.country, score });
  }
  return [...scored.values()]
    .sort((a, b) => a.score - b.score || a.c.name.localeCompare(b.c.name))
    .slice(0, limit)
    .map((s) => s.c);
}
