/**
 * Jetto admin (/admin): the analytics report for Locato admins. Locato's admin dashboard opens this page with a
 * short-lived token in the URL fragment (#token=…, never sent to any server); we keep it for this tab only
 * (sessionStorage), drop it from the address bar, and send it as a Bearer token to /api/admin/stats.
 * The page itself is public and holds no data; everything comes from that endpoint. It sends no analytics.
 */
import daily from "../data/daily.json";
import { LAUNCH_DATE } from "../engine/daily";
import type { Puzzle } from "../engine/types";
import type { DayRow, Report } from "../../worker/stats";

type Stats = Report & { viewer: string };

const TOKEN_KEY = "jetto.admin.token";
const RANGE_KEY = "jetto.admin.days";
const LOCATO_ADMIN = "https://locato.quest/admin";
const RANGES = [7, 30, 90] as const;
const root = document.getElementById("admin")!;

// ---- tiny DOM helpers (all text goes in via textContent) -------------------------------------------------

type Child = Node | string | number | null | undefined | false;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : String(c));
  return e;
}
const SVG_NS = "http://www.w3.org/2000/svg";
function svg(tag: string, attrs: Record<string, string | number> = {}): SVGElement {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

const fmt = (n: number) => n.toLocaleString("en");
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");
const dec = (n: number | null, digits = 1) => (n === null ? "—" : n.toFixed(digits));
const dur = (s: number | null) => (s === null ? "—" : s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, "0")}s`);
const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129_600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

function store(key: string, value: string | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    /* private mode: the token lives in memory for this page load */
  }
}
function recall(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

// ---- the daily calendar, to label puzzles and compare the model's estimate with real results -------------

const DAILY = new Map(
  (daily as unknown as Puzzle[]).map((p, i) => [
    p.id,
    { number: i + 1, date: new Date(Date.parse(`${LAUNCH_DATE}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10), route: `${p.start.city} → ${p.destination.city}`, modelWin: p.validation.playerWin, par: p.validation.parFlights },
  ]),
);

// ---- access -----------------------------------------------------------------------------------------------

