/**
 * Writes the HTML for the social preview (1200x630) and the app icons, using the game's own map data,
 * projection and fonts. `scripts/social/shoot.mjs` then screenshots them into public/.
 *   npm run social      (needs bun + a Chromium for playwright-core)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { arcPoints } from "../../src/engine/geo";
import { projectMiller } from "../../src/engine/projection";
import { CITIES } from "../../src/engine/cities";

const map = JSON.parse(readFileSync(new URL("../../src/data/map.json", import.meta.url), "utf8")) as { shapes: { d: string }[] };
const fontDir = new URL("../../node_modules/@fontsource-variable/space-grotesk/files/", import.meta.url).pathname;
const bodyFontDir = new URL("../../node_modules/@fontsource-variable/dm-sans/files/", import.meta.url).pathname;
const monoDir = new URL("../../node_modules/@fontsource/ibm-plex-mono/files/", import.meta.url).pathname;

const cpt = CITIES.find((c) => c.code === "CPT")!;
const nrt = CITIES.find((c) => c.code === "NRT")!;
const arc = arcPoints(cpt, nrt, 60).map((p) => projectMiller(p.lat, p.lng));
const pathD = "M" + arc.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L");
const [sx, sy] = projectMiller(cpt.lat, cpt.lng);
const [ex, ey] = projectMiller(nrt.lat, nrt.lng);
const mid = arc[Math.floor(arc.length * 0.62)]!;
const prev = arc[Math.floor(arc.length * 0.62) - 1]!;
const heading = (Math.atan2(mid[0] - prev[0], -(mid[1] - prev[1])) * 180) / Math.PI;

const fonts = `
@font-face{font-family:"SG";src:url("file://${fontDir}space-grotesk-latin-wght-normal.woff2");font-weight:300 700}
@font-face{font-family:"DM";src:url("file://${bodyFontDir}dm-sans-latin-wght-normal.woff2");font-weight:100 1000}
@font-face{font-family:"Plex";src:url("file://${monoDir}ibm-plex-mono-latin-500-normal.woff2");font-weight:500}`;

const PLANE = "M0,-12 C1.2,-12 2,-10 2,-8 L2,-3 L11,2 L11,4.5 L2,2.5 L2,8 L5,10 L5,12 L0,11 L-5,12 L-5,10 L-2,8 L-2,2.5 L-11,4.5 L-11,2 L-2,-3 L-2,-8 C-2,-10 -1.2,-12 0,-12 Z";

// Frame the whole route (Cape Town -> Tokyo) with padding, for a 780x630 map area.
const MAP_W = 780;
const MAP_H = 630;
const xs = arc.map((p) => p[0]);
const ys = arc.map((p) => p[1]);
const cx = (Math.min(...xs) + Math.max(...xs)) / 2 + 6;
const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
const spanX = (Math.max(...xs) - Math.min(...xs)) * 1.28;
const spanY = ((Math.max(...ys) - Math.min(...ys)) * 1.5);
const w = Math.max(spanX, (spanY * MAP_W) / MAP_H);
const vb = { x: cx - w / 2, y: cy - (w * MAP_H) / MAP_W / 2, w, h: (w * MAP_H) / MAP_W };
const land = map.shapes.map((s) => `<path d="${s.d}"/>`).join("");
const worldSvg = (w: number, h: number, extra = ""): string => `
<svg width="${w}" height="${h}" viewBox="${vb.x} ${vb.y} ${vb.w} ${vb.h}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
  <rect x="-500" y="-300" width="1200" height="700" fill="#0D2232"/>
  <g fill="#284859" stroke="#3B6074" stroke-width="0.35">${land}</g>
  ${extra}
  <path d="${pathD}" fill="none" stroke="#F6BB65" stroke-width="1.7" stroke-linecap="round" stroke-dasharray="0.1 3.4"/>
  <circle cx="${sx}" cy="${sy}" r="2.4" fill="#F9F3E8" stroke="#142D40" stroke-width="0.8"/>
  <circle cx="${ex}" cy="${ey}" r="3.6" fill="#0D2232" stroke="#F9F3E8" stroke-width="1.2"/><circle cx="${ex}" cy="${ey}" r="1.5" fill="#F9F3E8"/>
  <g transform="translate(${mid[0]} ${mid[1]}) rotate(${heading}) scale(0.42)"><path d="${PLANE}" fill="#F6BB65" stroke="#142D40" stroke-width="2.4" stroke-linejoin="round"/></g>
</svg>`;

writeFileSync(
  new URL("./og.html", import.meta.url),
  `<!doctype html><meta charset="utf-8"><style>${fonts}
html,body{margin:0;background:#142D40}
.og{position:relative;width:1200px;height:630px;overflow:hidden;background:#142D40;font-family:DM,sans-serif;color:#F9F3E8}
.map{position:absolute;right:0;top:0;width:780px;height:630px;-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 38%);mask-image:linear-gradient(90deg,transparent 0,#000 38%)}
.word{position:absolute;left:72px;top:150px;font:700 170px/1 SG;letter-spacing:-0.045em}
.word i{font-style:normal;color:#F6BB65}
.tag{position:absolute;left:78px;top:350px;font:600 44px/1.15 SG;letter-spacing:-0.01em;width:520px}
.tag span{color:#F6BB65}
.small{position:absolute;left:78px;bottom:64px;font:500 22px Plex;letter-spacing:.14em;text-transform:uppercase;color:#9CB4BF}
.small b{color:#F9F3E8;font-weight:500}
.code{position:absolute;font:500 20px Plex;letter-spacing:.12em;color:#F9F3E8}
</style><div class="og">
<div class="map">${worldSvg(MAP_W, MAP_H)}</div>
<div class="word">jetto<i>.</i></div>
<div class="tag">Five flights.<br><span>One destination.</span></div>
<div class="small">Daily geography game · <b>jetto.locato.quest</b></div>
</div>`,
);

const icon = (size: number, radius: number): string => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}</style>
<svg id="i" width="${size}" height="${size}" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><rect width="64" height="64" rx="${radius}" fill="#142D40"/><path d="M8 50C22 52 38 40 49 20" fill="none" stroke="#F6BB65" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="1 7"/><g transform="translate(46 22) rotate(38) scale(1.35)"><path fill="#F6BB65" d="${PLANE}"/></g></svg>`;
writeFileSync(new URL("./icon180.html", import.meta.url), icon(180, 0)); // iOS rounds the corners itself
writeFileSync(new URL("./icon512.html", import.meta.url), icon(512, 14));
console.log("wrote social html");
