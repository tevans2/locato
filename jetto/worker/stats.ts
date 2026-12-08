// The admin report: every number on /admin, from one D1 round trip. Definitions follow the README's
// metric table (a "visitor" is a distinct random id from the browser; days are UTC, by when the event arrived).
import type { D1Database } from "./db";
import type { EventRow } from "./events";

/** Events that mean "this visitor played", whether they started, resumed or replayed a game. */
const PLAY = `'daily_game_started','daily_game_resumed','practice_game_started','practice_replayed'`;
const WON = `json_extract(props, '$.won')`;
const done = (expr: string) => `CASE WHEN name = 'game_completed' THEN ${expr} END`;

export interface DayRow {
  day: string;
  visitors: number;
  newVisitors: number;
  players: number;
  gamesCompleted: number;
  wins: number;
  sharers: number;
}
export interface PuzzleRow {
  puzzle: string;
  starters: number;
  games: number;
  wins: number;
  captains: number;
  avgWinFlights: number | null;
  avgHolds: number | null;
  avgHints: number | null;
  avgWrong: number | null;
  avgDurationS: number | null;
}
export interface FreeRow {
  level: string;
  games: number;
  wins: number;
  avgFlights: number | null;
}
export interface SourceRow {
  source: string;
  visitors: number;
  players: number;
  completers: number;
}
export interface CohortRow {
  cohort: string;
  size: number;
  /** Visitors seen again the next day / 7 days later; null until that day is over. */
  d1: number | null;
  d7: number | null;
}
export interface Report {
  generatedAt: number;
  from: string;
  to: string;
  days: number;
  /** When the newest event arrived (any day), so a dead collector is obvious. */
  lastEventAt: number | null;
  totals: {
    visitors: number;
    newVisitors: number;
    players: number;
    completers: number;
    gamesCompleted: number;
    wins: number;
    sharers: number;
    replayers: number;
    medianDurationS: number | null;
  };
  daily: DayRow[];
  puzzles: PuzzleRow[];
  free: FreeRow[];
  sources: SourceRow[];
  devices: { device: string; visitors: number }[];
  retention: CohortRow[];
  events: { name: string; count: number }[];
}

const DAY_MS = 86_400_000;
export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, n: number): string => utcDay(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);

