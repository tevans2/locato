import mapData from "../data/map.json";
import { COUNTRY_BY_CODE } from "../engine/countries";
import { arcPoints, destinationPoint, distanceKm, nearestLng, type LatLng } from "../engine/geo";
import type { Flight, GameState } from "../engine/game";
import { projectMiller, WORLD_BOTTOM, WORLD_TOP, WORLD_WIDTH } from "../engine/projection";
import type { Puzzle } from "../engine/types";

const NS = "http://www.w3.org/2000/svg";
const COPIES = [-2, -1, 0, 1, 2];
const MIN_WIDTH = 28;
const MAX_WIDTH = WORLD_WIDTH * 1.6;

interface View {
  cx: number;
  cy: number;
  w: number;
}

const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, parent?: Element): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent?.appendChild(node);
  return node;
};

const project = (p: LatLng): [number, number] => projectMiller(p.lat, p.lng);
export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

const ease = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/**
 * The map is the game: a dark stylised world with the current position, the destination, the
 * flown route and a range ring. Everything is SVG in "degree units" (see engine/projection), so
 * it repeats every 360 units and routes that cross the date line just keep going east or west.
 *
 * Two stacked SVGs share one camera: the base (ocean, graticule, countries: thousands of paths) and the
 * overlay on top (capitals, range, routes, markers, plane). Camera animations move the base as a GPU
 * layer (a CSS transform, committed to its viewBox when they end) while the light overlay follows
 * frame by frame, and the plane's flight only repaints the overlay. Redrawing the whole world every
 * frame is what made animations stutter on large, high-density screens.
 */
export class FlightMap {
  private readonly svg: SVGSVGElement;
  /** The overlay layer, above `svg`; it never takes pointer events (taps reach the countries below). */
  private readonly top: SVGSVGElement;
  /** The range ring: a filled area and its dashed edge (the edge never runs along the map's top or bottom). */
  private readonly rangeFill: SVGPathElement;
  private readonly world: SVGGElement;
  private readonly overlay: SVGGElement;
  private readonly rangeRing: SVGPathElement;
  private readonly routes: SVGGElement;
  private readonly markers: SVGGElement;
  private readonly plane: SVGGElement;
  /** The plane's body and smoke, inside `plane` (whose transform places it), so it can shake on its own. */
  private readonly airframe: SVGGElement;
  private readonly trail: SVGPathElement;
  private readonly label: HTMLDivElement;
  private capitals!: SVGGElement;
  /** The capital dots themselves, drawn on the base layer: ~1,000 dots are too costly to redraw every frame. */
  private capitalDots!: SVGGElement;
  /** Visited countries and the destination, outlined on the overlay so the base layer never repaints mid-game. */
  private highlights!: SVGGElement;
  private reach!: SVGPathElement;
  private reject!: SVGGElement;
  private lastTap = { t: 0, x: 0, y: 0 };

  private view: View = { cx: 0, cy: 0, w: 200 };
  /** The view the base layer is actually drawn at; during a camera animation it lags `view` and a transform covers the difference. */
  private baseView: View = { cx: 0, cy: 0, w: 200 };
  private pixelWidth = 1;
  private pixelHeight = 1;
  private auto = true;
  private viewAnim = 0;
  private puzzle: Puzzle | null = null;
  private showRange = true;
  private labelTimer = 0;
  private resizeObserver: ResizeObserver;
  /** Screen space covered by overlays (question bar, tools), so framing keeps the route clear of it. */
  private insets: () => Insets = () => ({ top: 0, right: 0, bottom: 0, left: 0 });

  /** Unwrapped (continuous-longitude) positions: start, then the landing of each flight. */
  private track: LatLng[][] = [];
  private current: LatLng = { lat: 0, lng: 0 };
  private destination: LatLng = { lat: 0, lng: 0 };
  private visited = new Set<string>();

