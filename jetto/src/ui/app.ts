import { sessionSeconds, track } from "../analytics";
import { describe as describeConstraint, short as shortConstraint } from "../engine/constraints";
import { COUNTRY_BY_CODE, exactMatch, suggest } from "../engine/countries";
import { canStillWin, hintFor } from "../engine/hints";
import { dailyIndex, dailyNumber, formatCountdown, msUntilNextUtcMidnight, utcDateKey } from "../engine/daily";
import { puzzleFromSeed, seedDifficulty } from "../engine/generator";
import { solve } from "../engine/solver";
import {
  acceptedAnswers, canFlyDirect, commitCountry, commitDirect, commitHold, contextFor, currentConstraintIndex, flightsRemaining, hintsTaken, holdsUsed, isCompatible, kmToDestination, previewKm, startGame, strikesLeft, withHint,
  type CommitResult, type GameMode, type GameState,
} from "../engine/game";
import { formatKm } from "../engine/geo";
import { MAX_STRIKES } from "../engine/rules";
import { summarize, type Summary } from "../engine/scoring";
import { shareText } from "../engine/share";
import { activeStreak, recordResult } from "../engine/stats";
import type { Country, Puzzle } from "../engine/types";
import { load, save, type FreeLevel } from "../storage";
import daily from "../data/daily.json";
import { FlightMap } from "./map";
import { cue, type Cue } from "./feedback";
import { ensureFonts, passBlob, renderPass } from "./pass";

const DAILY = daily as unknown as Puzzle[];
const FLIGHT_MS = 1200;
const HOLD_MS = 900;

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const two = (n: number): string => String(n).padStart(2, "0");
const LEVELS: readonly [FreeLevel, string][] = [["e", "Easy"], ["m", "Medium"], ["h", "Hard"]];
const levelName = (seed: string): string | null => {
  const d = seedDifficulty(seed);
  return d ? LEVELS[d - 1]![1] : null;
};
const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
const three = (n: number): string => String(n).padStart(3, "0");
const $ = <T extends HTMLElement>(root: ParentNode, sel: string): T => root.querySelector(sel) as T;

const PLANE_ICON = `<svg class="plane-icon" viewBox="-14 -14 28 28" aria-hidden="true"><path d="M0,-12 C1.2,-12 2,-10 2,-8 L2,-3 L11,2 L11,4.5 L2,2.5 L2,8 L5,10 L5,12 L0,11 L-5,12 L-5,10 L-2,8 L-2,2.5 L-11,4.5 L-11,2 L-2,-3 L-2,-8 C-2,-10 -1.2,-12 0,-12 Z"/></svg>`;

export class App {
  private persisted = load();
  private mode: GameMode = "daily";
  private puzzle!: Puzzle;
  private state!: GameState;
  private dateKey = "";
  private freeSeed = "";
  private map!: FlightMap;
  private busy = false;
  private selected: Country | null = null;
  private activeIndex = -1;
  private suggestions: Country[] = [];
  private countdownTimer = 0;
  private revealRoute = false;
  private hintLevel = 0;
  private picked: string | null = null;
  /** Why the last trip was grounded (the final wrong answer), shown on the finished panel. Not saved. */
  private groundedReason = "";
  private alertTimer = 0;
  /** The next Free Flight route, generated ahead of time in idle moments so "Another flight" is instant. */
  private nextFree: { seed: string; puzzle: Puzzle } | null = null;
  private pregenTimer = 0;

  constructor(private readonly root: HTMLElement) {}

  // ---- boot -------------------------------------------------------------------------------------------

