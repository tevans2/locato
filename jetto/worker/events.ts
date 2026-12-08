// Validates a batch from the game's analytics client (src/analytics.ts) into rows for D1. Anyone can post
// here, so everything is bounded: known event names only, a well-formed visitor id, a few short primitive
// properties per event, and at most MAX_EVENTS per request. Bad batches are refused whole.
import { EVENT_NAMES, type EventName } from "../src/analyticsEvents";

export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_EVENTS = 100;
const MAX_PROPS = 24;
const MAX_STRING = 120;
const KNOWN = new Set<string>(EVENT_NAMES);

export interface EventRow {
  readonly receivedAt: number;
  /** UTC date the collector received it (YYYY-MM-DD): the day every report buckets by. */
  readonly day: string;
  readonly clientTs: number | null;
  readonly visitor: string;
  readonly name: EventName;
  readonly mode: string | null;
  readonly puzzle: string | null;
  readonly device: string | null;
  /** utm_source, else "ref=<ref>" (shared results carry ref=share), else null (direct). */
  readonly source: string | null;
  readonly props: string;
}

export type ParseResult = { ok: true; visitor: string; rows: EventRow[] } | { ok: false; error: string };

type Prop = string | number | boolean | null;

function cleanProps(raw: unknown): Record<string, Prop> | null {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, Prop> = {};
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > MAX_PROPS) return null;
  for (const [k, v] of entries) {
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(k)) return null;
    if (typeof v === "string") out[k] = v.slice(0, MAX_STRING);
    else if (typeof v === "number") {
      if (!Number.isFinite(v)) return null;
      out[k] = v;
    } else if (typeof v === "boolean" || v === null) out[k] = v;
    else return null;
  }
  return out;
}

const str = (v: Prop | undefined): string | null => (typeof v === "string" && v ? v : null);

function modeOf(name: EventName, props: Record<string, Prop>): string | null {
  const m = str(props.mode);
  if (m) return m;
  if (name === "daily_game_started" || name === "daily_game_resumed") return "daily";
  if (name === "practice_game_started" || name === "practice_replayed") return "free";
  return null;
}

export function parseBatch(body: string, now: number): ParseResult {
  if (body.length > MAX_BODY_BYTES) return { ok: false, error: "Batch too large." };
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return { ok: false, error: "Not JSON." };
  }
  if (!data || typeof data !== "object") return { ok: false, error: "Expected an object." };
  const { visitor, game, events } = data as { visitor?: unknown; game?: unknown; events?: unknown };
  if (game !== "jetto") return { ok: false, error: "Unknown game." };
  if (typeof visitor !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(visitor)) return { ok: false, error: "Bad visitor id." };
  if (!Array.isArray(events) || events.length === 0 || events.length > MAX_EVENTS) return { ok: false, error: "Bad events list." };

  const day = new Date(now).toISOString().slice(0, 10);
  const rows: EventRow[] = [];
  for (const e of events as unknown[]) {
    if (!e || typeof e !== "object") return { ok: false, error: "Bad event." };
    const { name, ts, props: rawProps } = e as { name?: unknown; ts?: unknown; props?: unknown };
    if (typeof name !== "string" || !KNOWN.has(name)) return { ok: false, error: "Unknown event." };
    const props = cleanProps(rawProps);
    if (!props) return { ok: false, error: "Bad event properties." };
    const ev = name as EventName;
    rows.push({
      receivedAt: now,
      day,
      clientTs: typeof ts === "number" && Number.isFinite(ts) ? Math.round(ts) : null,
      visitor,
      name: ev,
      mode: modeOf(ev, props),
      puzzle: str(props.puzzle),
      device: str(props.device),
      source: str(props.utm_source) ?? (str(props.ref) ? `ref=${str(props.ref)}` : null),
      props: JSON.stringify(props),
    });
  }
  return { ok: true, visitor, rows };
}