  constructor(private readonly host: HTMLElement, private readonly onCountryTap?: (code: string) => void) {
    host.classList.add("map");
    this.svg = el("svg", { class: "map-svg", role: "img", preserveAspectRatio: "xMidYMid slice" });
    this.svg.setAttribute("aria-label", "World map showing your flight path");
    host.appendChild(this.svg);
    this.top = el("svg", { class: "map-svg map-top", "aria-hidden": "true", preserveAspectRatio: "xMidYMid slice" });
    host.appendChild(this.top);

    // Ocean, graticule and equator are drawn once, wide enough for any pan.
    el("rect", { class: "ocean", x: -1200, y: WORLD_TOP - 200, width: 2400, height: WORLD_BOTTOM - WORLD_TOP + 400 }, this.svg);
    const grid = el("g", { class: "graticule" }, this.svg);
    for (let lat = -60; lat <= 60; lat += 30) {
      const [, y] = projectMiller(lat, 0);
      el("line", { x1: -1200, x2: 1200, y1: y, y2: y, class: lat === 0 ? "equator" : "" }, grid);
    }
    for (let lng = -1080; lng <= 1080; lng += 30) el("line", { x1: lng, x2: lng, y1: WORLD_TOP, y2: WORLD_BOTTOM }, grid);

    this.world = el("g", { class: "world" }, this.svg);
    for (const copy of COPIES) {
      const g = el("g", { transform: `translate(${copy * WORLD_WIDTH} 0)` }, this.world);
      for (const shape of mapData.shapes) {
        const path = el("path", { d: shape.d, class: "land", "data-code": shape.code }, g);
        path.setAttribute("fill-rule", "evenodd");
      }
    }

    this.overlay = el("g", { class: "overlay" }, this.top);
    this.highlights = el("g", { class: "highlights" }, this.overlay);
    this.drawCapitals();
    const range = el("g", { class: "range" }, this.overlay);
    this.rangeFill = el("path", { class: "range-fill" }, range);
    this.rangeRing = el("path", { class: "range-ring" }, range);
    this.routes = el("g", { class: "routes" }, this.overlay);
    this.trail = el("path", { class: "trail" }, this.overlay);
    this.reject = el("g", { class: "reject" }, this.overlay);
    this.markers = el("g", { class: "markers" }, this.overlay);
    this.plane = el("g", { class: "plane", visibility: "hidden" }, this.overlay);
    this.airframe = el("g", { class: "airframe" }, this.plane);
    // Smoke from the tail (the plane points up, its tail at y = 12): shown once the engine is damaged.
    const smoke = el("g", { class: "smoke" }, this.airframe);
    for (const [cx, cy, r, delay] of [[0, 18, 4, 0], [2.5, 28, 5.5, 0.35], [-2, 39, 7, 0.7], [1, 51, 8.5, 1.05]] as const) el("circle", { cx, cy, r, style: `animation-delay: ${delay}s` }, smoke);
    // Flames from the engines (under the wings) once it's critical.
    const fire = el("g", { class: "fire" }, this.airframe);
    for (const x of [-6, 6]) el("path", { d: `M${x - 2.2} 3 Q${x} 14 ${x} 16 Q${x} 14 ${x + 2.2} 3 Z`, class: "flame" }, fire);
    el("path", { class: "plane-body", d: "M0,-12 C1.2,-12 2,-10 2,-8 L2,-3 L11,2 L11,4.5 L2,2.5 L2,8 L5,10 L5,12 L0,11 L-5,12 L-5,10 L-2,8 L-2,2.5 L-11,4.5 L-11,2 L-2,-3 L-2,-8 C-2,-10 -1.2,-12 0,-12 Z" }, this.airframe);

    this.label = document.createElement("div");
    this.label.className = "map-label";
    this.label.setAttribute("aria-hidden", "true");
    host.appendChild(this.label);

    this.bindGestures();
    this.resizeObserver = new ResizeObserver(() => this.measure());
    this.resizeObserver.observe(host);
    this.measure();
  }

