import "../../styles/map.css";
import { el } from "../dom/createElement";
import { createWorldCanvas, type WorldCanvas } from "./worldCanvas";
import type { LngLat } from "./projection";

export interface WorldMapOptions {
  readonly label: string;
  /** A map that is played on: the pointer is a plain cross. */
  readonly aim?: boolean;
  /** A picture of the map: it doesn't move, though countries on it can still be picked. */
  readonly still?: boolean;
  readonly onPick?: (code: string) => void;
  readonly onPoint?: (place: LngLat) => void;
  /** Whether countries light up under the pointer. */
  readonly lights?: () => boolean;
  /** What to call the country under the pointer, or null to keep it quiet. */
  readonly nameOf?: (code: string) => string | null;
  readonly onHover?: (code: string | null) => void;
  /** Replaces "show the whole world" with a view of the game's own. */
  readonly recentre?: { readonly label: string; readonly onClick: () => void };
}

export interface WorldMap {
  readonly element: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly map: WorldCanvas;
  readonly setLabel: (label: string) => void;
  readonly setStill: (still: boolean) => void;
  readonly setAim: (aim: boolean) => void;
  readonly destroy: () => void;
}

const ZOOM_IN = "M10 4v12M4 10h12";
const ZOOM_OUT = "M4 10h12";
const WHOLE = "M4 8V4h4M12 4h4v4M16 12v4h-4M8 16H4v-4";
/** Quick enough to follow the fingers, slow enough to round off the wheel's steps. */
const WHEEL_PACE = 26;
/** Further than this and a press is a drag, not a pick. */
const DRAG_PIXELS = 5;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [70, 0], ArrowRight: [-70, 0], ArrowUp: [0, 70], ArrowDown: [0, -70] };

function controlButton(label: string, path: string, onClick: () => void): HTMLButtonElement {
  const button = el("button", { className: "map-control", attrs: { type: "button", "aria-label": label, title: label }, on: { click: onClick } });
  button.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${path}"/></svg>`;
  return button;
}

export function createMapControls(zoomIn: () => void, zoomOut: () => void, reset: () => void, resetLabel = "Show the whole world") {
  return el("div", {
    className: "map-controls",
    children: [
      controlButton("Zoom in", ZOOM_IN, zoomIn),
      controlButton("Zoom out", ZOOM_OUT, zoomOut),
      controlButton(resetLabel, WHOLE, reset),
    ],
  });
}

