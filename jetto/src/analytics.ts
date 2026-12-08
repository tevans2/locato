/**
 * Privacy-conscious product analytics. No accounts, no cookies, no IP storage on our side: a random
 * pseudonymous visitor id lives in localStorage, events carry only non-personal properties, and the
 * whole thing is a no-op when the visitor has opted out or Do Not Track is on.
 *
 * Events are batched and sent with sendBeacon to VITE_JETTO_ANALYTICS_URL (a small collector endpoint, to be
 * provisioned: see docs in the README). With no endpoint configured nothing leaves the browser.
 * Run `localStorage.setItem("jetto.debug", "1")` to log events to the console.
 */
export type EventName =
  | "game_page_view"
  | "daily_game_started"
  | "practice_game_started"
  | "flight_attempted"
  | "flight_completed"
  | "invalid_answer_submitted"
  | "flight_out_of_range"
  | "game_completed"
  | "game_won"
  | "game_lost"
  | "result_shared"
  | "practice_replayed"
  | "daily_game_resumed"
  | "best_route_revealed"
  | "hint_used"
  | "map_country_picked"
  | "flight_held"
  | "locato_cross_promotion_clicked";

type Props = Record<string, string | number | boolean | null>;

const ENDPOINT: string | undefined = (import.meta.env?.VITE_JETTO_ANALYTICS_URL as string | undefined) || undefined;
const ID_KEY = "jetto.vid";
const UTM_KEY = "jetto.utm";
const OPT_OUT_KEY = "jetto.analytics.optout";

const queue: { name: EventName; ts: number; props: Props }[] = [];
let flushTimer: number | undefined;
let sessionStart = Date.now();

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

function enabled(): boolean {
  if (read(OPT_OUT_KEY) === "1") return false;
  return navigator.doNotTrack !== "1";
}

function visitorId(): string {
  let id = read(ID_KEY);
  if (!id) {
    id = crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
    write(ID_KEY, id);
  }
  return id;
}

/** UTM tags from the landing URL (first touch wins for the session's acquisition source). */
function attribution(): Props {
  try {
    const params = new URLSearchParams(location.search);
    const fresh: Props = {};
    for (const k of ["utm_source", "utm_medium", "utm_campaign", "ref"]) {
      const v = params.get(k);
      if (v) fresh[k] = v.slice(0, 60);
    }
    if (Object.keys(fresh).length) {
      write(UTM_KEY, JSON.stringify(fresh));
      return fresh;
    }
    const saved = read(UTM_KEY);
    if (saved) return JSON.parse(saved) as Props;
  } catch {
    /* ignore */
  }
  return {};
}

function device(): string {
  const w = window.innerWidth;
  return w < 640 ? "mobile" : w < 1024 ? "tablet" : "desktop";
}

export function track(name: EventName, props: Props = {}): void {
  if (!enabled()) return;
  const full: Props = { ...attribution(), device: device(), ...props };
  queue.push({ name, ts: Date.now(), props: full });
  if (read("jetto.debug") === "1") console.debug("[jetto]", name, full);
  if (ENDPOINT && flushTimer === undefined) flushTimer = window.setTimeout(flush, 4000);
}

export function flush(): void {
  flushTimer = undefined;
  if (!ENDPOINT || queue.length === 0) return;
  const body = JSON.stringify({ visitor: visitorId(), game: "jetto", events: queue.splice(0, queue.length) });
  try {
    if (!navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: "application/json" }))) {
      void fetch(ENDPOINT, { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } });
    }
  } catch {
    /* analytics must never break the game */
  }
}

export const sessionSeconds = (): number => Math.round((Date.now() - sessionStart) / 1000);

export function startAnalytics(): void {
  sessionStart = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);
  track("game_page_view", { path: location.pathname });
}
