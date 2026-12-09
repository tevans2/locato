/**
 * Daily scheduling. The day rolls over at 00:00 UTC for everyone, so "today's puzzle" is the same
 * everywhere. All functions take an explicit `now` so they are trivially testable.
 */

/**
 * Daily #1: the day jetto.locato.quest went live. Dates before it show #1. Don't move it now: that renumbers every
 * daily and changes which puzzle is "today" for players mid-streak.
 */
export const LAUNCH_DATE = "2026-12-08";

const DAY_MS = 86_400_000;

/** YYYY-MM-DD in UTC. */
export function utcDateKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

const dayNumberOf = (key: string): number => Math.floor(Date.parse(`${key}T00:00:00Z`) / DAY_MS);

/** 1-based daily number for a date key; days before launch map to #1 so previews work. */
export function dailyNumber(key: string): number {
  return Math.max(1, dayNumberOf(key) - dayNumberOf(LAUNCH_DATE) + 1);
}

/** Index into the shipped daily list; wraps once the list runs out (documented in the launch checklist). */
export function dailyIndex(key: string, listLength: number): number {
  return (dailyNumber(key) - 1) % listLength;
}

export function msUntilNextUtcMidnight(now: number): number {
  return (Math.floor(now / DAY_MS) + 1) * DAY_MS - now;
}

export function previousDateKey(key: string): string {
  return utcDateKey(Date.parse(`${key}T00:00:00Z`) - DAY_MS);
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
}