  destroy(): void {
    this.resizeObserver.disconnect();
    cancelAnimationFrame(this.viewAnim);
  }

  // ---- public API -------------------------------------------------------------------------------------

  setInsets(fn: () => Insets): void {
    this.insets = fn;
  }

  setShowRange(show: boolean): void {
    this.showRange = show;
    this.drawRange();
    this.drawReach();
  }

  /** Redraw the whole static scene for a game state (no animation). */
  setState(puzzle: Puzzle, state: GameState, animateView = false): void {
    this.puzzle = puzzle;
    this.track = [];
    let lng = puzzle.start.lng;
    let from: LatLng = { lat: puzzle.start.lat, lng };
    for (const flight of state.flights) {
      const arc = arcPoints(from, flight.to);
      this.track.push(arc);
      from = arc[arc.length - 1]!;
      lng = from.lng;
    }
    this.current = from;
    this.destination = { lat: puzzle.destination.lat, lng: nearestLng(puzzle.destination.lng, this.current.lng) };
    this.visited = new Set([puzzle.start.countryCode, ...state.flights.map((f) => f.to.countryCode)]);
    this.drawStatic(state);
    this.setDamage(state.invalidAttempts, state.grounded === true, false);
    if (this.auto) this.fit(animateView);
  }

  /**
   * Show the engine's condition on the plane: smoke after the first wrong answer, more after the second,
   * and a red, smoking plane once it's grounded. `jolt` gives it a shake for a fresh hit.
   */
  setDamage(strikes: number, grounded: boolean, jolt: boolean): void {
    const level = grounded ? 0 : Math.min(strikes, 2);
    this.svg.closest(".map-wrap")?.classList.toggle("critical", level === 2);
    this.plane.classList.toggle("dmg-1", level === 1);
    this.plane.classList.toggle("dmg-2", level === 2);
    this.plane.classList.toggle("grounded", grounded);
    if (!jolt) return;
    this.airframe.classList.remove("jolt");
    void this.airframe.getBoundingClientRect();
    this.airframe.classList.add("jolt");
  }