/** The world map with everything needed to use it: drag, pinch, wheel, buttons, arrow keys and picking. */
export function createWorldMap(options: WorldMapOptions): WorldMap {
  const canvas = el("canvas", { className: "world-map-canvas", attrs: { role: "img", "aria-label": options.label, tabindex: "0" } });
  const map = createWorldCanvas(canvas);
  let still = false;
  const controls = createMapControls(
    () => map.zoom(1.8), () => map.zoom(1 / 1.8),
    options.recentre?.onClick ?? (() => map.whole()), options.recentre?.label,
  );
  const element = el("div", { className: "world-map", children: [canvas, controls] });
  const stop = new AbortController();
  const { signal } = stop;

  const down = new Map<number, readonly [number, number]>();
  let travelled = 0;
  let pinch = 0;
  let speed: [number, number] = [0, 0];
  let lastMove = 0;
  let hovered: string | null = null;
  /** The aim point is for the keyboard, so it only shows after a key press. */
  let steering = false;

  const spot = (event: MouseEvent): readonly [number, number] => {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };
  function pick([x, y]: readonly [number, number]): void {
    if (options.onPoint) {
      const place = map.from(x, y);
      if (place) options.onPoint(place);
      return;
    }
    const code = options.onPick ? map.hit(x, y) : null;
    if (code) options.onPick!(code);
  }
  function hover(code: string | null): void {
    if (code === hovered) return;
    hovered = code;
    const lit = code !== null && (options.lights?.() ?? true) ? code : null;
    map.hold(lit);
    canvas.classList.toggle("is-over", lit !== null);
    options.onHover?.(code);
    if (!options.nameOf) return;
    const name = code ? options.nameOf(code) : null;
    const place = code ? map.labelPlace(code) : null;
    map.set({ tags: [...map.scene().tags.filter((tag) => !tag.passing), ...(name && place ? [{ text: name, at: place, passing: true }] : [])] });
  }
  const steer = (on: boolean): void => {
    steering = on;
    map.setCrosshair(on);
  };

  canvas.addEventListener("pointerdown", (event) => {
    if (still || event.button > 0) return;
    steer(false);
    try { canvas.setPointerCapture(event.pointerId); } catch { /* A made-up pointer can't be captured; dragging still works over the map. */ }
    down.set(event.pointerId, spot(event));
    travelled = down.size > 1 ? Infinity : 0;
    pinch = 0;
    speed = [0, 0];
    lastMove = event.timeStamp;
    if (down.size > 1) hover(null);
  }, { signal });
  canvas.addEventListener("pointermove", (event) => {
    if (steering) steer(false);
    const place = spot(event);
    const before = down.get(event.pointerId);
    if (!before) {
      if (event.pointerType !== "touch") hover(map.hit(...place));
      return;
    }
    down.set(event.pointerId, place);
    const dx = place[0] - before[0];
    const dy = place[1] - before[1];
    if (down.size === 2) {
      const [a, b] = [...down.values()] as [readonly [number, number], readonly [number, number]];
      const apart = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) map.zoom(apart / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Infinity);
      pinch = apart;
      map.pan(dx / 2, dy / 2);
      return;
    }
    travelled += Math.hypot(dx, dy);
    if (travelled <= DRAG_PIXELS) return;
    const seconds = Math.max(1, event.timeStamp - lastMove) / 1000;
    lastMove = event.timeStamp;
    speed = [speed[0] * 0.6 + (dx / seconds) * 0.4, speed[1] * 0.6 + (dy / seconds) * 0.4];
    map.pan(dx, dy);
    hover(null);
    canvas.classList.add("is-held");
  }, { signal });
  const lift = (event: PointerEvent): void => {
    if (!down.delete(event.pointerId)) return;
    pinch = 0;
    canvas.classList.remove("is-held");
    if (event.type !== "pointerup") return;
    if (travelled <= DRAG_PIXELS) pick(spot(event));
    else if (down.size === 0 && event.timeStamp - lastMove < 60) map.fling(...speed);
  };
  canvas.addEventListener("pointerup", lift, { signal });
  canvas.addEventListener("pointercancel", lift, { signal });
  canvas.addEventListener("pointerleave", () => hover(null), { signal });
  canvas.addEventListener("click", (event) => { if (still) pick(spot(event)); }, { signal });
  canvas.addEventListener("wheel", (event) => {
    if (still) return;
    event.preventDefault();
    const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 40 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY * 400 : event.deltaY;
    map.zoom(Math.exp(-Math.max(-300, Math.min(300, pixels)) * (event.ctrlKey ? 0.012 : 0.0022)), ...spot(event), WHEEL_PACE);
  }, { signal, passive: false });
  canvas.addEventListener("keydown", (event) => {
    if (still || event.metaKey || event.altKey) return;
    const arrow = ARROWS[event.key];
    if (arrow) map.step(...arrow);
    else if (event.key === "+" || event.key === "=") map.zoom(1.5);
    else if (event.key === "-") map.zoom(1 / 1.5);
    else if (event.key === "Enter") pick(map.middle());
    else return;
    event.preventDefault();
    steer(true);
  }, { signal });
  canvas.addEventListener("blur", () => {
    steer(false);
    hover(null);
  }, { signal });
  // The country under the aim point lights up as the map glides past.
  map.onMove(() => { if (steering) hover(map.hit(...map.middle())); });

  function setStill(next: boolean): void {
    still = next;
    element.classList.toggle("is-still", next);
    element.classList.toggle("is-pickable", next && Boolean(options.onPick));
    controls.hidden = next;
    canvas.tabIndex = next ? -1 : 0;
  }
  function setAim(aim: boolean): void {
    element.classList.toggle("is-aim", aim);
  }
  setStill(options.still ?? false);
  setAim(options.aim ?? false);

  return {
    element,
    canvas,
    map,
    setLabel: (label) => canvas.setAttribute("aria-label", label),
    setStill,
    setAim,
    destroy() {
      stop.abort();
      map.destroy();
    },
  };
}
