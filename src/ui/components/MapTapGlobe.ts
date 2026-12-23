import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { normalizeLongitude } from "../../core/maptap";
import { el } from "../dom/createElement";
import { createMapControls } from "../map/worldMap";
import type { PinMap, PinMapClick, PinMapOptions, PinMapPlayerGuess } from "./PinMap";
import "../../styles/maptap-globe.css";

const ESRI_ATTRIBUTION = "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community";
const RESULT_LINE_COLOR_DARK = "#ffffff";

// Satellite imagery is part of Map Tap's gameplay in both app themes.
function mapTapStyle(): maplibregl.StyleSpecification {
  return {
    version: 8,
    // MapLibre GL JS v5 configures globe projection in the style object.
    projection: { type: "globe" },
    sources: {
      "esri-basemap": {
        type: "raster",
        tiles: [
          "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        attribution: ESRI_ATTRIBUTION,
        maxzoom: 19,
      },
    },
    layers: [
      {
        id: "maptap-space-background",
        type: "background",
        paint: { "background-color": "rgba(0, 0, 0, 0)" },
      },
      {
        id: "esri-basemap-layer",
        type: "raster",
        source: "esri-basemap",
      },
    ],
  };
}

const RESULT_LINE_SOURCE_ID = "maptap-result-line";
const RESULT_LINE_LAYER_ID = "maptap-result-line-layer";
const EMPTY_LINE_DATA: GeoJSON.FeatureCollection<GeoJSON.LineString> = {
  type: "FeatureCollection",
  features: [],
};

const HOME: maplibregl.LngLatLike = [12, 20];
const HOME_ZOOM = 1.2;

function legendKey(kind: "target" | "guess", text: string) {
  return el("span", { className: "maptap-legend-item", children: [
    el("i", { className: "maptap-legend-swatch maptap-marker-" + kind }), document.createTextNode(text),
  ] });
}

/** The satellite globe is shared by practice, daily challenges, ranked runs and rooms. */
export function createMapTapGlobe(options: PinMapOptions, onUnavailable: () => void): PinMap {
  const surface = el("div", { className: "maptap-surface" });
  const legend = el("div", { className: "maptap-legend", attrs: { hidden: "" } });
  const credit = el("div", { className: "maptap-attribution", text: ESRI_ATTRIBUTION });
  const element = el("div", { className: "maptap-satellite", children: [surface, credit, legend] });
  const map = new maplibregl.Map({
    container: surface,
    center: HOME,
    zoom: HOME_ZOOM,
    minZoom: -0.5,
    maxZoom: 16,
    attributionControl: false,
    canvasContextAttributes: { alpha: true, antialias: true },
    style: mapTapStyle(),
  });

  let accepting = true;
  let destroyed = false;
  let ready = false;
  let hasImagery = false;
  let atHome = true;
  let resultBounds: maplibregl.LngLatBounds | null = null;
  const markers: maplibregl.Marker[] = [];
  let lines = EMPTY_LINE_DATA;
  const canvas = map.getCanvas();
  canvas.setAttribute("aria-label", "Satellite globe. Drag to rotate, scroll to zoom, click to place a pin. Use arrow keys to move and Enter to pin the centre.");

  function home() {
    atHome = true;
    resultBounds = null;
    // At the original 1.2 zoom the globe is about 340 px across. Scale that view
    // with the play area, including the space left by the category picker.
    const diameter = Math.min(element.clientWidth * 0.91, element.clientHeight * 0.82);
    const zoom = diameter ? HOME_ZOOM + Math.log2(diameter / 340) : HOME_ZOOM;
    map.jumpTo({ center: HOME, zoom, bearing: 0, pitch: 0 });
  }
  function userMoved() {
    atHome = false;
    resultBounds = null;
  }
  map.on("movestart", (event) => { if (event.originalEvent) userMoved(); });
  element.append(createMapControls(
    () => { userMoved(); map.zoomIn(); },
    () => { userMoved(); map.zoomOut(); },
    home, "Reset globe",
  ));

  function setLines(data: GeoJSON.FeatureCollection<GeoJSON.LineString>) {
    lines = data;
    if (ready) map.getSource<maplibregl.GeoJSONSource>(RESULT_LINE_SOURCE_ID)?.setData(data);
  }

  map.once("load", () => {
    if (destroyed) return;
    map.addSource(RESULT_LINE_SOURCE_ID, { type: "geojson", data: lines });
    map.addLayer({
      id: RESULT_LINE_LAYER_ID,
      type: "line",
      source: RESULT_LINE_SOURCE_ID,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-width": 3, "line-color": RESULT_LINE_COLOR_DARK, "line-opacity": 0.9 },
    });
    ready = true;
  });

  map.on("sourcedata", (event) => {
    if (event.sourceId === "esri-basemap" && event.tile?.state === "loaded") hasImagery = true;
  });
  map.on("error", () => {
    // Don't drop a working globe just because a single tile didn't arrive.
    if (!hasImagery && !destroyed && map.areTilesLoaded()) queueMicrotask(() => {
      if (!hasImagery && !destroyed) onUnavailable();
    });
  });
  function pin(point: maplibregl.LngLat) {
    if (!accepting || destroyed || !hasImagery) return;
    const guess = { lng: normalizeLongitude(point.lng), lat: point.lat };
    clearMarkers();
    marker(guess, "guess", "Your guess");
    options.onGuess(guess);
  }
  map.on("click", (event) => {
    if (map.transform.isPointOnMapSurface(event.point)) pin(event.lngLat);
  });
  canvas.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.repeat) pin(map.getCenter());
  });

  function marker(point: PinMapClick, kind: "target" | "guess" | "player", label: string, color?: string) {
    const node = el("div", {
      className: "maptap-marker maptap-marker-" + kind,
      attrs: { "aria-label": label, role: "img", title: label },
    });
    if (color) node.style.backgroundColor = color;
    markers.push(new maplibregl.Marker({ element: node, anchor: "center", rotation: kind === "target" ? 45 : 0 }).setLngLat(point).addTo(map));
  }

  function clearMarkers() {
    for (const marker of markers) marker.remove();
    markers.length = 0;
    legend.hidden = true;
  }

  function fitResult(duration: number) {
    if (!resultBounds || destroyed || !surface.clientHeight || !surface.clientWidth) return;
    const edge = Math.min(84, element.clientWidth * 0.16, element.clientHeight * 0.25);
    const vertical = edge + (surface.clientHeight - element.clientHeight) / 2;
    const padding = { top: vertical, bottom: vertical, left: edge, right: edge };
    map.fitBounds(resultBounds, { padding, duration, maxZoom: 7 });
  }

  function reveal(target: PinMapClick & { readonly name?: string }, guesses: readonly PinMapPlayerGuess[], multiplayer: boolean) {
    accepting = false;
    atHome = false;
    clearMarkers();
    legend.hidden = false;
    legend.replaceChildren(
      ...(multiplayer ? [] : [legendKey("guess", "Your guess")]),
      legendKey("target", target.name ?? "Actual location"),
    );
    marker(target, "target", target.name ?? "Actual location");
    const bounds = new maplibregl.LngLatBounds(target, target);
    const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
    for (const guess of guesses) {
      // Use the nearby copy of a pin when the two places straddle the date line.
      const lng = target.lng + normalizeLongitude(guess.lng - target.lng);
      const from: [number, number] = [lng, guess.lat];
      marker(guess, multiplayer ? "player" : "guess", guess.label, guess.color);
      bounds.extend(from);
      features.push({
        type: "Feature", properties: {},
        geometry: { type: "LineString", coordinates: [from, [target.lng, target.lat]] },
      });
    }
    setLines({ type: "FeatureCollection", features });
    resultBounds = bounds;
    fitResult(800);
  }

  // The host can resize when a phone's answer panel opens or a room changes phase.
  const resize = new ResizeObserver(() => {
    map.resize();
    if (atHome) home();
    else fitResult(0);
  });
  resize.observe(surface);
  return {
    element,
    reset() {
      accepting = true;
      clearMarkers();
      setLines(EMPTY_LINE_DATA);
      home();
    },
    setAcceptingGuesses(next) { accepting = next; },
    reveal({ guess, target }) {
      reveal(target, [{ ...guess, color: "#38bdf8", label: "Your guess" }], false);
    },
    revealMultiplayer(target, guesses) { reveal(target, guesses, true); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      resize.disconnect();
      clearMarkers();
      map.remove();
    },
  };
}
