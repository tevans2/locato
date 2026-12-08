import type { GameState } from "./engine/game";
import { EMPTY_STATS, type Stats } from "./engine/stats";

/**
 * Local persistence. Everything lives under one versioned key. Reads and writes never throw: in a
 * private window, with blocked storage or a full quota, Jetto keeps working for the session using
 * an in-memory copy.
 */
const KEY = "jetto.v1";
const KEEP_DAILIES = 30;

export interface Settings {
  /** Skip flight animations entirely. Reduced-motion users get this on by default. */
  readonly skipAnimations: boolean;
  readonly showRange: boolean;
  readonly seenHelp: boolean;
  /** A short vibration on landings and wrong answers (where the device supports it). */
  readonly haptics: boolean;
  /** Soft synthesised sounds. Off unless the player turns them on. */
  readonly sound: boolean;
  /** Free Flight difficulty for new routes: easy, medium or hard. */
  readonly freeLevel: FreeLevel;
}

export type FreeLevel = "e" | "m" | "h";

export interface FreeGame {
  readonly seed: string;
  readonly state: GameState;
}

export interface Persisted {
  daily: Record<string, GameState>;
  free: FreeGame | null;
  stats: Stats;
  settings: Settings;
}

const DEFAULTS = (): Persisted => ({
  daily: {},
  free: null,
  stats: EMPTY_STATS,
  settings: { skipAnimations: false, showRange: true, seenHelp: false, haptics: true, sound: false, freeLevel: "m" },
});

let memory: Persisted | null = null;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function load(): Persisted {
  if (memory) return memory;
  const base = DEFAULTS();
  try {
    const raw = storage()?.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Persisted>;
      memory = {
        daily: parsed.daily && typeof parsed.daily === "object" ? parsed.daily : base.daily,
        free: parsed.free ?? null,
        stats: { ...base.stats, ...(parsed.stats ?? {}) },
        settings: { ...base.settings, ...(parsed.settings ?? {}) },
      };
      return memory;
    }
  } catch {
    /* corrupt or blocked: start fresh */
  }
  memory = base;
  return memory;
}

export function save(update: (p: Persisted) => void): Persisted {
  const p = load();
  update(p);
  const keys = Object.keys(p.daily).sort();
  for (const old of keys.slice(0, Math.max(0, keys.length - KEEP_DAILIES))) delete p.daily[old];
  try {
    storage()?.setItem(KEY, JSON.stringify(p));
  } catch {
    /* quota or blocked: the in-memory copy still serves this session */
  }
  return p;
}

/** Test hook. */
export function resetMemory(): void {
  memory = null;
}