const n = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0) || 0);
const maybe = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export async function buildReport(db: D1Database, days: number, now = Date.now()): Promise<Report> {
  const to = utcDay(now);
  const from = addDays(to, -(days - 1));
  const q = (sql: string) => db.prepare(sql).bind(from);
  const durationExpr = `json_extract(props, '$.duration_s')`;

  const [last, totals, newVisitors, replayers, median, daily, puzzles, free, sources, devices, retention, events] = await db.batch([
    db.prepare(`SELECT received_at AS at FROM events ORDER BY id DESC LIMIT 1`),
    q(`SELECT COUNT(DISTINCT visitor) AS visitors,
         COUNT(DISTINCT CASE WHEN name IN (${PLAY}) THEN visitor END) AS players,
         COUNT(DISTINCT CASE WHEN name = 'game_completed' THEN visitor END) AS completers,
         SUM(CASE WHEN name = 'game_completed' THEN 1 ELSE 0 END) AS gamesCompleted,
         SUM(CASE WHEN name = 'game_won' THEN 1 ELSE 0 END) AS wins,
         COUNT(DISTINCT CASE WHEN name = 'result_shared' THEN visitor END) AS sharers
       FROM events WHERE day >= ?1`),
    q(`SELECT COUNT(*) AS c FROM visitors WHERE first_day >= ?1`),
    // Played again voluntarily: a Free Flight start after that visitor had already finished a game.
    q(`SELECT COUNT(DISTINCT p.visitor) AS c FROM events p
       WHERE p.day >= ?1 AND p.name IN ('practice_game_started', 'practice_replayed')
         AND EXISTS (SELECT 1 FROM events c WHERE c.visitor = p.visitor AND c.name = 'game_completed' AND c.id < p.id)`),
    q(`SELECT ${durationExpr} AS d FROM events WHERE day >= ?1 AND name = 'game_completed' AND ${durationExpr} IS NOT NULL
       ORDER BY d LIMIT 1 OFFSET (SELECT COUNT(*) / 2 FROM events WHERE day >= ?1 AND name = 'game_completed' AND ${durationExpr} IS NOT NULL)`),
    q(`SELECT e.day AS day,
         COUNT(DISTINCT e.visitor) AS visitors,
         COUNT(DISTINCT CASE WHEN v.first_day = e.day THEN e.visitor END) AS newVisitors,
         COUNT(DISTINCT CASE WHEN e.name IN (${PLAY}) THEN e.visitor END) AS players,
         SUM(CASE WHEN e.name = 'game_completed' THEN 1 ELSE 0 END) AS gamesCompleted,
         SUM(CASE WHEN e.name = 'game_won' THEN 1 ELSE 0 END) AS wins,
         COUNT(DISTINCT CASE WHEN e.name = 'result_shared' THEN e.visitor END) AS sharers
       FROM events e LEFT JOIN visitors v ON v.visitor = e.visitor
       WHERE e.day >= ?1 GROUP BY e.day ORDER BY e.day`),
    q(`SELECT puzzle,
         COUNT(DISTINCT CASE WHEN name = 'daily_game_started' THEN visitor END) AS starters,
         SUM(CASE WHEN name = 'game_completed' THEN 1 ELSE 0 END) AS games,
         SUM(CASE WHEN name = 'game_completed' AND ${WON} THEN 1 ELSE 0 END) AS wins,
         SUM(CASE WHEN name = 'game_completed' AND json_extract(props, '$.grade') = 'Captain' THEN 1 ELSE 0 END) AS captains,
         AVG(CASE WHEN name = 'game_completed' AND ${WON} THEN json_extract(props, '$.flights') END) AS avgWinFlights,
         AVG(${done(`json_extract(props, '$.holds')`)}) AS avgHolds,
         AVG(${done(`json_extract(props, '$.hints')`)}) AS avgHints,
         AVG(${done(`json_extract(props, '$.wrong')`)}) AS avgWrong,
         AVG(${done(durationExpr)}) AS avgDurationS
       FROM events
       WHERE day >= ?1 AND mode = 'daily' AND puzzle IS NOT NULL AND name IN ('daily_game_started', 'game_completed')
       GROUP BY puzzle ORDER BY puzzle DESC LIMIT 60`),
    q(`SELECT CASE WHEN substr(puzzle, 1, 2) IN ('e-', 'm-', 'h-') THEN substr(puzzle, 1, 1) ELSE 'any' END AS level,
         COUNT(*) AS games,
         SUM(CASE WHEN ${WON} THEN 1 ELSE 0 END) AS wins,
         AVG(json_extract(props, '$.flights')) AS avgFlights
       FROM events WHERE day >= ?1 AND name = 'game_completed' AND mode = 'free' GROUP BY level`),
    q(`SELECT COALESCE(source, '') AS source,
         COUNT(DISTINCT visitor) AS visitors,
         COUNT(DISTINCT CASE WHEN name IN (${PLAY}) THEN visitor END) AS players,
         COUNT(DISTINCT CASE WHEN name = 'game_completed' THEN visitor END) AS completers
       FROM events WHERE day >= ?1 GROUP BY 1 ORDER BY visitors DESC LIMIT 15`),
    q(`SELECT COALESCE(device, '') AS device, COUNT(DISTINCT visitor) AS visitors FROM events WHERE day >= ?1 GROUP BY 1 ORDER BY visitors DESC`),
    q(`SELECT v.first_day AS cohort, COUNT(*) AS size,
         SUM(EXISTS (SELECT 1 FROM events e WHERE e.visitor = v.visitor AND e.day = date(v.first_day, '+1 day'))) AS d1,
         SUM(EXISTS (SELECT 1 FROM events e WHERE e.visitor = v.visitor AND e.day = date(v.first_day, '+7 day'))) AS d7
       FROM visitors v WHERE v.first_day >= ?1 GROUP BY v.first_day ORDER BY v.first_day`),
    q(`SELECT name, COUNT(*) AS count FROM events WHERE day >= ?1 GROUP BY name ORDER BY count DESC`),
  ]);

  const t = totals!.results[0] ?? {};
  const byDay = new Map(daily!.results.map((r) => [String(r.day), r]));
  const series: DayRow[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = byDay.get(d) ?? {};
    series.push({ day: d, visitors: n(r.visitors), newVisitors: n(r.newVisitors), players: n(r.players), gamesCompleted: n(r.gamesCompleted), wins: n(r.wins), sharers: n(r.sharers) });
  }

  return {
    generatedAt: now,
    from,
    to,
    days,
    lastEventAt: maybe(last!.results[0]?.at),
    totals: {
      visitors: n(t.visitors),
      newVisitors: n(newVisitors!.results[0]?.c),
      players: n(t.players),
      completers: n(t.completers),
      gamesCompleted: n(t.gamesCompleted),
      wins: n(t.wins),
      sharers: n(t.sharers),
      replayers: n(replayers!.results[0]?.c),
      medianDurationS: maybe(median!.results[0]?.d),
    },
    daily: series,
    puzzles: puzzles!.results.map((r) => ({
      puzzle: String(r.puzzle),
      starters: n(r.starters),
      games: n(r.games),
      wins: n(r.wins),
      captains: n(r.captains),
      avgWinFlights: maybe(r.avgWinFlights),
      avgHolds: maybe(r.avgHolds),
      avgHints: maybe(r.avgHints),
      avgWrong: maybe(r.avgWrong),
      avgDurationS: maybe(r.avgDurationS),
    })),
    free: free!.results.map((r) => ({ level: String(r.level), games: n(r.games), wins: n(r.wins), avgFlights: maybe(r.avgFlights) })),
    sources: sources!.results.map((r) => ({ source: String(r.source), visitors: n(r.visitors), players: n(r.players), completers: n(r.completers) })),
    devices: devices!.results.map((r) => ({ device: String(r.device), visitors: n(r.visitors) })),
    retention: retention!.results.map((r) => {
      const cohort = String(r.cohort);
      return { cohort, size: n(r.size), d1: addDays(cohort, 1) < to ? n(r.d1) : null, d7: addDays(cohort, 7) < to ? n(r.d7) : null };
    }),
    events: events!.results.map((r) => ({ name: String(r.name), count: n(r.count) })),
  };
}

/** Statements that store one validated batch (worker/events.ts) and note any first-time visitor. */
export function insertStatements(db: D1Database, rows: readonly EventRow[]) {
  const first = rows[0]!;
  return [
    db.prepare(`INSERT OR IGNORE INTO visitors (visitor, first_day, first_seen, source, device) VALUES (?1, ?2, ?3, ?4, ?5)`).bind(first.visitor, first.day, first.receivedAt, first.source, first.device),
    ...rows.map((r) =>
      db
        .prepare(`INSERT INTO events (received_at, day, client_ts, visitor, name, mode, puzzle, device, source, props) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`)
        .bind(r.receivedAt, r.day, r.clientTs, r.visitor, r.name, r.mode, r.puzzle, r.device, r.source, r.props),
    ),
  ];
}
