import mapData from "../data/map.json";
import { arcPoints, nearestLng, type LatLng } from "../engine/geo";
import type { GameState } from "../engine/game";
import { projectMiller, WORLD_WIDTH } from "../engine/projection";
import type { Summary } from "../engine/scoring";
import { hashSeed } from "../engine/prng";
import type { Puzzle } from "../engine/types";

/**
 * The boarding-pass result image, drawn with Canvas 2D (no dependencies). The same bitmap is shown
 * in the results dialog and shared as the image. Intermediate countries stay hidden unless the
 * player chooses to reveal their route, so a daily result never gives answers away.
 */

export interface PassOptions {
  readonly puzzle: Puzzle;
  readonly state: GameState;
  readonly summary: Summary;
  /** "Daily #042" or "Free Flight". */
  readonly heading: string;
  readonly revealRoute: boolean;
  readonly streak: number | null;
}

const W = 1080;
const H = 1350;
const C = {
  midnight: "#142D40",
  deep: "#0D2232",
  paper: "#F9F3E8",
  sunset: "#F6BB65",
  ocean: "#75B9B0",
  alert: "#D96B53",
  slate: "#284859",
  muted: "#9CB4BF",
  ink: "#213747",
  land: "#B7C3A5",
};

const DISPLAY = '"Space Grotesk Variable", "Space Grotesk", system-ui, sans-serif';
const MONO = '"IBM Plex Mono", ui-monospace, monospace';
const BODY = '"DM Sans Variable", "DM Sans", system-ui, sans-serif';

let landPaths: { code: string; path: Path2D }[] | null = null;
const lands = (): { code: string; path: Path2D }[] => (landPaths ??= mapData.shapes.map((s) => ({ code: s.code, path: new Path2D(s.d) })));