  /** Animate one flight. `before` is the state prior to the flight; call setState afterwards to settle. */
  async fly(flight: Flight, durationMs: number): Promise<void> {
    this.auto = true;
    const from = this.current;
    if (flight.kind === "hold") return this.circle(durationMs);
    const arc = arcPoints(from, flight.to);
    const end = arc[arc.length - 1]!;
    if (durationMs <= 0) return;

    // Frame both ends of the flight first.
    await this.animateViewTo(this.boundsView([from, end, this.destination]), Math.min(450, durationMs));

    const pts = arc.map(project);
    const lengths = [0];
    for (let i = 1; i < pts.length; i++) lengths.push(lengths[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
    const total = lengths[lengths.length - 1]!;

    this.plane.classList.remove("parked");
    this.plane.setAttribute("visibility", "visible");
    (this.rangeRing.parentNode as SVGGElement).style.opacity = "0";
    await new Promise<void>((resolve) => {
      const t0 = performance.now();
      const step = (now: number): void => {
        const t = Math.min(1, (now - t0) / durationMs);
        const d = ease(t) * total;
        let i = 1;
        while (i < lengths.length - 1 && lengths[i]! < d) i++;
        const seg = lengths[i]! - lengths[i - 1]! || 1;
        const f = (d - lengths[i - 1]!) / seg;
        const x = pts[i - 1]![0] + (pts[i]![0] - pts[i - 1]![0]) * f;
        const y = pts[i - 1]![1] + (pts[i]![1] - pts[i - 1]![1]) * f;
        const angle = (Math.atan2(pts[i]![0] - pts[i - 1]![0], -(pts[i]![1] - pts[i - 1]![1])) * 180) / Math.PI;
        const k = this.unit();
        // A gentle lift: the plane grows a touch mid-flight, like a take-off and landing.
        const lift = 1 + 0.35 * Math.sin(Math.PI * t);
        this.plane.setAttribute("transform", `translate(${x} ${y}) rotate(${angle}) scale(${k * 0.9 * lift})`);
        const done = pts.slice(0, i).concat([[x, y]]);
        this.trail.setAttribute("d", "M" + done.map(([px, py]) => `${px.toFixed(2)} ${py.toFixed(2)}`).join("L"));
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    this.trail.setAttribute("d", "");
    (this.rangeRing.parentNode as SVGGElement).style.opacity = "";
  }

  /** A holding pattern: one loop around the current position, ending where it started. */
  private async circle(durationMs: number): Promise<void> {
    if (durationMs <= 0) return;
    const [x0, y0] = project(this.current);
    const k = this.unit();
    const r = 9 * k;
    const heading = this.lastHeading();
    // Loop to the plane's right: the centre sits perpendicular to its heading.
    const h = (heading * Math.PI) / 180;
    const cx = x0 + Math.cos(h) * r;
    const cy = y0 + Math.sin(h) * r;
    const a0 = Math.atan2(y0 - cy, x0 - cx);
    this.plane.classList.remove("parked");
    await new Promise<void>((resolve) => {
      const t0 = performance.now();
      const step = (now: number): void => {
        const t = Math.min(1, (now - t0) / durationMs);
        const a = a0 + ease(t) * Math.PI * 2;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        const angle = (a * 180) / Math.PI + 180;
        this.plane.setAttribute("transform", `translate(${x} ${y}) rotate(${angle}) scale(${k * 0.9})`);
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  }

  /** The heading of the last real (non-hold) flight, or a default for the start. */
  private lastHeading(): number {
    for (let i = this.track.length - 1; i >= 0; i--) {
      const arc = this.track[i]!;
      if (arc.length > 1 && (arc[0]!.lat !== arc[arc.length - 1]!.lat || arc[0]!.lng !== arc[arc.length - 1]!.lng)) {
        return this.headingBetween(arc[arc.length - 2]!, arc[arc.length - 1]!);
      }
    }
    return 70;
  }

  /** Re-fit the camera to the current position and destination. */
  recenter(animated = true): void {
    this.auto = true;
    this.fit(animated);
  }

  /** Zoom around a screen point, so the thing under your finger stays put. */
  zoomAt(clientX: number, clientY: number, factor: number): void {
    this.auto = false;
    const r = this.host.getBoundingClientRect();
    const k = this.unit();
    const w = this.clampW(this.view.w / factor);
    const px = clientX - r.left - r.width / 2;
    const py = clientY - r.top - r.height / 2;
    const k2 = w / this.pixelWidth;
    this.setView({ cx: this.view.cx + px * (k - k2), cy: this.view.cy + py * (k - k2), w });
  }

  zoomBy(factor: number): void {
    this.auto = false;
    this.setView({ ...this.view, w: this.clampW(this.view.w / factor) });
  }

  // ---- drawing ----------------------------------------------------------------------------------------

  private drawStatic(state: GameState): void {
    this.highlights.replaceChildren();
    const home = this.puzzle?.destination.countryCode;
    for (const shape of mapData.shapes) {
      const kind = [this.visited.has(shape.code) ? "visited" : "", shape.code === home ? "home" : ""].filter(Boolean).join(" ");
      if (!kind) continue;
      for (const copy of COPIES) el("path", { d: shape.d, class: `hl ${kind}`, transform: `translate(${copy * WORLD_WIDTH} 0)`, "fill-rule": "evenodd" }, this.highlights);
    }

    this.routes.replaceChildren();
    this.track.forEach((arc, i) => {
      const flight = state.flights[i];
      if (flight?.kind === "hold") return;
      el("path", { class: `route ${flight?.kind === "direct" ? "direct" : ""}`, d: this.pathOf(arc) }, this.routes);
    });

    this.markers.replaceChildren();
    const puzzle = this.puzzle!;
    // Stops along the way (landing points of earlier flights) and the start.
    const stops: { p: LatLng; label: string }[] = [{ p: this.track[0]?.[0] ?? this.current, label: puzzle.start.code }];
    this.track.forEach((arc, i) => {
      if (i < this.track.length - 1 && state.flights[i]!.kind !== "hold") stops.push({ p: arc[arc.length - 1]!, label: state.flights[i]!.to.countryCode });
    });
    for (const s of stops) this.marker(s.p, "stop", s.label);
    this.marker(this.destination, "destination", puzzle.destination.code);
    this.marker(this.current, "current", this.track.length ? state.flights.at(-1)!.to.label : puzzle.start.code, true);
    this.reject.replaceChildren();
    this.drawRange();
    this.drawReach();
    this.applyScale();
    this.placePlane();
  }

  private placePlane(): void {
    const [x, y] = project(this.current);
    const heading = this.lastHeading();
    this.plane.setAttribute("transform", `translate(${x} ${y}) rotate(${heading}) scale(${this.unit() * 0.9})`);
    this.plane.setAttribute("visibility", "visible");
    this.plane.classList.add("parked");
  }

  private headingBetween(a: LatLng, b: LatLng): number {
    const [ax, ay] = project(a);
    const [bx, by] = project(b);
    return (Math.atan2(bx - ax, -(by - ay)) * 180) / Math.PI;
  }

  private marker(p: LatLng, kind: "stop" | "destination" | "current", label: string, pulse = false): void {
    const [x, y] = project(p);
    const g = el("g", { class: `marker ${kind}`, "data-x": x, "data-y": y }, this.markers);
    if (pulse) el("circle", { class: "ping", r: 10 }, g);
    if (kind === "destination") {
      el("circle", { class: "dest-ring", r: 9 }, g);
      el("circle", { class: "dest-dot", r: 4 }, g);
    } else if (kind === "current") {
      el("circle", { class: "cur-dot", r: 5 }, g);
    } else {
      el("circle", { class: "stop-dot", r: 3.2 }, g);
    }
    const t = el("text", { class: "marker-label", x: 12, y: 4 }, g);
    t.textContent = label;
  }

  /**
   * Every capital is a dot (a zero-length round-capped line with a non-scaling stroke, so one path
   * covers all of them at a constant on-screen size). Names appear once you zoom in. The dots are on the
   * base layer (static); the reachable ones and the names are on the overlay.
   */
  private drawCapitals(): void {
    const group = el("g", { class: "capitals" }, this.overlay);
    const base = el("g", { class: "capitals" }, this.svg);
    const labels = el("g", { class: "capital-labels" }, group);
    let d = "";
    for (const copy of COPIES) {
      for (const c of COUNTRY_BY_CODE.values()) {
        const [x, y] = projectMiller(c.lat, c.lng);
        const px = (x + copy * WORLD_WIDTH).toFixed(2);
        d += `M${px} ${y.toFixed(2)}h0`;
        const t = el("text", { class: "capital-label", x: px, y: y.toFixed(2) }, labels);
        t.textContent = c.capital;
      }
    }
    el("path", { class: "capital-dots", d }, base);
    this.reach = el("path", { class: "capital-dots reach" }, group);
    this.capitals = group;
    this.capitalDots = base;
  }

  private pathOf(points: LatLng[]): string {
    return "M" + points.map(project).map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L");
  }

  /** Brighten the capitals the plane can reach from here, so range is something you can see. */
  private drawReach(): void {
    const on = !!this.puzzle && this.showRange;
    this.capitals.classList.toggle("reach-on", on);
    this.capitalDots.classList.toggle("reach-on", on);
    if (!on) {
      this.reach.setAttribute("d", "");
      return;
    }
    let d = "";
    for (const c of COUNTRY_BY_CODE.values()) {
      if (c.code === this.puzzle!.start.countryCode && this.track.length === 0) continue;
      if (distanceKm(this.current, c) > this.puzzle!.rangeKm) continue;
      const [x, y] = projectMiller(c.lat, c.lng);
      for (const copy of COPIES) d += `M${(x + copy * WORLD_WIDTH).toFixed(2)} ${y.toFixed(2)}h0`;
    }
    this.reach.setAttribute("d", d);
  }

  /**
   * Show a rejected answer: a red cross on its capital, plus a dashed line when it was simply too far.
   * Cleared by the next redraw. Pans out to include it when it is off-screen.
   */
  showReject(countryCode: string, kind: "wrong" | "far"): void {
    const c = COUNTRY_BY_CODE.get(countryCode);
    if (!c || !this.puzzle) return;
    this.reject.replaceChildren();
    const at = { lat: c.lat, lng: nearestLng(c.lng, this.current.lng) };
    const [x, y] = project(at);
    if (kind === "far") {
      const [cx, cy] = project(this.current);
      el("line", { class: "reject-line", x1: cx, y1: cy, x2: x, y2: y }, this.reject);
    }
    const g = el("g", { class: `marker reject-mark ${kind}`, "data-x": x, "data-y": y }, this.reject);
    el("circle", { class: "reject-bg", r: 8 }, g);
    el("path", { class: "reject-x", d: "M-3.5 -3.5L3.5 3.5M3.5 -3.5L-3.5 3.5" }, g);
    const t = el("text", { class: "marker-label reject-label", x: 12, y: 4 }, g);
    t.textContent = c.name;
    this.applyScale();
    const w = this.view.w;
    const hh = (w * this.pixelHeight) / this.pixelWidth;
    const inside = Math.abs(x - this.view.cx) < w / 2 - 6 && Math.abs(y - this.view.cy) < hh / 2 - 6;
    if (!inside) void this.animateViewTo(this.boundsView([this.current, this.destination, at]), 500);
  }

  /**
   * The range ring: every point exactly one range away. Normally a closed loop. When it takes in a pole
   * (from Iceland or Moldova at 5,000 km, say), the loop wraps the whole globe instead: drawn as a wavy
   * line repeated across every copy of the map, filled toward that pole, and with no edge along the
   * map's top or bottom.
   */
  private drawRange(): void {
    if (!this.puzzle || !this.showRange) {
      this.rangeFill.setAttribute("d", "");
      this.rangeRing.setAttribute("d", "");
      return;
    }
    const range = this.puzzle.rangeKm;
    const pts: LatLng[] = [];
    let prev = this.current.lng;
    // Half-degree steps keep longitudes continuous even where the ring passes close to a pole.
    for (let b = 0; b <= 720; b++) {
      const p = destinationPoint(this.current, b / 2, range);
      prev = nearestLng(p.lng, prev);
      pts.push({ lat: p.lat, lng: prev });
    }
    const north = distanceKm(this.current, { lat: 90, lng: 0 }) < range;
    const south = distanceKm(this.current, { lat: -90, lng: 0 }) < range;
    if (!north && !south) {
      const d = this.pathOf(pts) + "Z";
      this.rangeFill.setAttribute("d", d);
      this.rangeRing.setAttribute("d", d);
      return;
    }
    if (pts[pts.length - 1]!.lng < pts[0]!.lng) pts.reverse();
    const wave: LatLng[] = [];
    for (const copy of COPIES) for (const p of pts) wave.push({ lat: p.lat, lng: p.lng + copy * WORLD_WIDTH });
    const line = this.pathOf(wave);
    const [x0] = project(wave[0]!);
    const [x1] = project(wave[wave.length - 1]!);
    const edge = north ? WORLD_TOP : WORLD_BOTTOM;
    this.rangeRing.setAttribute("d", line);
    this.rangeFill.setAttribute("d", `${line}L${x1.toFixed(2)} ${edge.toFixed(2)}L${x0.toFixed(2)} ${edge.toFixed(2)}Z`);
  }

  // ---- camera -----------------------------------------------------------------------------------------

  /** Map units per CSS pixel at the current zoom. */
  private unit(): number {
    return this.view.w / Math.max(1, this.pixelWidth);
  }

  private measure(): void {
    const r = this.host.getBoundingClientRect();
    this.pixelWidth = Math.max(1, r.width);
    this.pixelHeight = Math.max(1, r.height);
    if (this.puzzle && this.auto) this.fit(false);
    else this.setView(this.view);
  }

  private clampW(w: number): number {
    return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, w));
  }

  private clampView(v: View): View {
    const w = this.clampW(v.w);
    const h = (w * this.pixelHeight) / this.pixelWidth;
    // Keep the camera over the map vertically.
    return { cx: v.cx, cy: Math.max(WORLD_TOP + h / 4, Math.min(WORLD_BOTTOM - h / 4, v.cy)), w };
  }

  private viewBoxOf(v: View): string {
    const h = (v.w * this.pixelHeight) / this.pixelWidth;
    return `${v.cx - v.w / 2} ${v.cy - h / 2} ${v.w} ${h}`;
  }

  /** Move the camera now: both layers redraw at the new view. */
  private setView(v: View): void {
    this.view = this.clampView(v);
    this.baseView = this.view;
    const box = this.viewBoxOf(this.view);
    this.svg.setAttribute("viewBox", box);
    this.svg.style.transform = "";
    this.top.setAttribute("viewBox", box);
    this.applyScale();
  }

  /**
   * One frame of a camera animation: the overlay redraws, the base layer is only moved and scaled as a
   * bitmap (no repaint). setView at the end redraws it sharp.
   */
  private stageView(v: View): void {
    this.view = this.clampView(v);
    this.top.setAttribute("viewBox", this.viewBoxOf(this.view));
    const b = this.baseView;
    const s = this.pixelWidth / this.view.w;
    const ratio = this.pixelHeight / this.pixelWidth;
    const tx = (b.cx - b.w / 2 - (this.view.cx - this.view.w / 2)) * s;
    const ty = (b.cy - (b.w * ratio) / 2 - (this.view.cy - (this.view.w * ratio) / 2)) * s;
    this.svg.style.transform = `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${(b.w / this.view.w).toFixed(5)})`;
    this.applyScale();
  }

  private applyScale(): void {
    const k = this.unit();
    this.overlay.querySelectorAll<SVGGElement>(".marker").forEach((g) => {
      g.setAttribute("transform", `translate(${g.dataset.x} ${g.dataset.y}) scale(${k})`);
    });
    if (this.plane.classList.contains("parked")) {
      const m = /translate\(([^ ]+) ([^)]+)\) rotate\(([^)]+)\)/.exec(this.plane.getAttribute("transform") ?? "");
      if (m) this.plane.setAttribute("transform", `translate(${m[1]} ${m[2]}) rotate(${m[3]}) scale(${k * 0.9})`);
    }
    // Only the capital names use --u, and only once they show (zoomed in): set it on them alone, so a
    // camera frame doesn't restyle every element on the map.
    const zoomed = this.view.w < 40;
    if (zoomed) this.capitals?.style.setProperty("--u", String(k));
    this.capitals?.classList.toggle("zoomed", zoomed);
    this.capitals?.classList.toggle("far", this.view.w > 160);
    this.capitalDots?.classList.toggle("far", this.view.w > 160);
  }

  private boundsView(points: LatLng[]): View {
    const proj = points.map(project);
    const xs = proj.map((p) => p[0]);
    const ys = proj.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const padX = Math.max(12, (maxX - minX) * 0.28);
    const padY = Math.max(8, (maxY - minY) * 0.4);
    // Fit into the part of the map the overlays leave clear (each inset capped so a small map still works).
    const raw = this.insets();
    const top = Math.min(raw.top, this.pixelHeight * 0.35);
    const bottom = Math.min(raw.bottom, this.pixelHeight * 0.2);
    const right = Math.min(raw.right, this.pixelWidth * 0.2);
    const left = Math.min(raw.left, this.pixelWidth * 0.2);
    const safeW = Math.max(1, this.pixelWidth - left - right);
    const safeH = Math.max(1, this.pixelHeight - top - bottom);
    const perPixel = Math.max((maxX - minX + 2 * padX) / safeW, (maxY - minY + 2 * padY) / safeH);
    const w = this.clampW(perPixel * this.pixelWidth);
    const k = w / this.pixelWidth;
    return { cx: (minX + maxX) / 2 - ((left - right) / 2) * k, cy: (minY + maxY) / 2 - ((top - bottom) / 2) * k, w };
  }

  private fit(animated: boolean): void {
    if (!this.puzzle) return;
    const target = this.boundsView([this.current, this.destination]);
    if (animated) void this.animateViewTo(target, 500);
    else this.setView(target);
  }

  private animateViewTo(target: View, ms: number): Promise<void> {
    cancelAnimationFrame(this.viewAnim);
    const from = { ...this.view };
    if (ms <= 0) {
      this.setView(target);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const t0 = performance.now();
      const step = (now: number): void => {
        const t = ease(Math.min(1, (now - t0) / ms));
        // Interpolate zoom in log space so it feels even.
        const w = Math.exp(Math.log(from.w) + (Math.log(target.w) - Math.log(from.w)) * t);
        if (t < 1) {
          this.stageView({ cx: from.cx + (target.cx - from.cx) * t, cy: from.cy + (target.cy - from.cy) * t, w });
          this.viewAnim = requestAnimationFrame(step);
        } else {
          this.setView(target);
          resolve();
        }
      };
      this.viewAnim = requestAnimationFrame(step);
    });
  }

  // ---- gestures: drag to pan, wheel / pinch to zoom, tap a country for its name ----------------------------

  private bindGestures(): void {
    const pointers = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let pinch = 0;

    this.svg.addEventListener("pointerdown", (e) => {
      this.svg.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      pinch = 0;
    });
    this.svg.addEventListener("pointermove", (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      pointers.set(e.pointerId, cur);
      if (pointers.size === 1) {
        const dx = cur.x - prev.x;
        const dy = cur.y - prev.y;
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 4) {
          this.auto = false;
          const k = this.unit();
          this.setView({ ...this.view, cx: this.view.cx - dx * k, cy: this.view.cy - dy * k });
        }
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (pinch) this.zoomAt((a!.x + b!.x) / 2, (a!.y + b!.y) / 2, dist / pinch);
        pinch = dist;
        moved = 99;
      }
    });
    const up = (e: PointerEvent): void => {
      const wasTap = pointers.size === 1 && moved <= 4;
      pointers.delete(e.pointerId);
      if (wasTap) this.tap(e);
      if (pointers.size < 2) pinch = 0;
    };
    this.svg.addEventListener("pointerup", up);
    this.svg.addEventListener("pointercancel", (e) => pointers.delete(e.pointerId));
    this.svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
      },
      { passive: false },
    );
  }

  private tap(e: PointerEvent): void {
    const now = performance.now();
    const dbl = now - this.lastTap.t < 320 && Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 30;
    this.lastTap = { t: dbl ? 0 : now, x: e.clientX, y: e.clientY };
    if (dbl) {
      this.zoomAt(e.clientX, e.clientY, 2);
      return;
    }
    const target = document.elementFromPoint(e.clientX, e.clientY);
    const code = target instanceof SVGElement ? target.getAttribute("data-code") : null;
    if (!code) return;
    const country = COUNTRY_BY_CODE.get(code);
    if (!country) return;
    const rect = this.host.getBoundingClientRect();
    this.label.textContent = `${country.name} · ${country.capital}`;
    this.label.style.left = `${e.clientX - rect.left}px`;
    this.label.style.top = `${e.clientY - rect.top}px`;
    this.label.classList.add("show");
    clearTimeout(this.labelTimer);
    this.labelTimer = window.setTimeout(() => this.label.classList.remove("show"), 1800);
    this.onCountryTap?.(code);
  }
}