  start(): void {
    this.root.innerHTML = `
      <header class="top">
        <a class="brand" href="./" aria-label="Jetto, home">${PLANE_ICON}<span class="wordmark">jetto<i>.</i></span></a>
        <div class="modes" role="group" aria-label="Game mode">
          <button type="button" class="mode" data-mode="daily" aria-pressed="true">Daily<span class="long"> Flight</span></button>
          <button type="button" class="mode" data-mode="free" aria-pressed="false">Free<span class="long"> Flight</span></button>
        </div>
        <div class="icons">
          <button type="button" class="icon" data-act="stats" aria-label="Statistics">${icon("stats")}<span class="badge" id="streak-badge" hidden></span></button>
          <button type="button" class="icon" data-act="help" aria-label="How to play">${icon("help")}</button>
          <button type="button" class="icon" data-act="settings" aria-label="Settings">${icon("gear")}</button>
        </div>
      </header>
      <section class="journey" aria-label="Your journey"></section>
      <main class="stage">
        <div class="map-wrap">
          <div class="map-host" id="map"></div>
          <div class="map-q" id="quest" aria-hidden="true"></div>
          <div class="pick" id="pick" role="group" aria-label="Fly to this country" hidden></div>
          <div class="map-alert" id="map-alert" aria-hidden="true"></div>
          <div class="map-tools">
            <button type="button" class="tool" data-act="range" aria-pressed="true" title="Show flight range">${icon("ring")}<span>Range</span></button>
            <button type="button" class="tool" data-act="recenter" title="Recentre map" aria-label="Recentre map">${icon("target")}</button>
            <button type="button" class="tool" data-act="zoom-in" title="Zoom in" aria-label="Zoom in">+</button>
            <button type="button" class="tool" data-act="zoom-out" title="Zoom out" aria-label="Zoom out">−</button>
          </div>
        </div>
        <section class="panel" aria-label="Flight challenge"></section>
      </main>
      <div class="sr-only" id="announce" role="status" aria-live="polite"></div>
      <div class="toast" id="toast" role="status" aria-live="polite"></div>`;

    this.map = new FlightMap($(this.root, "#map"), (code) => this.pick(code));
    this.map.setShowRange(this.persisted.settings.showRange);
    this.map.setInsets(() => {
      const host = $(this.root, "#map").getBoundingClientRect();
      const quest = $(this.root, "#quest");
      const tools = $(this.root, ".map-tools").getBoundingClientRect();
      const q = quest.hidden ? null : quest.getBoundingClientRect();
      return { top: q ? Math.max(0, q.bottom - host.top) : 0, right: Math.max(0, host.right - tools.left), bottom: 0, left: 0 };
    });
    $(this.root, '[data-act="range"]').setAttribute("aria-pressed", String(this.persisted.settings.showRange));

    this.root.addEventListener("click", (e) => this.onClick(e));
    this.trackViewport();

    const seed = new URLSearchParams(location.search).get("seed");
    if (seed) this.loadFree(seed);
    else this.loadDaily();

    if (!this.persisted.settings.seenHelp) {
      save((p) => (p.settings = { ...p.settings, seenHelp: true }));
      window.setTimeout(() => this.openHelp(true), 400);
    }
    this.countdownTimer = window.setInterval(() => this.tick(), 1000);
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && this.tick());
  }

  /** Keep the layout inside the visible viewport when a mobile keyboard opens. */
  private trackViewport(): void {
    const set = (): void => {
      const h = window.visualViewport?.height ?? window.innerHeight;
      document.documentElement.style.setProperty("--vvh", `${Math.round(h)}px`);
      requestAnimationFrame(() => this.placeSuggestions());
    };
    set();
    window.visualViewport?.addEventListener("resize", set);
    window.visualViewport?.addEventListener("scroll", () => this.placeSuggestions());
    window.addEventListener("resize", set);
    // The panel scrolls on short screens; keep an open suggestion list pinned to the input.
    this.root.querySelector(".panel")?.addEventListener("scroll", () => this.placeSuggestions(), { passive: true });
  }

  // ---- loading games ----------------------------------------------------------------------------------

  private loadDaily(): void {
    const now = Date.now();
    this.mode = "daily";
    this.dateKey = utcDateKey(now);
    this.puzzle = DAILY[dailyIndex(this.dateKey, DAILY.length)]!;
    const saved = this.persisted.daily[this.dateKey];
    if (saved && isCompatible(saved, this.puzzle)) {
      this.state = saved;
      if (saved.status === "playing" && saved.flights.length > 0) track("daily_game_resumed", { puzzle: this.puzzle.id, flights: saved.flights.length });
    } else {
      this.state = startGame(this.puzzle, "daily", now);
      save((p) => (p.daily[this.dateKey] = this.state));
      track("daily_game_started", { puzzle: this.puzzle.id });
    }
    this.afterLoad();
  }

  private loadFree(seed?: string, replay = false): void {
    this.mode = "free";
    const saved = this.persisted.free;
    // Resume an unfinished free game; a finished one (or an explicit replay) starts a fresh route.
    // An explicit ?seed= resumes too, as long as it's the same seed (so a refresh never restarts it).
    const resumable = saved && !replay && (seed ? saved.seed === seed : saved.state.status === "playing");
    if (saved && resumable) {
      this.freeSeed = saved.seed;
      this.puzzle = puzzleFromSeed(saved.seed);
      this.state = isCompatible(saved.state, this.puzzle) ? saved.state : startGame(this.puzzle, "free", Date.now());
    } else {
      const ready = !seed && this.nextFree?.seed.startsWith(`${this.level}-`) ? this.nextFree : null;
      this.nextFree = null;
      this.freeSeed = ready?.seed ?? seed ?? this.newFreeSeed();
      this.puzzle = ready?.puzzle ?? puzzleFromSeed(this.freeSeed);
      this.state = startGame(this.puzzle, "free", Date.now());
      save((p) => (p.free = { seed: this.freeSeed, state: this.state }));
      track(replay ? "practice_replayed" : "practice_game_started", { puzzle: this.puzzle.id });
    }
    this.afterLoad();
  }

  private afterLoad(): void {
    this.revealRoute = false;
    this.selected = null;
    this.hintLevel = 0;
    this.groundedReason = "";
    this.root.querySelectorAll<HTMLButtonElement>(".mode").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === this.mode)));
    this.render(false);
    this.pregenerate();
  }

  private get level(): FreeLevel {
    return this.persisted.settings.freeLevel ?? "m";
  }

  private newFreeSeed(): string {
    return `${this.level}-${Math.random().toString(36).slice(2, 8)}`;
  }

  /** Build the next Free Flight route while the player is busy with this one. */
  private pregenerate(): void {
    window.clearTimeout(this.pregenTimer);
    if (this.nextFree?.seed.startsWith(`${this.level}-`)) return;
    this.pregenTimer = window.setTimeout(() => {
      const run = (): void => {
        const seed = this.newFreeSeed();
        this.nextFree = { seed, puzzle: puzzleFromSeed(seed) };
      };
      const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
      if (idle) idle(run, { timeout: 4000 });
      else run();
    }, 1500);
  }

  private setLevel(level: FreeLevel, scope: ParentNode): void {
    save((p) => (p.settings = { ...p.settings, freeLevel: level }));
    this.persisted = load();
    scope.querySelectorAll<HTMLButtonElement>("[data-level]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.level === level)));
    this.pregenerate();
  }

  private levelPickerHtml(): string {
    return `<div class="levels" role="group" aria-label="Difficulty of your next Free Flight"><span class="k">Next route</span>${LEVELS.map(
      ([k, name]) => `<button type="button" class="level" data-level="${k}" aria-pressed="${k === this.level}">${name}</button>`,
    ).join("")}</div>`;
  }

  private persist(): void {
    if (this.mode === "daily") save((p) => (p.daily[this.dateKey] = this.state));
    else save((p) => (p.free = { seed: this.freeSeed, state: this.state }));
  }

  private get skipAnimations(): boolean {
    return this.persisted.settings.skipAnimations || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  // ---- rendering --------------------------------------------------------------------------------------

  private render(animateView: boolean): void {
    this.hidePick();
    this.renderJourney();
    this.renderQuest();
    const panel = $(this.root, ".panel");
    const moved = panel.dataset.flights !== String(this.state.flights.length) || panel.dataset.puzzle !== this.puzzle.id;
    this.renderPanel();
    // A new flight (or puzzle) starts the panel at its question, not wherever it was scrolled to.
    if (moved) panel.scrollTop = 0;
    panel.dataset.flights = String(this.state.flights.length);
    panel.dataset.puzzle = this.puzzle.id;
    this.renderChrome();
    this.map.setState(this.puzzle, this.state, animateView);
  }

  private renderJourney(): void {
    const p = this.puzzle;
    const s = this.state;
    const left = flightsRemaining(s, p);
    const remaining = kmToDestination(s, p);
    const inRange = s.status === "playing" && remaining <= p.rangeKm;
    const dots = Array.from({ length: p.maxFlights }, (_, i) => `<span class="dot ${i < s.flights.length ? "used" : "left"}"></span>`).join("");
    $(this.root, ".journey").innerHTML = `
      <div class="stop">
        <span class="k">Departure</span>
        <span class="code">${esc(p.start.code)}</span>
        <span class="city">${esc(p.start.city)}</span>
      </div>
      <div class="between"><span class="line" aria-hidden="true"></span>${this.engineHtml()}<span class="line" aria-hidden="true"></span></div>
      <div class="stop dest ${inRange ? "in-range" : ""}">
        <span class="k">Destination</span>
        <span class="code">${esc(p.destination.code)}</span>
        <span class="city">${esc(p.destination.city)}</span>
      </div>
      <div class="meters">
        <div class="meter" aria-label="${left} of ${p.maxFlights} flights remaining. Par ${p.validation.parFlights}: the fewest flights this route can be done in.">
          <span class="k">Flights</span>
          <span class="dots">${dots}</span>
          <span class="par" title="Par: the fewest flights this route can be done in. Match it to fly as Captain.">par ${p.validation.parFlights}</span>
        </div>
        <div class="meter">
          <span class="k">${s.status === "won" ? "Arrived" : "To go"}</span>
          <span class="num">${s.status === "won" ? "0 km" : formatKm(remaining)}</span>
        </div>
      </div>`;
  }

  /** Your plane, with its engine warning lights under it: one goes out per wrong answer; the last grounds the plane. */
  /**
   * The engine gauge under the answer box, where the player is looking when they answer: three segments,
   * one lost per wrong answer, with a plain-words status. Green, then amber, then a pulsing red.
   */
  private engineRowHtml(hit = false): string {
    const left = strikesLeft(this.state);
    const segments = Array.from({ length: MAX_STRIKES }, (_, i) => `<i class="${i < left ? "on" : "off"}"></i>`).join("");
    const status = left >= MAX_STRIKES ? "Healthy" : left === 1 ? "Critical: 1 wrong answer left" : `Damaged: ${left} wrong answers left`;
    const level = left >= MAX_STRIKES ? "ok" : left === 1 ? "critical" : "damaged";
    const label = left >= MAX_STRIKES ? `Engine healthy. ${MAX_STRIKES} wrong answers and the plane is grounded.` : `Engine ${status.toLowerCase()} before an emergency landing.`;
    return `<div class="engine-row ${level} ${hit ? "hit" : ""}" id="engine-row" role="img" aria-label="${label}" title="${label}">
        <span class="eng-k">${icon("engine")}Engine</span><span class="eng-bar" aria-hidden="true">${segments}</span><span class="eng-status" aria-hidden="true">${status}</span>
      </div>`;
  }

  /** A wrong answer, made visible: the map flashes red and a banner says what happened. */
  private engineHit(left: number): void {
    const row = this.root.querySelector<HTMLElement>("#engine-row");
    if (row) row.outerHTML = this.engineRowHtml(!this.skipAnimations);
    const wrap = this.root.querySelector<HTMLElement>(".map-wrap");
    const banner = this.root.querySelector<HTMLElement>("#map-alert");
    if (!wrap || !banner) return;
    banner.innerHTML = left > 0
      ? `${icon("engine")}<b>Engine damaged</b><span>${left === 1 ? "1 wrong answer left" : `${left} wrong answers left`}</span>`
      : `${icon("engine")}<b>Engine failure</b><span>Emergency landing</span>`;
    banner.className = `map-alert show ${left <= 1 ? "critical" : ""}`;
    wrap.classList.remove("hit");
    void wrap.offsetWidth;
    if (!this.skipAnimations) wrap.classList.add("hit");
    window.clearTimeout(this.alertTimer);
    this.alertTimer = window.setTimeout(() => banner.classList.remove("show"), left > 0 ? 2200 : 3200);
  }

  private engineHtml(): string {
    const s = this.state;
    const left = strikesLeft(s);
    const lights = Array.from({ length: MAX_STRIKES }, (_, i) => `<span class="light ${i < left ? "ok" : "hit"}"></span>`).join("");
    const label = s.grounded
      ? "Engine failed: emergency landing after three wrong answers."
      : `Engine: ${left} of ${MAX_STRIKES} lights on. Each wrong answer puts one out; lose them all and the plane makes an emergency landing.`;
    const damage = s.grounded ? "grounded" : left < MAX_STRIKES ? `dmg-${MAX_STRIKES - left}` : "";
    return `<span class="engine ${damage}" role="img" aria-label="${label}" title="${label}">${PLANE_ICON}<span class="lights" aria-hidden="true">${lights}</span></span>`;
  }

  /** A compact "what am I answering" bar on the map, so the question is never off-screen. */
  private renderQuest(): void {
    const bar = $(this.root, "#quest");
    const p = this.puzzle;
    const s = this.state;
    if (s.status !== "playing") {
      bar.innerHTML = "";
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    const idx = currentConstraintIndex(s, p);
    const now = idx === null ? `Final flight: direct to ${p.destination.city}` : shortConstraint(p.constraints[idx]!, COUNTRY_BY_CODE);
    const nextIdx = s.flights.length + 1;
    const next = idx === null ? "" : nextIdx >= p.maxFlights - 1 ? `then direct to ${p.destination.code}` : `then ${lowerFirst(shortConstraint(p.constraints[nextIdx]!, COUNTRY_BY_CODE))}`;
    bar.innerHTML = `<span class="q-k">Flight ${s.flights.length + 1}/${p.maxFlights}</span><b>${esc(now)}</b>${next ? `<span class="q-next">${esc(next)}</span>` : ""}`;
  }

  /** Streak badge on the stats icon and a tick on the Daily tab once today's flight is done. */
  private renderChrome(): void {
    const today = utcDateKey(Date.now());
    const streak = activeStreak(this.persisted.stats, today);
    const badge = $(this.root, "#streak-badge");
    badge.hidden = streak < 1;
    badge.textContent = String(streak);
    $(this.root, ".icon[data-act=\"stats\"]").setAttribute("aria-label", streak > 0 ? `Statistics. ${streak} day streak` : "Statistics");
    const todays = this.persisted.daily[today];
    $(this.root, '.mode[data-mode="daily"]').toggleAttribute("data-done", !!todays && todays.status !== "playing");
  }

  /** In Free Flight: a nudge back to the daily, or the countdown to the next one. */
  private dailyLineHtml(): string {
    if (this.mode !== "free") return "";
    const today = utcDateKey(Date.now());
    const d = this.persisted.daily[today];
    const streak = activeStreak(this.persisted.stats, today);
    const streakText = streak > 0 ? ` · ${streak}-day streak` : "";
    if (d && d.status !== "playing") return `<p class="dailyline">Daily flown${streakText} · next in <b id="countdown" class="mono">${formatCountdown(msUntilNextUtcMidnight(Date.now()))}</b></p>`;
    return `<p class="dailyline">Today's daily is waiting${streakText} <button type="button" class="linkish" data-act="to-daily">Play it</button></p>`;
  }

  private renderPanel(): void {
    const panel = $(this.root, ".panel");
    const p = this.puzzle;
    const s = this.state;
    if (s.status !== "playing") {
      this.renderFinished(panel);
      return;
    }
    const idx = currentConstraintIndex(s, p);
    const flightNo = s.flights.length + 1;
    const direct = canFlyDirect(s, p);
    const head = `<div class="flightno"><span>Flight ${two(flightNo)} / ${two(p.maxFlights)}</span><span class="range">Range ${p.rangeKm.toLocaleString("en-US")} km</span></div>`;

    let body: string;
    if (idx === null) {
      body = `
        <h2 class="question" id="question">Final flight. Head straight for ${esc(p.destination.city)}.</h2>
        <p class="hint">No question this time: you only need to be in range.</p>
        <button type="button" class="go primary wide" data-act="direct">Fly to ${esc(p.destination.city)} · ${formatKm(kmToDestination(s, p))}</button>`;
    } else {
      const ctx = contextFor(s);
      const here = COUNTRY_BY_CODE.get(s.position.countryCode)?.name ?? s.position.label;
      // Honest help when it matters: nothing fits within range (hold is the way on), or the
      // destination can no longer be reached in time (so the player isn't left guessing).
      const nothingFits = !direct && acceptedAnswers(s, p).length === 0;
      const doomed = !direct && !nothingFits && s.flights.length > 0 && !canStillWin(s, p);
      const notice = nothingFits
        ? `<div class="notice" role="status"><b>No country that fits is within range of ${esc(s.position.label)}.</b> Hold position to skip this question. It uses a flight.</div>`
        : doomed
          ? `<div class="notice" role="status"><b>${esc(p.destination.city)} is now out of reach within your flights.</b> Fly on and finish as close as you can.</div>`
          : "";
      const holdLabel = nothingFits ? `Hold position · uses flight ${flightNo}` : "Skip question";
      body = `
        <h2 class="question" id="question">${esc(describeConstraint(p.constraints[idx]!, ctx))}</h2>
        ${notice}
        <form class="answer" autocomplete="off" novalidate>
          <div class="combo">
            <input id="answer" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="suggestions"
              aria-label="Country for this flight" placeholder="Enter a country…" autocomplete="off" autocorrect="off" autocapitalize="words"
              spellcheck="false" enterkeyhint="go" inputmode="text" />
            <ul id="suggestions" class="suggestions" role="listbox" hidden></ul>
          </div>
          <button type="submit" class="go primary">Take flight</button>
        </form>
        ${this.engineRowHtml()}
        <div class="preview" id="preview" aria-live="polite"></div>
        <div class="feedback" id="feedback" role="status" aria-live="polite"></div>
        <div class="aids">
          <button type="button" class="linkish" data-act="hint">${icon("bulb")}<span id="hint-label">Need a hint?</span></button>
          ${direct ? "" : `<button type="button" class="linkish ${nothingFits ? "strong" : ""}" data-act="hold" aria-describedby="hold-confirm">${icon("hold")}<span>${holdLabel}</span></button>`}
        </div>
        <p id="hint-text" class="hint-text" role="status" aria-live="polite"></p>
        <div class="hold-confirm" id="hold-confirm" hidden>
          <p>Hold position in ${esc(here)} and skip this question? It uses flight ${flightNo} of ${p.maxFlights}; you'll get the next question from here.</p>
          <p class="hold-warn" id="hold-warn" hidden></p>
          <div class="hold-actions"><button type="button" class="go primary" data-act="hold-go">Hold · use flight ${flightNo}</button><button type="button" class="go" data-act="hold-x">Keep trying</button></div>
        </div>
        ${
          direct
            ? `<button type="button" class="go direct" data-act="direct">${icon("bolt")}Fly direct to ${esc(p.destination.city)} · ${formatKm(kmToDestination(s, p))}<small>${esc(p.destination.city)} is in range. No question needed.</small></button>`
            : ""
        }`;
    }
    panel.innerHTML = `${this.dailyLineHtml()}${head}${body}${this.itineraryHtml()}`;
    if (idx !== null) this.bindAnswer();
  }

  private itineraryHtml(): string {
    const p = this.puzzle;
    const s = this.state;
    const rows: string[] = [];
    for (let i = 0; i < p.maxFlights; i++) {
      const flight = s.flights[i];
      const last = i === p.maxFlights - 1;
      const label = last ? `Direct to ${p.destination.code}` : shortConstraint(p.constraints[i]!, COUNTRY_BY_CODE);
      if (flight) {
        if (flight.kind === "hold") {
          rows.push(`<li class="row done held"><span class="n">${two(i + 1)}</span><span class="what"><b>Held at ${esc(flight.to.label)}</b><em>Skipped: ${esc(label)}</em></span><span class="km">0 km</span><span class="mark" aria-label="held">⟳</span></li>`);
          continue;
        }
        const where = flight.kind === "direct" ? `${esc(p.destination.city)}` : `${esc(flight.to.label)}, ${esc(COUNTRY_BY_CODE.get(flight.to.countryCode)?.name ?? "")}`;
        rows.push(`<li class="row done"><span class="n">${two(i + 1)}</span><span class="what"><b>${where}</b><em>${esc(label)}</em></span><span class="km">${formatKm(flight.km)}</span><span class="mark" aria-label="completed">✓</span></li>`);
      } else if (s.status === "playing") {
        const current = i === s.flights.length;
        rows.push(`<li class="row ${current ? "current" : "upcoming"}"><span class="n">${two(i + 1)}</span><span class="what"><b>${esc(label)}</b></span><span class="km"></span><span class="mark" aria-label="${current ? "current flight" : "upcoming"}">${current ? "→" : "·"}</span></li>`);
      }
    }
    return `<ol class="itinerary" aria-label="Flight itinerary">${rows.join("")}</ol>`;
  }

  private renderFinished(panel: HTMLElement): void {
    const sum = summarize(this.state, this.puzzle);
    const daily = this.mode === "daily";
    const status = sum.won ? "Destination reached" : sum.grounded ? "Emergency landing" : "Short of destination";
    const headline = sum.won
      ? `You made it to ${esc(this.puzzle.destination.city)}${sum.grade ? ` as ${esc(sum.grade)}` : ""}.`
      : sum.grounded
        ? `Engine failure. You made an emergency landing in ${esc(this.state.position.label)}, ${formatKm(sum.remainingKm)} from ${esc(this.puzzle.destination.city)}.`
        : `You ended ${formatKm(sum.remainingKm)} from ${esc(this.puzzle.destination.city)}.`;
    const lossLine = `${sum.grounded ? `${MAX_STRIKES} wrong answers grounded the plane. ` : ""}Par for this route was ${sum.parFlights} flights. ${daily ? "A new route arrives tomorrow." : "Another route is one tap away."}`;
    panel.innerHTML = `
      ${this.dailyLineHtml()}
      <div class="flightno"><span>${daily ? `Daily #${three(dailyNumber(this.dateKey))}` : `Free Flight${levelName(this.freeSeed) ? ` · ${levelName(this.freeSeed)}` : ""}`}</span><span class="range ${sum.won ? "good" : "bad"}">${status}</span></div>
      <h2 class="question">${headline}</h2>
      ${this.groundedReason && sum.grounded ? `<p class="grounded-why">${esc(this.groundedReason)}</p>` : ""}
      <p class="hint">${sum.won ? `${sum.flights} of ${sum.maxFlights} flights · ${formatKm(sum.km)}${sum.efficiency !== null ? ` · ${Math.round(sum.efficiency * 100)}% route efficiency` : ""}${hintsTaken(this.state) ? ` · ${hintsTaken(this.state)} ${hintsTaken(this.state) === 1 ? "hint" : "hints"}` : ""}` : lossLine}</p>
      ${daily ? "" : this.levelPickerHtml()}
      <div class="finish-actions">
        <button type="button" class="go primary" data-act="result">View boarding pass</button>
        <button type="button" class="go" data-act="${daily ? "to-free" : "new-free"}">${daily ? "Play Free Flight" : "Another flight"}</button>
      </div>
      <div class="best" id="best">${sum.won && sum.flights <= sum.parFlights ? "" : `<button type="button" class="linkish" data-act="best">Show a best route</button>`}</div>
      ${daily ? `<p class="next">Next daily flight in <b id="countdown" class="mono">${formatCountdown(msUntilNextUtcMidnight(Date.now()))}</b></p>` : ""}
      ${this.itineraryHtml()}`;
  }

  /** After a game is over, reveal one shortest route so a loss (or an average win) teaches something. */
  private showBestRoute(): void {
    const box = this.root.querySelector<HTMLElement>("#best");
    if (!box || this.state.status === "playing") return;
    const route = solve(this.puzzle).bestRoute.map((code) => COUNTRY_BY_CODE.get(code)?.name ?? code);
    const total = route.length + 1;
    box.innerHTML = `<p class="best-route"><b>A ${total}-flight route:</b> ${route.map(esc).join(" → ")} → then direct to ${esc(this.puzzle.destination.city)}.</p>`;
    track("best_route_revealed", { puzzle: this.puzzle.id, mode: this.mode });
  }

  private tick(): void {
    const c = this.root.querySelector<HTMLElement>("#countdown");
    if (c) c.textContent = formatCountdown(msUntilNextUtcMidnight(Date.now()));
    if (this.mode === "daily" && utcDateKey(Date.now()) !== this.dateKey && this.state.status !== "playing" && !this.busy) {
      this.loadDaily();
      this.toast("A new daily flight is ready.");
    }
  }

  // ---- answer entry -----------------------------------------------------------------------------------

  private bindAnswer(): void {
    const input = $<HTMLInputElement>(this.root, "#answer");
    const list = $<HTMLUListElement>(this.root, "#suggestions");
    const form = $<HTMLFormElement>(this.root, ".answer");

    const close = (): void => {
      list.hidden = true;
      this.activeIndex = -1;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    };
    const paint = (): void => {
      list.innerHTML = this.suggestions
        .map((c, i) => `<li id="opt-${i}" role="option" aria-selected="${i === this.activeIndex}" class="${i === this.activeIndex ? "active" : ""}" data-code="${c.code}"><span>${esc(c.name)}</span><small>${esc(c.capital)}</small></li>`)
        .join("");
      list.hidden = this.suggestions.length === 0;
      input.setAttribute("aria-expanded", String(!list.hidden));
      if (this.activeIndex >= 0) input.setAttribute("aria-activedescendant", `opt-${this.activeIndex}`);
      else input.removeAttribute("aria-activedescendant");
      this.placeSuggestions();
    };
    const choose = (c: Country): void => {
      this.selected = c;
      input.value = c.name;
      close();
      this.paintPreview();
      $(this.root, "#feedback").textContent = "";
      $(this.root, "#feedback").className = "feedback";
    };

    input.addEventListener("input", () => {
      this.selected = null;
      this.suggestions = suggest(input.value);
      this.activeIndex = -1;
      paint();
      this.paintPreview();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!this.suggestions.length) return;
        e.preventDefault();
        const n = this.suggestions.length;
        // When the list opens upwards (best match nearest the input), Up moves to the next match.
        // Either arrow starts at the best match.
        const forward = this.activeIndex < 0 || (list.classList.contains("up") ? e.key === "ArrowUp" : e.key === "ArrowDown");
        this.activeIndex = forward ? (this.activeIndex + 1) % n : (this.activeIndex - 1 + n) % n;
        paint();
      } else if (e.key === "Enter" && this.activeIndex >= 0 && !list.hidden) {
        // First Enter picks the highlighted suggestion; a second Enter (or the button) confirms the flight.
        e.preventDefault();
        choose(this.suggestions[this.activeIndex]!);
      } else if (e.key === "Escape") {
        close();
      }
    });
    list.addEventListener("pointerdown", (e) => e.preventDefault()); // keep input focus (and the keyboard) open
    list.addEventListener("click", (e) => {
      const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-code]");
      const c = li && COUNTRY_BY_CODE.get(li.dataset.code!);
      if (c) choose(c);
    });
    input.addEventListener("blur", () => window.setTimeout(close, 120));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void this.submit(input.value);
    });
    if (!window.matchMedia("(pointer: coarse)").matches) input.focus({ preventScroll: true });
  }

  /**
   * On phones the list opens upwards, above the input (the keyboard is below it). It is positioned
   * against the viewport so the scrolling panel can't clip it, with the best match nearest the
   * input. Wide screens drop it down as a normal dropdown.
   */
  private placeSuggestions(): void {
    const list = this.root.querySelector<HTMLElement>("#suggestions");
    const input = this.root.querySelector<HTMLElement>("#answer");
    if (!list || !input || list.hidden) return;
    if (window.matchMedia("(min-width: 960px)").matches) {
      list.classList.remove("up");
      list.removeAttribute("style");
      return;
    }
    const r = input.getBoundingClientRect();
    const vv = window.visualViewport;
    const top = (vv?.offsetTop ?? 0) + 6;
    list.classList.add("up");
    list.style.left = `${Math.round(r.left)}px`;
    list.style.width = `${Math.round(r.width)}px`;
    list.style.maxHeight = `${Math.max(96, Math.min(264, Math.floor(r.top - top - 6)))}px`;
    list.style.top = `${Math.round(r.top - 6 - list.offsetHeight)}px`;
  }

  private paintPreview(): void {
    const box = this.root.querySelector<HTMLElement>("#preview");
    if (!box) return;
    const c = this.selected;
    if (!c) {
      box.innerHTML = "";
      return;
    }
    const km = previewKm(this.state, c.code)!;
    const over = km - this.puzzle.rangeKm;
    box.innerHTML = `<span class="pv-name">${esc(c.name)} <i>→</i> ${esc(c.capital)}</span><span class="pv-km">${formatKm(km)}</span><span class="pv-flag ${over > 0 ? "bad" : "good"}">${over > 0 ? `✕ Out of range by ${formatKm(over)}` : "✓ In range"}</span>`;
  }

  private feedback(text: string, kind: "bad" | "warn"): void {
    const f = this.root.querySelector<HTMLElement>("#feedback");
    if (!f) return;
    f.className = `feedback ${kind} show`;
    f.innerHTML = `<span class="fb-icon" aria-hidden="true">${kind === "bad" ? "✕" : "!"}</span><span>${esc(text)}</span>`;
    const input = this.root.querySelector<HTMLElement>("#answer");
    if (input && !this.skipAnimations) {
      input.classList.remove("shake");
      void input.offsetWidth;
      input.classList.add("shake");
    }
    this.announce(text);
  }

  // ---- committing flights -----------------------------------------------------------------------------

  private async submit(text: string): Promise<void> {
    if (this.busy || this.state.status !== "playing") return;
    const country = this.selected ?? exactMatch(text);
    if (!country) {
      this.feedback(text.trim() ? "Pick a country from the list." : "Type a country first.", "warn");
      return;
    }
    track("flight_attempted", { puzzle: this.puzzle.id, flight: this.state.flights.length + 1, mode: this.mode });
    await this.handle(commitCountry(this.state, this.puzzle, country.code, Date.now()), country);
  }

  private async flyDirect(): Promise<void> {
    if (this.busy || this.state.status !== "playing") return;
    track("flight_attempted", { puzzle: this.puzzle.id, flight: this.state.flights.length + 1, mode: this.mode, direct: true });
    await this.handle(commitDirect(this.state, this.puzzle, Date.now()), null);
  }

  /** Holding costs a flight, so it takes a second, explicit tap. */
  private askHold(): void {
    if (this.busy || this.state.status !== "playing") return;
    const box = this.root.querySelector<HTMLElement>("#hold-confirm");
    if (!box) return;
    box.hidden = false;
    // Only ever a warning, never a reassurance: say so when holding here would end the chance of
    // arriving (and it wasn't already gone), so a skip is never a silent loss.
    const after = commitHold(this.state, this.puzzle, Date.now());
    const fatal = after.ok && canStillWin(this.state, this.puzzle) && (after.state.status !== "playing" || !canStillWin(after.state, this.puzzle));
    const warn = box.querySelector<HTMLElement>("#hold-warn");
    if (warn) {
      warn.hidden = !fatal;
      warn.textContent = fatal ? `Careful: holding here leaves ${this.puzzle.destination.city} out of reach.` : "";
    }
    box.querySelector<HTMLButtonElement>('[data-act="hold-go"]')?.focus({ preventScroll: true });
    box.scrollIntoView({ block: "nearest", behavior: this.skipAnimations ? "auto" : "smooth" });
  }

  private cancelHold(): void {
    const box = this.root.querySelector<HTMLElement>("#hold-confirm");
    if (box) box.hidden = true;
  }

  private async hold(): Promise<void> {
    if (this.busy || this.state.status !== "playing") return;
    track("flight_held", { puzzle: this.puzzle.id, flight: this.state.flights.length + 1, mode: this.mode });
    await this.handle(commitHold(this.state, this.puzzle, Date.now()), null);
  }

  private async handle(result: CommitResult, country: Country | null): Promise<void> {
    if (!result.ok) {
      this.state = result.state;
      this.persist();
      const e = result.evaluation;
      if (e.kind === "wrong") {
        track("invalid_answer_submitted", { puzzle: this.puzzle.id, flight: this.state.flights.length + 1, mode: this.mode, strikes: this.state.invalidAttempts });
        if (this.state.status === "lost") return this.emergencyLanding(e.reason);
        const left = strikesLeft(this.state);
        this.feedback(`${e.reason} ${left === 1 ? "Engine smoking: one more wrong answer and you're grounded." : `Engine damaged: ${left} more wrong answers and you're grounded.`} No flight used.`, "bad");
        if (country) this.map.showReject(country.code, "wrong");
        this.renderJourney();
        this.map.setDamage(this.state.invalidAttempts, false, !this.skipAnimations);
        this.engineHit(left);
        this.cue("wrong");
      } else if (e.kind === "outOfRange") {
        track("flight_out_of_range", { puzzle: this.puzzle.id, flight: this.state.flights.length + 1, mode: this.mode });
        this.feedback(`${country ? `${country.name} qualifies, but it` : "That"} is ${formatKm(e.km)} away: ${formatKm(e.over)} beyond your ${formatKm(this.puzzle.rangeKm)} range. No flight used.`, "warn");
        if (country) this.map.showReject(country.code, "far");
        this.cue("far");
      } else if (e.kind === "here" || e.kind === "directOnly") {
        this.feedback(e.reason, "warn");
      }
      return;
    }

    this.busy = true;
    this.state = result.state;
    this.persist(); // saved before the animation, so a refresh mid-flight can't lose or repeat the move
    const held = result.flight.kind === "hold";
    if (!held) track("flight_completed", { puzzle: this.puzzle.id, flight: this.state.flights.length, mode: this.mode, km: Math.round(result.flight.km) });
    const form = this.root.querySelector<HTMLElement>(".panel");
    form?.classList.add("flying");
    // Draw the pre-flight scene is already on the map; animate, then settle.
    await this.map.fly(result.flight, this.skipAnimations ? 0 : held ? HOLD_MS : FLIGHT_MS);
    form?.classList.remove("flying");
    this.selected = null;
    this.render(!this.skipAnimations);
    const left = flightsRemaining(this.state, this.puzzle);
    const where = held ? `Held at ${result.flight.to.label}` : `Landed in ${result.flight.to.label}`;
    this.announce(
      this.state.status === "won"
        ? `${where}. Destination reached.`
        : this.state.status === "lost"
          ? `${where}. No flights left, and ${this.puzzle.destination.city} is out of reach.`
          : `${where}. ${left} ${left === 1 ? "flight" : "flights"} left, ${formatKm(kmToDestination(this.state, this.puzzle))} to ${this.puzzle.destination.city}.`,
    );
    this.busy = false;
    this.hintLevel = 0;
    if (held && this.state.status === "playing") this.toast(`Holding. ${left} ${left === 1 ? "flight" : "flights"} left.`);
    this.cue(this.state.status === "won" ? "win" : this.state.status === "lost" ? "lose" : "land");
    if (this.state.status !== "playing") this.onFinished();
    else if (!window.matchMedia("(pointer: coarse)").matches) this.root.querySelector<HTMLInputElement>("#answer")?.focus({ preventScroll: true });
  }

  /** The last wrong answer: the plane comes down where it is and the trip ends. */
  private emergencyLanding(reason: string): void {
    this.groundedReason = `Last answer: ${reason}`;
    this.selected = null;
    this.render(false);
    this.map.setDamage(this.state.invalidAttempts, true, !this.skipAnimations);
    this.engineHit(0);
    this.announce(`${reason} Engine failure. Emergency landing in ${this.state.position.label}. The trip is over.`);
    this.cue("lose");
    this.onFinished();
  }

  private onFinished(): void {
    const summary = summarize(this.state, this.puzzle);
    save((p) => (p.stats = recordResult(p.stats, this.mode, this.dateKey, summary)));
    this.persisted = load();
    this.renderChrome();
    track("game_completed", {
      puzzle: this.puzzle.id,
      mode: this.mode,
      won: summary.won,
      flights: summary.flights,
      par: summary.parFlights,
      grade: summary.grade,
      holds: summary.holds,
      hints: hintsTaken(this.state),
      wrong: summary.invalidAttempts,
      grounded: summary.grounded,
      duration_s: Math.round(((this.state.completedAt ?? Date.now()) - this.state.startedAt) / 1000),
      session_s: sessionSeconds(),
    });
    track(summary.won ? "game_won" : "game_lost", { puzzle: this.puzzle.id, mode: this.mode, flights: summary.flights, ...(summary.grounded ? { grounded: true } : {}) });
    window.setTimeout(() => void this.openResult(), this.skipAnimations ? 150 : 700);
  }

  // ---- clicks -----------------------------------------------------------------------------------------

  private onClick(e: Event): void {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-act],[data-mode],[data-level]");
    if (!t) return;
    if (t.dataset.level) return this.setLevel(t.dataset.level as FreeLevel, this.root);
    if (t.dataset.mode) {
      if (this.busy) return;
      if (t.dataset.mode === "daily" && this.mode !== "daily") this.loadDaily();
      else if (t.dataset.mode === "free" && this.mode !== "free") this.loadFree();
      return;
    }
    switch (t.dataset.act) {
      case "direct": return void this.flyDirect();
      case "result": return void this.openResult();
      case "best": return this.showBestRoute();
      case "to-free": return this.loadFree();
      case "to-daily": return this.busy ? undefined : this.loadDaily();
      case "hint": return this.takeHint();
      case "hold": return this.askHold();
      case "hold-go": return void this.hold();
      case "hold-x": return this.cancelHold();
      case "pick-go": return void this.pickGo();
      case "pick-x": return this.hidePick();
      case "new-free": return this.loadFree(undefined, true);
      case "stats": return this.openStats();
      case "help": return this.openHelp(false);
      case "settings": return this.openSettings();
      case "range": {
        const next = !this.persisted.settings.showRange;
        save((p) => (p.settings = { ...p.settings, showRange: next }));
        t.setAttribute("aria-pressed", String(next));
        this.map.setShowRange(next);
        return;
      }
      case "recenter": return this.map.recenter();
      case "zoom-in": return this.map.zoomBy(1.5);
      case "zoom-out": return this.map.zoomBy(1 / 1.5);
    }
  }

  // ---- dialogs ----------------------------------------------------------------------------------------

  private dialog(title: string, html: string, cls = ""): HTMLDialogElement {
    const d = document.createElement("dialog");
    d.className = `dlg ${cls}`;
    d.setAttribute("aria-label", title);
    d.innerHTML = `<div class="dlg-body">${html}</div><button type="button" class="dlg-close" aria-label="Close">${icon("x")}</button>`;
    d.addEventListener("click", (e) => {
      if (e.target === d || (e.target as HTMLElement).closest(".dlg-close")) d.close();
    });
    d.addEventListener("close", () => d.remove());
    document.body.appendChild(d);
    d.showModal();
    return d;
  }

  private openHelp(first: boolean): void {
    const p = this.puzzle;
    this.dialog(
      "How to play",
      `<h2>${first ? "Welcome aboard" : "How to play"}</h2>
       <p class="lead">Reach your destination in ${p.maxFlights} flights. Each answer determines where you land.</p>
       <ol class="steps">
         <li><b>Answer the question.</b> Name a country that fits. Your plane flies to its capital.</li>
         <li><b>Mind your range.</b> No hop can be longer than ${p.rangeKm.toLocaleString("en-US")} km. A correct country that's too far away won't count, but it costs you nothing.</li>
         <li><b>Don't guess blindly.</b> A wrong answer damages your engine. After ${MAX_STRIKES} wrong answers you make an emergency landing and the trip is over.</li>
         <li><b>Think ahead.</b> Every valid answer isn't an equally good one. The next question is shown on the map: land somewhere that sets it up.</li>
         <li><b>Shortcut home.</b> Once the destination is within range, fly straight there, with no question needed.</li>
         <li><b>Stuck?</b> Take a hint, or hold position to skip a question. Holding uses a flight.</li>
       </ol>
       <p class="fine">Match <b>par</b>, the fewest flights the route allows, to fly as Captain. Watch the engine lights: each wrong answer puts one out.</p>
       <button type="button" class="go primary wide" data-close>${first ? "Take off" : "Got it"}</button>`,
    ).addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("[data-close]")) (e.currentTarget as HTMLDialogElement).close();
    });
  }

  private openStats(): void {
    const s = this.persisted.stats;
    const streak = activeStreak(s, utcDateKey(Date.now()));
    const cell = (n: string | number, l: string): string => `<div class="stat"><b>${n}</b><span>${l}</span></div>`;
    this.dialog(
      "Statistics",
      `<h2>Your flight log</h2>
       <div class="stats">
         ${cell(s.dailyPlayed, "Dailies flown")}
         ${cell(s.dailyWon, "Destinations reached")}
         ${cell(streak, "Current streak")}
         ${cell(s.bestStreak, "Best streak")}
         ${cell(s.bestFlights ?? "—", "Fewest flights")}
         ${cell(s.bestEfficiency === null ? "—" : `${Math.round(s.bestEfficiency * 100)}%`, "Best efficiency")}
       </div>
       <p class="fine">Free Flight: ${s.freeWon} reached of ${s.freePlayed} flown. Your streak counts each UTC day you complete the daily. Stats live on this device.</p>
       <p class="fine from"><a href="https://locato.quest" data-promo>From the creator of Locato →</a> · <button type="button" class="linkish inline" data-settings>Settings</button></p>`,
    ).addEventListener("click", (e) => {
      const d = e.currentTarget as HTMLDialogElement;
      if ((e.target as HTMLElement).closest("[data-settings]")) {
        d.close();
        this.openSettings();
      }
      if ((e.target as HTMLElement).closest("[data-promo]")) track("locato_cross_promotion_clicked", { from: "stats" });
    });
  }

  private openSettings(): void {
    const s = this.persisted.settings;
    const optedOut = ((): boolean => {
      try {
        return localStorage.getItem("jetto.analytics.optout") === "1";
      } catch {
        return false;
      }
    })();
    const d = this.dialog(
      "Settings",
      `<h2>Settings</h2>
       <label class="check"><input type="checkbox" id="set-skip" ${s.skipAnimations ? "checked" : ""}/><span><b>Skip flight animations</b><small>Planes jump straight to their destination. Always on if your device asks for reduced motion.</small></span></label>
       <label class="check"><input type="checkbox" id="set-haptics" ${s.haptics ? "checked" : ""}/><span><b>Vibration</b><small>A short buzz when you land or answer wrongly, on devices that support it.</small></span></label>
       <label class="check"><input type="checkbox" id="set-sound" ${s.sound ? "checked" : ""}/><span><b>Sound effects</b><small>Soft tones for landings, wrong answers and arrivals.</small></span></label>
       <label class="check"><input type="checkbox" id="set-optout" ${optedOut ? "checked" : ""}/><span><b>Don't share anonymous usage data</b><small>Jetto counts visits and finished games, never who you are. See the privacy page.</small></span></label>`,
    );
    $<HTMLInputElement>(d, "#set-skip").addEventListener("change", (e) => save((p) => (p.settings = { ...p.settings, skipAnimations: (e.target as HTMLInputElement).checked })));
    $<HTMLInputElement>(d, "#set-haptics").addEventListener("change", (e) => save((p) => (p.settings = { ...p.settings, haptics: (e.target as HTMLInputElement).checked })));
    $<HTMLInputElement>(d, "#set-sound").addEventListener("change", (e) => {
      save((p) => (p.settings = { ...p.settings, sound: (e.target as HTMLInputElement).checked }));
      if ((e.target as HTMLInputElement).checked) cue("land", { haptics: false, sound: true });
    });
    $<HTMLInputElement>(d, "#set-optout").addEventListener("change", (e) => {
      try {
        if ((e.target as HTMLInputElement).checked) localStorage.setItem("jetto.analytics.optout", "1");
        else localStorage.removeItem("jetto.analytics.optout");
      } catch {
        /* ignore */
      }
    });
    this.persisted = load();
  }

  private async openResult(): Promise<void> {
    if (this.state.status === "playing") return;
    const summary = summarize(this.state, this.puzzle);
    await ensureFonts();
    const streak = this.mode === "daily" ? activeStreak(this.persisted.stats, this.dateKey) : null;
    const heading = this.mode === "daily" ? `Daily #${three(dailyNumber(this.dateKey))}` : "Free Flight";
    const d = this.dialog(
      "Your boarding pass",
      `<p class="verdict ${summary.won ? "good" : ""}">${esc(this.verdict(summary))}</p>
       <canvas class="pass-canvas" aria-label="${esc(this.passAlt(summary))}" role="img"></canvas>
       <p class="sr-only">${esc(this.passAlt(summary))}</p>
       <label class="check small"><input type="checkbox" id="reveal"/><span>Show my route's countries in the image</span></label>
       <div class="share-row">
         <button type="button" class="go primary" data-share="text">${icon("share")}Share result</button>
         <button type="button" class="go" data-share="image">${icon("image")}Share image</button>
       </div>
       <div class="again">
         ${this.mode === "daily" ? `<p class="next">Next daily flight in <b class="mono countdown2">${formatCountdown(msUntilNextUtcMidnight(Date.now()))}</b></p><button type="button" class="go wide" data-again>Play Free Flight</button>` : `${this.levelPickerHtml()}<button type="button" class="go wide primary" data-again>Another flight</button>`}
       </div>
       <p class="fine from"><a href="https://locato.quest" data-promo>From the creator of Locato →</a></p>`,
      "result",
    );
    const canvas = $<HTMLCanvasElement>(d, ".pass-canvas");
    const draw = (): void => renderPass(canvas, { puzzle: this.puzzle, state: this.state, summary, heading, revealRoute: this.revealRoute, streak });
    draw();
    const timer = window.setInterval(() => {
      const c = d.querySelector<HTMLElement>(".countdown2");
      if (c) c.textContent = formatCountdown(msUntilNextUtcMidnight(Date.now()));
    }, 1000);
    d.addEventListener("close", () => clearInterval(timer));
    $<HTMLInputElement>(d, "#reveal").addEventListener("change", (e) => {
      this.revealRoute = (e.target as HTMLInputElement).checked;
      draw();
    });
    d.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      const lvl = t.closest<HTMLElement>("[data-level]");
      if (lvl) this.setLevel(lvl.dataset.level as FreeLevel, d);
      const share = t.closest<HTMLElement>("[data-share]");
      if (share) void this.share(share.dataset.share as "text" | "image", canvas, summary);
      if (t.closest("[data-again]")) {
        d.close();
        if (this.mode === "daily") this.loadFree();
        else this.loadFree(undefined, true);
      }
      if (t.closest("[data-promo]")) track("locato_cross_promotion_clicked", { from: "result" });
    });
  }

  /** One line above the pass: celebrate a par run, nudge toward par otherwise. */
  private verdict(s: Summary): string {
    if (s.grounded) return `Engine failure. ${MAX_STRIKES} wrong answers brought your plane down.`;
    if (!s.won) return `So close. Par for this route was ${s.parFlights} flights.`;
    if (s.flights <= s.parFlights) return `Captain! You matched par: ${s.flights} flights is the best this route allows.`;
    return `You made it! Par was ${s.parFlights} flights. Can you find the shorter way?`;
  }

  private passAlt(s: Summary): string {
    return s.won
      ? `Boarding pass: ${this.puzzle.start.city} to ${this.puzzle.destination.city}. Destination reached in ${s.flights} of ${s.maxFlights} flights, ${s.km} kilometres${s.efficiency !== null ? `, ${Math.round(s.efficiency * 100)} percent route efficiency` : ""}.`
      : `Boarding pass: ${this.puzzle.start.city} to ${this.puzzle.destination.city}. ${s.grounded ? `Emergency landing after ${s.invalidAttempts} wrong answers, ` : "Ended "}${s.remainingKm} kilometres short after ${s.flights} flights.`;
  }

  private async share(kind: "text" | "image", canvas: HTMLCanvasElement, summary: Summary): Promise<void> {
    const text = shareText(this.puzzle, summary, this.mode === "daily" ? dailyNumber(this.dateKey) : null);
    try {
      if (kind === "image") {
        const blob = await passBlob(canvas);
        if (!blob) throw new Error("no image");
        const file = new File([blob], "jetto-result.png", { type: "image/png" });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], text });
          track("result_shared", { method: "image-share", mode: this.mode });
        } else {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = "jetto-result.png";
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
          track("result_shared", { method: "image-download", mode: this.mode });
          this.toast("Image saved.");
        }
        return;
      }
      if (navigator.share) {
        await navigator.share({ text });
        track("result_shared", { method: "text-share", mode: this.mode });
      } else {
        await navigator.clipboard.writeText(text);
        track("result_shared", { method: "text-copy", mode: this.mode });
        this.toast("Result copied. Paste it anywhere.");
      }
    } catch (err) {
      if ((err as DOMException)?.name === "AbortError") return; // the player closed the share sheet
      try {
        await navigator.clipboard.writeText(text);
        track("result_shared", { method: "text-copy", mode: this.mode });
        this.toast("Result copied. Paste it anywhere.");
      } catch {
        this.toast("Couldn't share. Try a screenshot instead.");
      }
    }
  }

  // ---- tap a country on the map to fly there -----------------------------------------------------------

  /** A map tap: offer a "fly there" card with the distance. It never says whether the answer is right. */
  private pick(code: string): void {
    const s = this.state;
    const p = this.puzzle;
    const c = COUNTRY_BY_CODE.get(code);
    if (!c || this.busy || s.status !== "playing") return this.hidePick();
    const toDestination = code === p.destination.countryCode && canFlyDirect(s, p);
    const idx = currentConstraintIndex(s, p);
    if (code === s.position.countryCode || (idx === null && !toDestination)) return this.hidePick();
    const km = toDestination ? kmToDestination(s, p) : previewKm(s, code)!;
    const over = km - p.rangeKm;
    this.picked = toDestination ? "direct" : code;
    const card = $(this.root, "#pick");
    card.innerHTML = `
      <div class="pick-info"><b>${esc(c.name)}</b><span>${toDestination ? `Fly direct to ${esc(p.destination.city)}` : esc(c.capital)} · ${formatKm(km)}</span>
      <em class="${over > 0 ? "bad" : "good"}">${over > 0 ? `✕ Out of range by ${formatKm(over)}` : "✓ In range"}</em></div>
      <button type="button" class="go primary" data-act="pick-go" ${over > 0 ? "disabled" : ""}>Fly here</button>
      <button type="button" class="pick-x" data-act="pick-x" aria-label="Dismiss">${icon("x")}</button>`;
    card.hidden = false;
    track("map_country_picked", { puzzle: this.puzzle.id, mode: this.mode });
  }

  private hidePick(): void {
    this.picked = null;
    const card = this.root.querySelector<HTMLElement>("#pick");
    if (card) card.hidden = true;
  }

  private async pickGo(): Promise<void> {
    const target = this.picked;
    this.hidePick();
    if (!target) return;
    if (target === "direct") return this.flyDirect();
    const c = COUNTRY_BY_CODE.get(target);
    if (!c) return;
    this.selected = c;
    const input = this.root.querySelector<HTMLInputElement>("#answer");
    if (input) input.value = c.name;
    await this.submit(c.name);
  }

  // ---- hints ------------------------------------------------------------------------------------------

  private takeHint(): void {
    if (this.busy || this.state.status !== "playing") return;
    const hint = hintFor(this.state, this.puzzle, this.hintLevel + 1);
    if (!hint) return;
    if (hint.level > this.hintLevel) {
      this.hintLevel = hint.level;
      this.state = withHint(this.state);
      this.persist();
      track("hint_used", { puzzle: this.puzzle.id, flight: this.state.flights.length + 1, level: hint.level, mode: this.mode });
    }
    $(this.root, "#hint-text").textContent = hint.text;
    $(this.root, "#hint-label").textContent = hint.more ? "Another hint?" : "Hint shown";
    this.announce(hint.text);
  }

  private cue(kind: Cue): void {
    const s = this.persisted.settings;
    cue(kind, { haptics: s.haptics, sound: s.sound });
  }

  // ---- small helpers ----------------------------------------------------------------------------------

  private announce(text: string): void {
    const a = this.root.querySelector<HTMLElement>("#announce");
    if (a) a.textContent = text;
  }

  private toast(text: string): void {
    const t = this.root.querySelector<HTMLElement>("#toast");
    if (!t) return;
    t.textContent = text;
    t.classList.add("show");
    window.setTimeout(() => t.classList.remove("show"), 2600);
  }
}

function icon(name: string): string {
  const paths: Record<string, string> = {
    stats: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
    ring: '<circle cx="12" cy="12" r="8" stroke-dasharray="3 3"/><circle cx="12" cy="12" r="1.6"/>',
    target: '<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    share: '<path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5-5 4 4 3-3 4 4"/>',
    bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    hold: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/>',
    engine: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.8"/><path d="M12 10.2C11 7 12 4.5 14.5 3.6M13.8 12c3.2-1 5.7 0 6.6 2.5M12 13.8c1 3.2 0 5.7-2.5 6.6M10.2 12c-3.2 1-5.7 0-6.6-2.5"/>',
  };
  return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? ""}</svg>`;
}