export async function ensureFonts(): Promise<void> {
  try {
    await Promise.all([
      document.fonts.load(`700 64px ${DISPLAY}`),
      document.fonts.load(`500 30px ${MONO}`),
      document.fonts.load(`400 30px ${BODY}`),
      document.fonts.load(`600 30px ${BODY}`),
    ]);
  } catch {
    /* fall back to system fonts */
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const PLANE = new Path2D("M0,-12 C1.2,-12 2,-10 2,-8 L2,-3 L11,2 L11,4.5 L2,2.5 L2,8 L5,10 L5,12 L0,11 L-5,12 L-5,10 L-2,8 L-2,2.5 L-11,4.5 L-11,2 L-2,-3 L-2,-8 C-2,-10 -1.2,-12 0,-12 Z");

export function renderPass(canvas: HTMLCanvasElement, o: PassOptions): void {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const { puzzle, summary } = o;
  const won = summary.won;

  // Backdrop
  ctx.fillStyle = C.midnight;
  ctx.fillRect(0, 0, W, H);
  // faint trail motif
  ctx.strokeStyle = "rgba(246,187,101,0.12)";
  ctx.lineWidth = 3;
  ctx.setLineDash([2, 14]);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-40, 240);
  ctx.bezierCurveTo(300, 40, 700, 300, 1120, 60);
  ctx.stroke();
  ctx.setLineDash([]);

  // Header: wordmark + heading
  ctx.fillStyle = C.paper;
  ctx.font = `700 92px ${DISPLAY}`;
  ctx.textBaseline = "alphabetic";
  ctx.fillText("jetto", 72, 150);
  const wordWidth = ctx.measureText("jetto").width;
  ctx.fillStyle = C.sunset;
  ctx.fillText(".", 72 + wordWidth, 150);
  ctx.textAlign = "right";
  ctx.font = `500 30px ${MONO}`;
  ctx.fillStyle = C.sunset;
  ctx.fillText(o.heading.toUpperCase(), W - 72, 150);
  ctx.textAlign = "left";

  // Boarding pass body (paper) with ticket notches
  const px = 56;
  const py = 210;
  const pw = W - 112;
  const ph = 1010;
  ctx.fillStyle = C.paper;
  roundRect(ctx, px, py, pw, ph, 36);
  ctx.fill();
  const notchY = py + 560;
  ctx.fillStyle = C.midnight;
  for (const nx of [px, px + pw]) {
    ctx.beginPath();
    ctx.arc(nx, notchY, 30, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = "rgba(33,55,71,0.25)";
  ctx.setLineDash([10, 10]);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(px + 44, notchY);
  ctx.lineTo(px + pw - 44, notchY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Route codes
  ctx.fillStyle = C.ink;
  ctx.font = `500 24px ${MONO}`;
  ctx.fillText("DEPARTURE", px + 52, py + 76);
  ctx.textAlign = "right";
  ctx.fillText("DESTINATION", px + pw - 52, py + 76);
  ctx.textAlign = "left";
  ctx.font = `700 150px ${DISPLAY}`;
  ctx.fillText(puzzle.start.code, px + 46, py + 210);
  ctx.textAlign = "right";
  ctx.fillText(puzzle.destination.code, px + pw - 46, py + 210);
  ctx.textAlign = "left";
  ctx.font = `600 34px ${BODY}`;
  ctx.fillStyle = C.slate;
  ctx.fillText(puzzle.start.city, px + 52, py + 262);
  ctx.textAlign = "right";
  ctx.fillText(puzzle.destination.city, px + pw - 52, py + 262);
  ctx.textAlign = "left";
  // plane between the codes
  ctx.save();
  ctx.translate(px + pw / 2, py + 160);
  ctx.rotate(Math.PI / 2);
  ctx.scale(3.4, 3.4);
  ctx.fillStyle = C.sunset;
  ctx.fill(PLANE);
  ctx.restore();
  ctx.strokeStyle = C.sunset;
  ctx.lineWidth = 5;
  ctx.setLineDash([2, 14]);
  ctx.beginPath();
  ctx.moveTo(px + 330, py + 160);
  ctx.lineTo(px + pw / 2 - 50, py + 160);
  ctx.moveTo(px + pw / 2 + 50, py + 160);
  ctx.lineTo(px + pw - 330, py + 160);
  ctx.stroke();
  ctx.setLineDash([]);

  // Mini map
  drawRouteMap(ctx, o, px + 40, py + 300, pw - 80, 240);

  // Stats row
  const sy = notchY + 72;
  const stats: [string, string][] = [
    ["FLIGHTS", `${summary.flights}/${summary.maxFlights}`],
    ["DISTANCE", `${summary.km.toLocaleString("en-US")} km`],
    won ? ["EFFICIENCY", summary.efficiency === null ? "—" : `${Math.round(summary.efficiency * 100)}%`] : ["SHORT BY", `${summary.remainingKm.toLocaleString("en-US")} km`],
  ];
  const colW = (pw - 104) / 3;
  stats.forEach(([label, value], i) => {
    const x = px + 52 + i * colW;
    ctx.fillStyle = C.slate;
    ctx.font = `500 22px ${MONO}`;
    ctx.fillText(label, x, sy);
    ctx.fillStyle = C.ink;
    ctx.font = `700 52px ${DISPLAY}`;
    ctx.fillText(value, x, sy + 62);
  });

  // Status stamp
  const stampY = sy + 138;
  ctx.save();
  ctx.translate(px + 52, stampY);
  ctx.font = `700 46px ${DISPLAY}`;
  // A win is stamped with the grade it earned: the thing worth showing off.
  const stampText = won ? `${summary.grade ? summary.grade.toUpperCase() : "ARRIVED"} ✓` : summary.grounded ? "EMERGENCY LANDING" : "SHORT OF DESTINATION";
  const tw = ctx.measureText(stampText).width + 48;
  ctx.strokeStyle = won ? "#2F7F76" : C.alert;
  ctx.lineWidth = 6;
  roundRect(ctx, 0, -50, tw, 76, 14);
  ctx.stroke();
  ctx.fillStyle = won ? "#2F7F76" : C.alert;
  ctx.fillText(stampText, 24, 4);
  ctx.restore();

  // Grade / streak line
  ctx.fillStyle = C.ink;
  const bits: string[] = [];
  if (won) bits.push(`ARRIVED · PAR ${summary.parFlights}`);
  if (summary.holds) bits.push(`${summary.holds} ${summary.holds === 1 ? "HOLD" : "HOLDS"}`);
  if (o.streak && o.streak > 1) bits.push(`${o.streak}-DAY STREAK`);
  if (summary.invalidAttempts) bits.push(`${summary.invalidAttempts} WRONG ${summary.invalidAttempts === 1 ? "ANSWER" : "ANSWERS"}`);
  // Up to two lines, never wider than the card: wrap at the dots, then shrink the type if it still won't fit.
  const maxW = pw - 104;
  let size = 30;
  let lines: string[] = [];
  for (; size >= 20; size -= 2) {
    ctx.font = `500 ${size}px ${MONO}`;
    lines = [];
    for (const bit of bits) {
      const last = lines[lines.length - 1];
      if (last !== undefined && ctx.measureText(`${last}  ·  ${bit}`).width <= maxW) lines[lines.length - 1] = `${last}  ·  ${bit}`;
      else lines.push(bit);
    }
    if (lines.length <= 2 && lines.every((l) => ctx.measureText(l).width <= maxW)) break;
  }
  lines.slice(0, 2).forEach((line, i) => ctx.fillText(line, px + 52, stampY + 70 + i * (size + 8)));

  // Barcode
  const seed = hashSeed(`${puzzle.id}|${summary.flights}|${summary.km}`);
  let x = px + 52;
  const barY = py + ph - 100;
  let n = seed;
  ctx.fillStyle = C.ink;
  while (x < px + pw - 360) {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    const bw = 3 + (n % 4) * 3;
    ctx.fillRect(x, barY, bw, 64);
    x += bw + 3 + ((n >>> 8) % 3) * 3;
  }
  ctx.font = `500 26px ${MONO}`;
  ctx.fillStyle = C.slate;
  ctx.textAlign = "right";
  ctx.fillText("jetto.locato.quest", px + pw - 52, barY + 40);
  ctx.font = `400 22px ${MONO}`;
  ctx.fillText("A GAME BY LOCATO", px + pw - 52, barY + 72);
  ctx.textAlign = "left";

  // Footer line on midnight
  ctx.fillStyle = C.muted;
  ctx.font = `400 28px ${BODY}`;
  ctx.textAlign = "center";
  ctx.fillText(won ? (summary.flights <= summary.parFlights ? "A perfect route. Can you match it?" : "Can you find a better route?") : "Think you can get there?", W / 2, H - 56);
  ctx.textAlign = "left";
}

function drawRouteMap(ctx: CanvasRenderingContext2D, o: PassOptions, x: number, y: number, w: number, h: number): void {
  const { puzzle, state } = o;
  // Unwrapped route points
  const arcs: LatLng[][] = [];
  let from: LatLng = { lat: puzzle.start.lat, lng: puzzle.start.lng };
  for (const f of state.flights) {
    const arc = arcPoints(from, f.to);
    arcs.push(arc);
    from = arc[arc.length - 1]!;
  }
  const dest: LatLng = { lat: puzzle.destination.lat, lng: nearestLng(puzzle.destination.lng, from.lng) };
  const pts: LatLng[] = [{ lat: puzzle.start.lat, lng: puzzle.start.lng }, dest, ...arcs.flat()];
  const proj = pts.map((p) => projectMiller(p.lat, p.lng));
  const xs = proj.map((p) => p[0]);
  const ys = proj.map((p) => p[1]);
  let minX = Math.min(...xs);
  let maxX = Math.max(...xs);
  let minY = Math.min(...ys);
  let maxY = Math.max(...ys);
  const padX = Math.max(14, (maxX - minX) * 0.1);
  minX -= padX;
  maxX += padX;
  const spanX = Math.max(maxX - minX, ((maxY - minY + 16) * w) / h);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const scale = w / spanX;

  ctx.save();
  roundRect(ctx, x, y, w, h, 22);
  ctx.clip();
  ctx.fillStyle = C.deep;
  ctx.fillRect(x, y, w, h);
  ctx.translate(x + w / 2, y + h / 2);
  ctx.scale(scale, scale);
  ctx.translate(-cx, -cy);
  const copies = [-2, -1, 0, 1, 2];
  ctx.fillStyle = C.slate;
  ctx.strokeStyle = "#3B6074";
  ctx.lineWidth = 0.6 / scale;
  const visited = new Set([puzzle.start.countryCode, ...state.flights.map((f) => f.to.countryCode)]);
  for (const copy of copies) {
    ctx.save();
    ctx.translate(copy * WORLD_WIDTH, 0);
    for (const l of lands()) {
      ctx.fillStyle = o.revealRoute && visited.has(l.code) ? "#3F7F78" : C.slate;
      ctx.fill(l.path, "evenodd");
      ctx.stroke(l.path);
    }
    ctx.restore();
  }
  // route
  ctx.strokeStyle = C.sunset;
  ctx.lineWidth = 3.2 / scale;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const arc of arcs) {
    ctx.beginPath();
    arc.forEach((p, i) => {
      const [px, py] = projectMiller(p.lat, p.lng);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }
  const dot = (p: LatLng, r: number, fill: string, ring?: string): void => {
    const [px, py] = projectMiller(p.lat, p.lng);
    ctx.beginPath();
    ctx.arc(px, py, r / scale, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (ring) {
      ctx.lineWidth = 3 / scale;
      ctx.strokeStyle = ring;
      ctx.stroke();
    }
  };
  if (o.revealRoute) arcs.slice(0, -1).forEach((a) => dot(a[a.length - 1]!, 6, C.sunset));
  dot(pts[0]!, 8, C.paper);
  dot(dest, 11, C.deep, C.paper);
  dot(from, 8, C.sunset, C.paper);
  ctx.restore();
}

export async function passBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
}
