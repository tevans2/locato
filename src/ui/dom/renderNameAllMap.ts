import type { CountryId, CountryIndex } from "../../core/countries";
import { countryCenter, MAP_VIEWBOX_HEIGHT, MAP_VIEWBOX_WIDTH, type WorldCountryFeature } from "../../core/map";
import { createMapControls } from "../map/worldMap";
import { el } from "./createElement";
import { zoomViewBoxAroundPoint, type ZoomViewBox } from "./viewBoxZoom";
import { worldMapPath } from "./worldMapPath";

const WORLD = { x: 0, y: 0, width: MAP_VIEWBOX_WIDTH, height: MAP_VIEWBOX_HEIGHT };
const MAX_ZOOM = 24;
const DOT_RADIUS = 2;

function svgElement<K extends keyof SVGElementTagNameMap>(tag: K, className: string) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  element.setAttribute("class", className);
  return element;
}

/** Name All uses the flat 2:1 atlas. Countries and dots share one projection at every zoom. */
export function createNameAllMap(features: readonly WorldCountryFeature[], index: CountryIndex, onPick: (id: CountryId) => void) {
  const svg = svgElement("svg", "world-map-svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Unlabelled world map. Drag to pan and scroll to zoom.");
  svg.setAttribute("tabindex", "0");
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  const land = svgElement("g", "world-map-land");
  const markers = svgElement("g", "world-map-marker-layer");
  markers.setAttribute("aria-hidden", "true");
  svg.append(land, markers);

  const pathByCountryId = new Map<CountryId, SVGPathElement>();
  const missingDotByCountryId = new Map<CountryId, SVGCircleElement>();
  for (const feature of features) {
    const path = svgElement("path", "world-map-country");
    path.setAttribute("d", worldMapPath(feature));
    land.append(path);
    const country = index.byCode.get(feature.code.toUpperCase());
    if (!country) {
      path.classList.add("world-map-country-unplayable");
      continue;
    }
    path.dataset.countryId = String(country.id);
    pathByCountryId.set(country.id, path);
    const center = countryCenter(feature);
    if (!center) continue;
    const dot = svgElement("circle", "world-map-missing-dot");
    dot.dataset.countryId = String(country.id);
    dot.setAttribute("cx", center[0].toFixed(3));
    dot.setAttribute("cy", center[1].toFixed(3));
    dot.setAttribute("r", String(DOT_RADIUS));
    missingDotByCountryId.set(country.id, dot);
    markers.append(dot);
  }

  let view: ZoomViewBox = WORLD;
  function setView(next: ZoomViewBox) {
    if (next.width !== view.width) {
      const radius = (DOT_RADIUS * next.width / WORLD.width).toFixed(3);
      for (const dot of missingDotByCountryId.values()) dot.setAttribute("r", radius);
    }
    view = {
      ...next,
      x: Math.max(0, Math.min(WORLD.width - next.width, next.x)),
      y: Math.max(-20, Math.min(WORLD.height - next.height + 20, next.y)),
    };
    svg.setAttribute("viewBox", [view.x, view.y, view.width, view.height].join(" "));
  }
  const reset = () => setView(WORLD);
  reset();

  // xMidYMid leaves margins on tall and very wide screens. Anchor zoom to the actual map.
  function move(factor: number, anchor?: { clientX: number; clientY: number }, dx = 0, dy = 0) {
    const matrix = svg.getScreenCTM?.();
    const scale = matrix?.a || 1;
    const x = anchor && matrix ? (anchor.clientX - matrix.e) / scale : view.x + view.width / 2;
    const y = anchor && matrix ? (anchor.clientY - matrix.f) / scale : view.y + view.height / 2;
    const next = zoomViewBoxAroundPoint(view, [x, y], factor, WORLD.width / MAX_ZOOM, WORLD.width);
    const units = next.width / view.width / scale;
    setView({ ...next, x: next.x - dx * units, y: next.y - dy * units });
  }
  const controls = createMapControls(() => move(0.78), () => move(1.22), reset);
  const label = el("div", { className: "world-map-country-label" });
  label.hidden = true;
  const element = el("div", { className: "world-map is-aim name-all-map", children: [svg, controls, label] });

  const pointers = new Map<number, PointerEvent>();
  let travel = 0;
  svg.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    pointers.set(event.pointerId, event);
    travel = pointers.size === 1 ? 0 : Infinity;
    if (event.target instanceof Element) event.target.setPointerCapture(event.pointerId);
  });
  svg.addEventListener("pointermove", (event) => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    pointers.set(event.pointerId, event);
    const dx = event.clientX - before.clientX;
    const dy = event.clientY - before.clientY;
    travel += Math.hypot(dx, dy);
    if (travel <= 5) return;
    const other = [...pointers.values()].find((point) => point.pointerId !== event.pointerId);
    if (!other) return move(1, before, dx, dy);
    const distance = (point: PointerEvent) => Math.max(1, Math.hypot(point.clientX - other.clientX, point.clientY - other.clientY));
    const middle = { clientX: (before.clientX + other.clientX) / 2, clientY: (before.clientY + other.clientY) / 2 };
    move(distance(before) / distance(event), middle, dx / 2, dy / 2);
  });
  const lift = (event: PointerEvent) => pointers.delete(event.pointerId);
  svg.addEventListener("pointerup", lift);
  svg.addEventListener("pointercancel", lift);
  svg.addEventListener("click", (event) => {
    if (travel > 5 || !(event.target instanceof SVGElement)) return;
    const id = event.target.dataset.countryId;
    if (id !== undefined) onPick(Number(id));
  });
  svg.addEventListener("dblclick", reset);
  svg.addEventListener("wheel", (event) => {
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 800 : 1);
    move(Math.exp(Math.min(140, Math.max(-140, pixels)) * 0.0018), event);
  }, { passive: false });
  svg.addEventListener("keydown", (event) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    switch (event.key) {
      case "+": case "=": move(0.78); break;
      case "-": move(1.22); break;
      case "Home": reset(); break;
      case "ArrowUp": move(1, undefined, 0, 70); break;
      case "ArrowDown": move(1, undefined, 0, -70); break;
      case "ArrowLeft": move(1, undefined, 70, 0); break;
      case "ArrowRight": move(1, undefined, -70, 0); break;
      default: return;
    }
    event.preventDefault();
  });

  return {
    element, pathByCountryId, missingDotByCountryId,
    showCountryLabel(id: CountryId | null) {
      const name = id === null ? undefined : index.byId[id]?.name;
      label.hidden = !name;
      label.textContent = name ?? "";
    },
    destroy() { pointers.clear(); },
  };
}