let token: string | null = null;
function takeToken(): string | null {
  const m = location.hash.match(/(?:^#|&)token=([^&]+)/);
  if (m?.[1]) {
    const t = decodeURIComponent(m[1]);
    store(TOKEN_KEY, t);
    history.replaceState(null, "", location.pathname + location.search);
    return t;
  }
  return recall(TOKEN_KEY);
}

function gate(title: string, message: string): void {
  root.replaceChildren(
    el("div", { class: "adm-gate" },
      el("p", { class: "adm-brand" }, "jetto", el("i", {}, "."), el("em", {}, "admin")),
      el("h1", {}, title),
      el("p", {}, message),
      el("p", {}, el("a", { href: LOCATO_ADMIN }, "Open the Locato admin dashboard"), " and choose ", el("b", {}, "Jetto"), " in the sidebar."),
    ),
  );
  document.title = "Jetto admin";
}

// ---- data -------------------------------------------------------------------------------------------------

let days = Number(recall(RANGE_KEY)) || 30;

async function load(): Promise<void> {
  if (!token) return gate("Locato admins only", "This page shows Jetto's analytics. It opens from Locato's admin dashboard, which signs you in.");
  let res: Response;
  try {
    res = await fetch(`/api/admin/stats?days=${days}`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
  } catch {
    return gate("Can't reach Jetto", "The analytics service didn't answer. Check your connection and reload.");
  }
  if (res.status === 401) {
    token = null;
    store(TOKEN_KEY, null);
    return gate("Your admin link has expired", "Links from Locato's admin last a few hours. Open Jetto again from there.");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return gate("The report isn't available", body.error ?? `The server answered ${res.status}.`);
  }
  render((await res.json()) as Stats);
}

// ---- rendering --------------------------------------------------------------------------------------------

function tile(label: string, value: string, sub: string): HTMLElement {
  return el("div", { class: "adm-tile" }, el("div", { class: "label" }, label), el("div", { class: "value" }, value), el("div", { class: "sub" }, sub));
}

function section(title: string, note: string | null, ...body: Child[]): HTMLElement {
  return el("section", { class: "adm-section" }, el("h2", {}, title), note ? el("p", {}, note) : null, ...body);
}

function table(head: string[], rows: Child[][], leftCols = 1): HTMLElement {
  if (rows.length === 0) return el("p", { class: "adm-empty" }, "No data in this period.");
  const th = head.map((h, i) => el("th", i < leftCols ? { class: "left", scope: "col" } : { scope: "col" }, h));
  const tr = rows.map((r) => el("tr", {}, ...r.map((c, i) => (c instanceof HTMLTableCellElement ? c : el("td", i < leftCols ? { class: "left" } : {}, c)))));
  return el("div", { class: "adm-table-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, ...th)), el("tbody", {}, ...tr)));
}

function niceMax(v: number): number {
  if (v <= 4) return 4;
  const mag = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= v) return m * mag;
  return 10 * mag;
}

/** Visitors per day: one series, bars from a shared baseline, a tooltip per bar (hover or keyboard focus). */
function visitorsChart(series: DayRow[]): HTMLElement {
  const wrap = el("div", { class: "adm-chart" });
  const tip = el("div", { class: "adm-tip", hidden: "" });
  const draw = () => {
    const W = Math.max(280, wrap.clientWidth), H = 220, padL = 34, padR = 4, padT = 8, padB = 22;
    const plotW = W - padL - padR, plotH = H - padT - padB, base = padT + plotH;
    const max = niceMax(Math.max(...series.map((d) => d.visitors), 0));
    const slot = plotW / series.length;
    const bw = Math.min(24, slot > 10 ? slot * 0.7 : Math.max(1, slot - 2));
    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": "Visitors per day" }) as SVGSVGElement;
    for (const v of [0, max / 2, max]) {
      const y = base - (v / max) * plotH;
      s.append(svg("line", { class: "grid", x1: padL, x2: W - padR, y1: y, y2: y }));
      const t = svg("text", { class: "tick", x: padL - 6, y: y + 4, "text-anchor": "end" });
      t.textContent = fmt(v);
      s.append(t);
    }
    const labelAt = new Set([0, Math.floor((series.length - 1) / 2), series.length - 1]);
    series.forEach((d, i) => {
      const cx = padL + slot * i + slot / 2;
      const h = (d.visitors / max) * plotH;
      const g = svg("g", { class: "adm-bar", tabindex: 0, role: "img", "aria-label": `${shortDay(d.day)}: ${d.visitors} visitors, ${d.players} played, ${d.gamesCompleted} games finished` });
      g.append(svg("rect", { x: padL + slot * i, y: padT, width: slot, height: plotH, fill: "transparent" }));
      if (h > 0) {
        const x = cx - bw / 2, y = base - h, r = Math.min(4, h, bw / 2);
        g.append(svg("path", { class: "mark", d: `M${x},${base} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${base} Z` }));
      }
      const show = () => {
        tip.replaceChildren(
          el("div", { class: "day" }, shortDay(d.day)),
          ...([["Visitors", d.visitors], ["New", d.newVisitors], ["Played", d.players], ["Games finished", d.gamesCompleted], ["Wins", d.wins], ["Shared", d.sharers]] as const).map(([k, v]) =>
            el("div", { class: "row" }, el("span", {}, k), el("b", {}, fmt(v))),
          ),
        );
        // Beside the bar (towards the middle), level with the top of the plot: never over the bar, never outside the chart.
        const right = cx < W / 2;
        tip.style.left = `${cx + (right ? bw / 2 + 10 : -bw / 2 - 10)}px`;
        tip.style.top = `${padT}px`;
        tip.style.transform = right ? "none" : "translateX(-100%)";
        tip.hidden = false;
      };
      g.addEventListener("pointerenter", show);
      g.addEventListener("focus", show);
      // A tap ends with pointerleave on touch screens: keep that tooltip up until another bar is tapped.
      g.addEventListener("pointerleave", (e) => {
        if (e.pointerType === "mouse") tip.hidden = true;
      });
      g.addEventListener("blur", () => (tip.hidden = true));
      s.append(g);
      if (labelAt.has(i)) {
        const t = svg("text", { class: "tick", x: cx, y: H - 4, "text-anchor": i === 0 ? "start" : i === series.length - 1 ? "end" : "middle" });
        t.textContent = shortDay(d.day);
        s.append(t);
      }
    });
    wrap.replaceChildren(s, tip);
  };
  new ResizeObserver(() => draw()).observe(wrap);
  return wrap;
}

const SOURCE_NAMES: Record<string, string> = { "": "Direct or unknown", "ref=share": "Shared results" };
const LEVEL_NAMES: Record<string, string> = { e: "Easy", m: "Medium", h: "Hard", any: "No level (older links)" };

function render(r: Stats): void {
  const t = r.totals;
  const measurable = r.retention.filter((c) => c.d1 !== null);
  const d1Size = measurable.reduce((a, c) => a + c.size, 0);
  const d1Back = measurable.reduce((a, c) => a + (c.d1 ?? 0), 0);

  const status = el("span", { class: "adm-status" });
  if (r.lastEventAt === null) status.append("No events received yet");
  else {
    const fresh = Date.now() - r.lastEventAt < 86_400_000;
    status.append("Last event ", el("b", { class: fresh ? "live" : "stale" }, ago(r.lastEventAt)), ` · signed in as ${r.viewer}`);
  }

  const range = el("div", { class: "adm-range", role: "group", "aria-label": "Period" });
  for (const d of RANGES) {
    const b = el("button", { type: "button", "aria-pressed": String(d === days) }, `${d} days`);
    b.addEventListener("click", () => {
      days = d;
      store(RANGE_KEY, String(d));
      void load();
    });
    range.append(b);
  }

  const puzzleRows = r.puzzles.map((p) => {
    const info = DAILY.get(p.puzzle);
    const realWin = p.games > 0 ? p.wins / p.games : null;
    const gap = realWin !== null && info && p.games >= 10 ? realWin - info.modelWin : 0;
    const winCell = el("td", gap < -0.15 ? { class: "adm-delta-low" } : gap > 0.15 ? { class: "adm-delta-high" } : {}, pct(p.wins, p.games));
    return [
      info ? `#${info.number} · ${shortDay(info.date)}` : p.puzzle,
      el("td", { class: "left" }, info?.route ?? "—"),
      fmt(p.starters),
      fmt(p.games),
      winCell,
      info ? `${Math.round(info.modelWin * 100)}%` : "—",
      pct(p.captains, p.games),
      info ? `${dec(p.avgWinFlights)} / ${info.par}` : dec(p.avgWinFlights),
      dec(p.avgHolds),
      dec(p.avgHints),
      dec(p.avgWrong),
      dur(p.avgDurationS),
    ];
  });

  root.replaceChildren(
    el("header", { class: "adm-head" }, el("h1", { class: "adm-brand" }, "jetto", el("i", {}, "."), el("em", {}, "admin")), status, range),
    el("div", { class: "adm-tiles" },
      tile("Visitors", fmt(t.visitors), `${fmt(t.newVisitors)} new in the last ${r.days} days`),
      tile("Played a game", pct(t.players, t.visitors), `${fmt(t.players)} visitors · goal 70%+`),
      tile("Finished a game", pct(t.completers, t.players), `of those who played · goal 65%+`),
      tile("Win rate", pct(t.wins, t.gamesCompleted), `${fmt(t.gamesCompleted)} games finished`),
      tile("Shared a result", pct(t.sharers, t.completers), `of those who finished · goal 8%+`),
      tile("Played again", pct(t.replayers, t.completers), `Free Flight after finishing · goal 25%+`),
      tile("Came back next day", d1Size > 0 ? pct(d1Back, d1Size) : "—", d1Size > 0 ? `${fmt(d1Back)} of ${fmt(d1Size)} · goal 25%+` : "needs a full day of data"),
      tile("Median game", dur(t.medianDurationS), "start to finish"),
    ),
    section("Visitors per day", "Hover, tap or tab through the bars for each day's numbers. Days are UTC.",
      visitorsChart(r.daily),
      el("details", {}, el("summary", {}, "Show as a table"),
        table(["Day", "Visitors", "New", "Played", "Games finished", "Wins", "Shared"], [...r.daily].reverse().map((d) => [shortDay(d.day), fmt(d.visitors), fmt(d.newVisitors), fmt(d.players), fmt(d.gamesCompleted), fmt(d.wins), fmt(d.sharers)])),
      ),
    ),
    section("Daily puzzles",
      "Real results next to the player model's estimate from when the puzzle was made. With 10+ games, a real win rate 15 points below the model is red (plays harder than predicted), 15 above is green.",
      table(["Daily", "Route", "Started", "Finished", "Won", "Model", "At par", "Flights (wins) / par", "Holds", "Hints", "Wrong", "Avg time"], puzzleRows, 2),
    ),
    el("div", { class: "adm-grid2" },
      section("Free Flight", "Finished games by difficulty.",
        table(["Level", "Games", "Won", "Avg flights"], r.free.map((f) => [LEVEL_NAMES[f.level] ?? f.level, fmt(f.games), pct(f.wins, f.games), dec(f.avgFlights)]))),
      section("Where visitors come from", "Campaign links (utm_source) and shared results (ref=share).",
        table(["Source", "Visitors", "Played", "Finished"], r.sources.map((s) => [SOURCE_NAMES[s.source] ?? s.source, fmt(s.visitors), pct(s.players, s.visitors), pct(s.completers, s.visitors)]))),
      section("Devices", null,
        table(["Device", "Visitors", "Share"], r.devices.map((d) => [d.device || "unknown", fmt(d.visitors), pct(d.visitors, t.visitors)]))),
    ),
    el("div", { class: "adm-grid2" },
      section("Coming back", "Of the visitors first seen on a day, how many came back the next day and 7 days later. Shown once that day is over.",
        table(["First visit", "New", "Next day", "Day 7"], [...r.retention].reverse().slice(0, 21).map((c) => [shortDay(c.cohort), fmt(c.size), c.d1 === null ? "—" : pct(c.d1, c.size), c.d7 === null ? "—" : pct(c.d7, c.size)]))),
      section("All events", "Raw counts in this period.", table(["Event", "Count"], r.events.map((e) => [e.name, fmt(e.count)]))),
    ),
  );
  document.title = "Jetto admin";
}

token = takeToken();
void load();
