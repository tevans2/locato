import { previousDateKey } from "./daily";
import type { GameMode } from "./game";
import type { Summary } from "./scoring";

export interface Stats {
  readonly dailyPlayed: number;
  readonly dailyWon: number;
  /** Consecutive UTC days on which the daily was completed (won or lost). */
  readonly streak: number;
  readonly bestStreak: number;
  readonly lastDailyDate: string | null;
  readonly freePlayed: number;
  readonly freeWon: number;
  /** Personal bests across winning runs. */
  readonly bestFlights: number | null;
  readonly bestEfficiency: number | null;
  /** Count of each grade earned. */
  readonly grades: Readonly<Record<string, number>>;
}

export const EMPTY_STATS: Stats = {
  dailyPlayed: 0,
  dailyWon: 0,
  streak: 0,
  bestStreak: 0,
  lastDailyDate: null,
  freePlayed: 0,
  freeWon: 0,
  bestFlights: null,
  bestEfficiency: null,
  grades: {},
};

/** Fold a finished game into the stats. `dateKey` is the UTC date of the daily (ignored for free play). */
export function recordResult(stats: Stats, mode: GameMode, dateKey: string, summary: Summary): Stats {
  let next: Stats = { ...stats };
  if (summary.won) {
    next = {
      ...next,
      bestFlights: stats.bestFlights === null ? summary.flights : Math.min(stats.bestFlights, summary.flights),
      bestEfficiency: summary.efficiency === null ? stats.bestEfficiency : Math.max(stats.bestEfficiency ?? 0, summary.efficiency),
      grades: summary.grade ? { ...stats.grades, [summary.grade]: (stats.grades[summary.grade] ?? 0) + 1 } : stats.grades,
    };
  }
  if (mode === "free") {
    return { ...next, freePlayed: stats.freePlayed + 1, freeWon: stats.freeWon + (summary.won ? 1 : 0) };
  }
  if (stats.lastDailyDate === dateKey) return next; // the day is already counted
  const continues = stats.lastDailyDate === previousDateKey(dateKey);
  const streak = continues ? stats.streak + 1 : 1;
  return {
    ...next,
    dailyPlayed: stats.dailyPlayed + 1,
    dailyWon: stats.dailyWon + (summary.won ? 1 : 0),
    streak,
    bestStreak: Math.max(stats.bestStreak, streak),
    lastDailyDate: dateKey,
  };
}

/** The streak to show today: it lapses if yesterday's daily was missed. */
export function activeStreak(stats: Stats, todayKey: string): number {
  if (stats.lastDailyDate === todayKey || stats.lastDailyDate === previousDateKey(todayKey)) return stats.streak;
  return 0;
}
