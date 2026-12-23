// Makes public/assets/world-atlas.json, the shapes behind the world map (src/ui/map/geometry.ts): Locato's own countries and borders, drawn with the finest coastlines already in the repository.
//   public/assets/world-map.json          which country is where, and who borders whom
//   node_modules/world-countries          1:10m coastlines and borders, and land that isn't one of the 196
//   public/assets/country-shapes          the lakes that borders run through, cut out of the outlines
// Run from the repository root: node scripts/build-world-atlas.mjs
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."); const read = (f) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));
const Q = 1000; const K = 1e4; const EDGE = -169.9; // Russia and Fiji stay whole across the date line
const key = (p) => Math.round(p[0] * K) * 1e8 + Math.round(p[1] * K); const same = (a, b) => key(a) === key(b);
const polysOf = (g) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);
const tidy = (polys) => polys.map((poly) => { const mean = poly[0].reduce((s, p) => s + p[0], 0) / poly[0].length; const shift = mean < EDGE ? 360 : 0; return poly.map((ring) => { const out = []; for (const [x, y] of ring) { const p = [x + shift, y]; if (!out.length || !same(out.at(-1), p)) out.push(p); } if (out.length > 1 && same(out[0], out.at(-1))) out.pop(); return out; }).filter((r) => r.length > 2); }).filter((p) => p.length);
const area = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; };
const middle = (r) => { const xs = r.map((p) => p[0]); const ys = r.map((p) => p[1]); return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]; };
const inside = (o, x, y) => { let hit = false; for (let i = 0, j = o.length - 1; i < o.length; j = i++) if ((o[i][1] > y) !== (o[j][1] > y) && x < ((o[j][0] - o[i][0]) * (y - o[i][1])) / (o[j][1] - o[i][1]) + o[i][0]) hit = !hit; return hit; };

/** Cuts every outline where the neighbour changes, so each border is stored once. */
function topology(list) {
  const seen = new Map(); const nodes = new Map(); const arcs = []; const users = []; const index = new Map();
  for (const c of list) for (const poly of c.polys) for (const r of poly) for (let i = 0; i < r.length; i++) { const a = key(r[(i || r.length) - 1]); const b = key(r[(i + 1) % r.length]); const pair = a < b ? `${a}|${b}` : `${b}|${a}`; const k = key(r[i]); let s = seen.get(k); if (!s) seen.set(k, (s = { pair, who: new Set(), at: r[i] })); else if (s.pair !== pair) nodes.set(k, s); s.who.add(c.code); }
  const add = (pts, code) => {
    const ks = pts.map(key); let id = index.get(ks.join()); if (id !== undefined) { users[id].push(code); return id; } id = index.get([...ks].reverse().join()); if (id !== undefined) { users[id].push(code); return ~id; }
    if (ks[0] === ks.at(-1) && !nodes.has(ks[0])) { const open = ks.slice(0, -1); const m = open.indexOf(Math.min(...open)); if (m) return add([...pts.slice(m, -1), ...pts.slice(0, m), pts[m]], code); }
    id = arcs.length; arcs.push(pts); users.push([code]); index.set(ks.join(), id); return id;
  };
  const rings = list.map((c) => c.polys.map((poly) => poly.map((r) => { const s = r.findIndex((p) => nodes.has(key(p))); if (s < 0) return [add([...r, r[0]], c.code)]; const q = [...r.slice(s), ...r.slice(0, s), r[s]]; const ids = []; let from = 0; for (let i = 1; i < q.length; i++) if (nodes.has(key(q[i]))) { ids.push(add(q.slice(from, i + 1), c.code)); from = i; } return ids; })));
  return { arcs, users, rings, nodes };
}

const mine = read("public/assets/world-map.json").map((c) => ({ code: c.code, polys: tidy(polysOf(c.geometry)) })); const own = new Set(mine.map((c) => c.code));
const records = read("node_modules/world-countries/countries.json"); const finer = records.map((r) => { const f = `node_modules/world-countries/data/${r.cca3.toLowerCase()}.geo.json`; return fs.existsSync(path.join(root, f)) ? { code: r.cca2, polys: tidy(read(f).features.flatMap((x) => (x.geometry ? polysOf(x.geometry) : []))) } : null; }).filter(Boolean);
const A = topology(mine); const B = topology(finer); const fineOf = Object.fromEntries(finer.map((c) => [c.code, c]));

const OVERSEAS = { FR: ["GF", "GP", "MQ", "RE", "YT"], NO: ["SJ"] };
const ringsOf = (code) => (fineOf[code]?.polys ?? []).flatMap((p, i) => p.map((r, j) => ({ r, id: `${i}:${j}` })));

// Where borders meet: the same meeting point in the finer data.
const spots = [...B.nodes.values()]; const moved = new Map();
for (const [k, n] of A.nodes) { let best = null; let d = 0.45; for (const s of spots) { if (Math.abs(s.at[1] - n.at[1]) > d || Math.abs(s.at[0] - n.at[0]) > d) continue; if (![...n.who].every((c) => s.who.has(c))) continue; const q = Math.hypot(s.at[0] - n.at[0], s.at[1] - n.at[1]); if (q < d) { d = q; best = s.at; } } if (!best) { d = 0.4; for (const c of n.who) for (const { r } of ringsOf(c)) for (const p of r) { if (Math.abs(p[1] - n.at[1]) > d || Math.abs(p[0] - n.at[0]) > d) continue; const q = Math.hypot(p[0] - n.at[0], p[1] - n.at[1]); if (q < d) { d = q; best = p; } } } if (best) moved.set(k, best); }

const toLine = (p, line) => { let d = 1e9; for (let i = 1; i < line.length; i++) { const [ax, ay] = line[i - 1]; const ux = line[i][0] - ax; const uy = line[i][1] - ay; const t = Math.max(0, Math.min(1, ((p[0] - ax) * ux + (p[1] - ay) * uy) / (ux * ux + uy * uy || 1))); d = Math.min(d, (ax + t * ux - p[0]) ** 2 + (ay + t * uy - p[1]) ** 2); } return Math.sqrt(d); };
/** How far one line strays from another: at its worst, and for all but its worst tenth. */
const apart = (a, b) => { const n = Math.min(120, a.length); const d = Array.from({ length: n }, (_, i) => toLine(a[Math.round((i * (a.length - 1)) / Math.max(1, n - 1))], b)).sort((x, y) => x - y); return { most: d.at(-1), usual: d[Math.floor((n - 1) * 0.9)] }; };
const used = new Map(finer.map((c) => [c.code, new Set()])); const report = { swapped: 0, kept: [], islands: 0, added: 0 };
const arcs = A.arcs.map((arc, n) => {
  const who = [...new Set(A.users[n])]; const [s, e] = [arc[0], arc.at(-1)]; const wide = Math.max(...arc.map((p) => p[0])) - Math.min(...arc.map((p) => p[0])) + Math.max(...arc.map((p) => p[1])) - Math.min(...arc.map((p) => p[1]));
  if (same(s, e) && !A.nodes.has(key(s))) {
    const [mx, my] = middle(arc); const size = Math.abs(area(arc)); let best = null; let score = 0.6;
    for (const c of [...who, ...(who.length === 1 ? finer.map((x) => x.code).filter((x) => !own.has(x)) : [])]) for (const { r, id } of ringsOf(c)) { if (who.length === 1 && used.get(c).has(id)) continue; const [x, y] = middle(r); if (Math.hypot(x - mx, y - my) > 0.6 * Math.sqrt(size) + 0.2) continue; const d = Math.hypot(x - mx, y - my) / Math.sqrt(size); const ratio = Math.abs(Math.log(Math.abs(area(r)) / size)); if (d + ratio * 0.5 < score) { score = d + ratio * 0.5; best = { r, id, c }; } }
    if (best) { used.get(best.c).add(best.id); report.islands++; const r = area(best.r) > 0 === area(arc) > 0 ? best.r : [...best.r].reverse(); return [...r, r[0]]; } report.kept.push([who.join("+"), +wide.toFixed(2), "island"]); return arc;
  }
  let [a, b] = [moved.get(key(s)), moved.get(key(e))];
  // The St Lawrence is a wide river mouth in the old map and a coast up to Québec in the new one: one shore takes the whole coast, the other shrinks to nothing.
  const maine = who.join() === "CA" && [...moved.values()].reduce((m, p) => (Math.hypot(p[0] + 67.2, p[1] - 45.18) < Math.hypot(m[0] + 67.2, m[1] - 45.18) ? p : m)); if (maine && a && b && wide > 15 && wide < 25) return [maine, maine];
  if (maine && wide > 100) { if (a[0] > -80) a = maine; else b = maine; }
  const abroad = who.length === 1 ? OVERSEAS[who[0]] ?? [] : who.includes("FR") ? ["GF"] : []; const force = (who.join() === "DK" && wide > 3) || (maine && wide > 100);
  if (a && b) { let best = null; let score = force ? 99 : 1; for (const c of [...who, ...abroad]) for (const { r, id } of ringsOf(c)) {
    const find = (p) => { let n = -1; let d = 0.3; for (let i = 0; i < r.length; i++) { if (Math.abs(r[i][1] - p[1]) > d) continue; const q = Math.hypot(r[i][0] - p[0], r[i][1] - p[1]); if (q < d || (q === 0 && d === 0)) { d = q; n = i; if (!q) break; } } return n; }; const i = find(a); const j = find(b); if (i < 0 || j < 0) continue;
    const walk = (from, to, step) => { const out = [r[from]]; for (let q = from; q !== to || out.length === 1; ) { q = (q + step + r.length) % r.length; out.push(r[q]); if (out.length > r.length + 1) break; } return out; };
    for (const w of [walk(i, j, 1), walk(i, j, -1)]) { const p = apart(arc, w); if (!force && (p.usual > Math.max(0.12, Math.min(0.25, wide * 0.05)) || p.most > Math.max(0.3, Math.min(1.2, wide * 0.1)))) continue; const back = apart(w, arc); if (!force && back.most > (p.usual < 0.07 && wide > 12 ? 7 : Math.max(0.5, Math.min(2.4, wide * 0.25)))) continue; const q = p.usual + p.most * 0.2 + back.most * 0.1; if (q < score) { score = q; best = { w, id, c }; } }
  } if (best) { used.get(best.c).add(best.id); report.swapped++; const w = [...best.w]; if (!same(w[0], a)) w.unshift(a); if (!same(w.at(-1), b)) w.push(b); return w; } }
  report.kept.push([who.join("+"), +wide.toFixed(2), a && b ? "path" : "end", s.join(), e.join(), String(a), String(b)]); return [a ?? s, ...arc.slice(1, -1), b ?? e];
});
const users = A.users.map((u) => u.map((c) => mine.findIndex((x) => x.code === c))); const rings = A.rings.map((x) => x.map((p) => p.map((r) => [...r])));

// Islands the old map left out.
const boxes = mine.flatMap((c) => c.polys.map((p) => p[0]));
for (const [i, c] of mine.entries()) for (const [n, poly] of (fineOf[c.code]?.polys ?? []).entries()) {
  const r = poly[0]; if (used.get(c.code).has(`${n}:0`) || Math.abs(area(r)) < 0.0006) continue; if (r.some((p) => B.nodes.has(key(p)))) continue; const tests = r.filter((_, k) => k % Math.max(1, Math.floor(r.length / 10)) === 0); if (c.code !== "DK" && tests.some(([x, y]) => boxes.some((o) => inside(o, x, y)))) continue;
  arcs.push([...r, r[0]]); users.push([i]); rings[i].push([[arcs.length - 1]]); report.added++;
}

// Land that isn't one of the 196: drawn, never asked about.
const extra = []; for (const c of finer) { if (own.has(c.code)) continue; for (const poly of c.polys) { const r = poly[0]; if (Math.abs(area(r)) < 0.0004) continue; const tests = r.filter((_, k) => k % Math.max(1, Math.floor(r.length / 12)) === 0); if (!["EH", "XK"].includes(c.code) && tests.filter(([x, y]) => boxes.some((o) => inside(o, x, y))).length > tests.length * 0.3) continue; extra.push({ code: c.code, r: [...r, r[0]] }); } }

// Canada comes in two pieces that meet along a line through Maine. One outline goes round both.
{ const n = mine.findIndex((c) => c.code === "CA"); const path = (id) => (id < 0 ? [...arcs[~id]].reverse() : arcs[id]); const flat = (id) => path(id).length < 3 && same(path(id)[0], path(id).at(-1)); const south = rings[n].findIndex((q) => q[0].some(flat)); const shore = rings[n][south][0].filter((id) => !flat(id)); const main = rings[n].find((q, k) => k !== south && q[0].some((id) => same(path(id).at(-1), path(shore[0])[0]))); if (!main || shore.length !== 1) throw new Error("Canada's two pieces were not found"); const at = main[0].findIndex((id) => same(path(id).at(-1), path(shore[0])[0])); main[0].splice(at + 1, 0, ...shore); rings[n].splice(south, 1); }

// Kosovo has no outline in the finer data, so it is the hole its neighbours leave. Northern Somalia is a gap in Locato's map: the whole of Somalia goes underneath.
const gaps = []; { const left = arcs.filter((a, k) => users[k].length === 1 && !same(a[0], a.at(-1)) && a.every(([x, y]) => x > 19.8 && x < 22 && y > 41.6 && y < 43.4)); const ring = [...left.shift()]; while (left.length) { const end = ring.at(-1); let best = 0; let turn = false; let d = 1e9; left.forEach((a, k) => { for (const back of [false, true]) { const q = back ? a.at(-1) : a[0]; const e = Math.hypot(q[0] - end[0], q[1] - end[1]); if (e < d) [d, best, turn] = [e, k, back]; } }); if (d > 0.05) break; const [a] = left.splice(best, 1); ring.push(...(turn ? [...a].reverse() : a).slice(1)); } if (Math.abs(area(ring)) < 0.8) throw new Error(`Kosovo came out at ${area(ring)}`); ring.push(ring[0]); gaps.push({ code: "XK", r: ring }); }
{ const r = fineOf.SO.polys.map((q) => q[0]).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)))[0]; gaps.push({ code: "SO", r: [...r, r[0]] }); } extra.push(...gaps); gaps.push(...extra.filter((e) => e.code === "EH"));
/** Where a country meets that land, its edge is a border and not a coast. */
const inner = []; { const spans = gaps.map((g) => [Math.min(...g.r.map((q) => q[0])) - 0.1, Math.min(...g.r.map((q) => q[1])) - 0.1, Math.max(...g.r.map((q) => q[0])) + 0.1, Math.max(...g.r.map((q) => q[1])) + 0.1]);
  arcs.forEach((a, k) => { if (users[k].length > 1 || a.length < 2) return; const home = mine[users[k][0]].polys.map((q) => q[0]); let run = null; for (let n = 0; n + 1 < a.length; n++) { const [p, q] = [a[n], a[n + 1]]; const x = (p[0] + q[0]) / 2; const y = (p[1] + q[1]) / 2; const near = gaps.filter((_, g) => x > spans[g][0] && x < spans[g][2] && y > spans[g][1] && y < spans[g][3]); let land = false; if (near.length) { const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; const [u, v] = [(-(q[1] - p[1]) / l) * 0.06, ((q[0] - p[0]) / l) * 0.06]; land = [[x + u, y + v], [x - u, y - v]].every(([s, t]) => home.some((o) => inside(o, s, t)) || near.some((g) => inside(g.r, s, t))); } if (land) { if (!run) { run = [p]; inner.push(run); } run.push(q); } else run = null; } });
  // A bend can fool the test for a point or two, so short breaks are closed and scraps are dropped.
  for (let n = 0; n + 1 < inner.length; n++) while (inner[n + 1] && Math.hypot(inner[n].at(-1)[0] - inner[n + 1][0][0], inner[n].at(-1)[1] - inner[n + 1][0][1]) < 0.25) inner[n].push(...inner.splice(n + 1, 1)[0]);
}
const borders = inner.filter((l) => Math.hypot(Math.max(...l.map((q) => q[0])) - Math.min(...l.map((q) => q[0])), Math.max(...l.map((q) => q[1])) - Math.min(...l.map((q) => q[1]))) > 0.12);

// Lakes on a border are cut out of the country outlines. Each outline is a Mercator picture of its country, 1000 units wide or high.
const merc = (lat) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI; const unmerc = (y) => (Math.atan(Math.exp((y * Math.PI) / 180)) * 360) / Math.PI - 90;
const outlines = {}; const outline = (code) => (outlines[code] ??= trace(code));
function trace(code) {
  const svg = fs.readFileSync(path.join(root, `public/assets/country-shapes/${code.toLowerCase()}.svg`), "utf8"); const list = [];
  for (const [, d] of svg.matchAll(/ d="([^"]+)"/g)) { let run = null; let x = 0; let y = 0; for (const [, c, a] of d.matchAll(/([MLHVCZ])([^MLHVCZ]*)/g)) { const n = (a.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number); if (c === "Z") continue; if (c === "M") list.push((run = [])); const step = c === "H" || c === "V" ? 1 : c === "C" ? 6 : 2; for (let i = 0; i < n.length; i += step) { if (c === "H") x = n[i]; else if (c === "V") y = n[i]; else [x, y] = n.slice(i + step - 2, i + step); run.push([x, y]); } } }
  // Placed by its outer edges, then nudged until its coast lies on the known one.
  const known = fineOf[code].polys.map((p) => p[0]).filter((r) => code !== "US" || r[0][0] < 0); const all = known.flat(); const box = (pts, f) => { let q = [1e9, 1e9, -1e9, -1e9]; for (const p of pts) { const [a, b] = f(p); q = [Math.min(q[0], a), Math.min(q[1], b), Math.max(q[2], a), Math.max(q[3], b)]; } return q; };
  const main = list.reduce((m, r) => (Math.abs(area(r)) > Math.abs(area(m)) ? r : m)); const big = known.reduce((m, r) => (Math.abs(area(r)) > Math.abs(area(m)) ? r : m)); const s = box(main, (p) => p); const k = box(big, ([a, b]) => [a, -merc(b)]); let sx = (k[2] - k[0]) / (s[2] - s[0]); let sy = (k[3] - k[1]) / (s[3] - s[1]); let ox = k[0] - s[0] * sx; let oy = k[1] - s[1] * sy;
  let k1 = (sx + sy) / 2; const flat = [...big, big[0]].map(([a, b]) => [a, -merc(b)]); const near = (p) => { let d = 1e9; let at = p; for (let i = 1; i < flat.length; i++) { const [ax, ay] = flat[i - 1]; if (Math.abs(ax - p[0]) > 4 || Math.abs(ay - p[1]) > 4) continue; const ux = flat[i][0] - ax; const uy = flat[i][1] - ay; const t = Math.max(0, Math.min(1, ((p[0] - ax) * ux + (p[1] - ay) * uy) / (ux * ux + uy * uy || 1))); const q = Math.hypot(ax + t * ux - p[0], ay + t * uy - p[1]); if (q < d) { d = q; at = [ax + t * ux, ay + t * uy]; } } return { d, at }; };
  const test = main.filter((_, i) => i % Math.max(1, Math.floor(main.length / 240)) === 0); let off = 0;
  for (let n = 0; n < 160; n++) {
    const hits = test.map((p) => ({ p, ...near([p[0] * k1 + ox, p[1] * k1 + oy]) })).sort((a, b) => a.d - b.d).slice(0, Math.floor(test.length * (n < 20 ? 0.8 : 0.5))); off = hits[Math.floor(hits.length / 2)].d;
    const m = hits.reduce((t, h) => [t[0] + h.p[0], t[1] + h.p[1], t[2] + h.at[0], t[3] + h.at[1]], [0, 0, 0, 0]).map((v) => v / hits.length); let up = 0; let down = 0; for (const h of hits) { const [a, b] = [h.p[0] - m[0], h.p[1] - m[1]]; up += a * (h.at[0] - m[2]) + b * (h.at[1] - m[3]); down += a * a + b * b; } k1 = up / down; ox = m[2] - m[0] * k1; oy = m[3] - m[1] * k1;
  }
  return { rings: list.map((r) => r.map(([a, b]) => [a * k1 + ox, unmerc(-(b * k1 + oy))])), off };
}
const LAKES = { "Great Lakes": [["US", "CA"], [-92.6, 41, -75.6, 49.3]], Victoria: [["UG", "TZ", "KE"], [31.4, -3.2, 34.9, 0.7]], Malawi: [["MW", "TZ", "MZ"], [33.6, -14.7, 35.5, -9.3]], Tanganyika: [["TZ", "CD", "BI", "ZM"], [28.8, -9.1, 31.4, -3.1]], Albert: [["UG", "CD"], [30.1, 0.9, 31.7, 2.5]], Titicaca: [["PE", "BO"], [-70.3, -16.8, -68.4, -14.9]] };

/** Which squares of a grid lie inside these rings. */
function stamp(rings, [x0, y0], step, w, h) { const out = new Uint8Array(w * h); for (let j = 0; j < h; j++) { const y = y0 + (j + 0.5) * step; const xs = []; for (const r of rings) for (let a = 0, b = r.length - 1; a < r.length; b = a++) if (r[a][1] > y !== r[b][1] > y) xs.push(((r[b][0] - r[a][0]) * (y - r[a][1])) / (r[b][1] - r[a][1]) + r[a][0]); xs.sort((a, b) => a - b); for (let n = 0; n + 1 < xs.length; n += 2) out.fill(1, j * w + Math.max(0, Math.min(w, Math.ceil((xs[n] - x0) / step - 0.5))), j * w + Math.max(0, Math.min(w, Math.ceil((xs[n + 1] - x0) / step - 0.5)))); } return out; }
const spread = (g, w, h, n, on) => { for (let t = 0; t < n; t++) { const q = g.slice(); for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; if (g[k] !== on && (g[k - 1] === on || g[k + 1] === on || g[k - w] === on || g[k + w] === on)) q[k] = on; } g = q; } return g; };
/** The outlines of the filled squares, as smooth lines. */
function contours(g, w, h, [x0, y0], step) {
  let f = Float32Array.from(g); for (let t = 0; t < 2; t++) { const q = f.slice(); for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; q[k] = (f[k] * 4 + (f[k - 1] + f[k + 1] + f[k - w] + f[k + w]) * 2 + f[k - w - 1] + f[k - w + 1] + f[k + w - 1] + f[k + w + 1]) / 16; } f = q; }
  const next = new Map(); const pt = (i, j, side) => { const v = (a, b) => f[b * w + a]; const [a, b] = side === 0 ? [[i, j], [i + 1, j]] : [[i, j], [i, j + 1]]; const p = v(...a); const q = v(...b); const t = (0.5 - p) / (q - p); return [x0 + (a[0] + (b[0] - a[0]) * t + 0.5) * step, y0 + (a[1] + (b[1] - a[1]) * t + 0.5) * step]; };
  const id = (i, j, side) => (j * w + i) * 2 + side; const at = new Map(); const link = (a, b) => { for (const e of [a, b]) if (!at.has(e.k)) at.set(e.k, e.p); next.set(a.k, b.k); };
  for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
    const [a, b, c, d] = [f[j * w + i] >= 0.5, f[j * w + i + 1] >= 0.5, f[(j + 1) * w + i + 1] >= 0.5, f[(j + 1) * w + i] >= 0.5]; const n = a + b * 2 + c * 4 + d * 8; if (!n || n === 15) continue; const S = () => ({ k: id(i, j, 0), p: pt(i, j, 0) }); const E = () => ({ k: id(i + 1, j, 1), p: pt(i + 1, j, 1) }); const T = () => ({ k: id(i, j + 1, 0), p: pt(i, j + 1, 0) }); const W = () => ({ k: id(i, j, 1), p: pt(i, j, 1) });
    if (n === 1) link(S(), W()); else if (n === 2) link(E(), S()); else if (n === 3) link(E(), W()); else if (n === 4) link(T(), E()); else if (n === 5) { link(S(), W()); link(T(), E()); } else if (n === 6) link(T(), S()); else if (n === 7) link(T(), W()); else if (n === 8) link(W(), T()); else if (n === 9) link(S(), T()); else if (n === 10) { link(E(), S()); link(W(), T()); } else if (n === 11) link(E(), T()); else if (n === 12) link(W(), E()); else if (n === 13) link(S(), E()); else link(W(), S());
  }
  const out = []; while (next.size) { const start = next.keys().next().value; const r = []; let k = start; while (next.has(k)) { r.push(at.get(k)); const q = next.get(k); next.delete(k); k = q; } if (r.length > 8) out.push([...r, r[0]]); } return out;
}
const lakes = []; for (const [name, [codes, [x0, y0, x1, y1]]] of Object.entries(LAKES)) {
  const step = name === "Great Lakes" ? 0.01 : 0.004; const w = Math.round((x1 - x0) / step); const h = Math.round((y1 - y0) / step); const land = new Uint8Array(w * h); const dry = new Uint8Array(w * h);
  for (const c of codes) { const a = stamp(fineOf[c].polys.flat(), [x0, y0], step, w, h); const o = outline(c); const b = stamp(o.rings, [x0, y0], step, w, h); for (let i = 0; i < a.length; i++) { land[i] |= a[i]; dry[i] |= b[i]; } }
  let wet = land.map((v, i) => (v && !dry[i] ? 1 : 0)); const thin = name === "Great Lakes" ? 3 : 5; wet = spread(spread(wet, w, h, thin, 0), w, h, thin, 1);
  const rings = contours(wet, w, h, [x0, y0], step).filter((r) => Math.abs(area(r)) > (name === "Great Lakes" ? 0.02 : 0.004)); lakes.push(...rings); if (process.argv.includes("--report")) console.log(name, codes.map((c) => `${c} ${outline(c).off.toFixed(3)}`).join(" "), "rings", rings.map((r) => Math.abs(area(r)).toFixed(2)).sort((a, b) => b - a).slice(0, 8).join(" "));
}

/** How much each point matters to a line: the size of the corner it makes, smallest corners taken off first. */
function weigh(line) {
  const n = line.length; const w = new Float64Array(n).fill(Infinity); if (n < 3) return w; const kx = Math.cos((line[n >> 1][1] * Math.PI) / 180) || 0.05; const L = Int32Array.from({ length: n }, (_, i) => i - 1); const R = Int32Array.from({ length: n }, (_, i) => i + 1);
  const size = (i) => { const [a, b, c] = [line[L[i]], line[i], line[R[i]]]; return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) * kx * 0.5; };
  const heap = []; const less = (a, b) => a[0] < b[0]; const push = (v) => { let i = heap.length; heap.push(v); while (i) { const p = (i - 1) >> 1; if (!less(heap[i], heap[p])) break; [heap[i], heap[p]] = [heap[p], heap[i]]; i = p; } }; const pop = () => { const top = heap[0]; const v = heap.pop(); if (heap.length) { heap[0] = v; let i = 0; for (;;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && less(heap[c], heap[m])) m = c; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
  const now = new Float64Array(n); for (let i = 1; i < n - 1; i++) push([(now[i] = size(i)), i]); let most = 0;
  while (heap.length) { const [v, i] = pop(); if (now[i] !== v || w[i] !== Infinity) continue; most = Math.max(most, v); w[i] = most; const [a, b] = [L[i], R[i]]; R[a] = b; L[b] = a; for (const j of [a, b]) if (j > 0 && j < n - 1) push([(now[j] = size(j)), j]); } return w;
}
/** Every line is stored once, at full detail, with a digit for each point: the furthest view that still needs it. 0 is the whole world, 3 is close up. */
const LEVELS = [[0.006, 0.01], [0.0014, 0.002], [0.0003, 0.0006], [0.00002, 0]];
const pack = (line, small) => {
  const w = weigh(line); const closed = line.length > 3 && same(line[0], line.at(-1)); const size = closed ? Math.abs(area(line)) * Math.cos((line[0][1] * Math.PI) / 180) : 99; const best = closed ? [...w].sort((a, b) => b - a)[Math.min(8, line.length - 1)] : Infinity;
  const d = []; let keep = ""; let x = 0; let y = 0; line.forEach((p, i) => { let n = LEVELS.findIndex(([t, least], l) => !(small && size < least) && w[i] >= Math.min(best, l === 3 && line.length < 400 ? t / 6 : t)); if (n < 0) return; const q = [Math.round(p[0] * Q), Math.round(p[1] * Q)]; if (keep && q[0] === x && q[1] === y && i < line.length - 1) return; d.push(q[0] - x, q[1] - y); keep += n; [x, y] = q; }); return [d, keep];
};
const lone = users.map((u) => u.length === 1); const sizes = mine.map((c, i) => Math.max(...rings[i].map((p) => { const ids = p[0]; return ids.length === 1 ? Math.abs(area(arcs[ids[0] < 0 ? ~ids[0] : ids[0]])) : 99; })));
const world = { q: Q, users: users.map((u) => (new Set(u).size === 1 && u.length > 1 ? [u[0], u[0]] : u)), countries: mine.map((c, i) => ({ code: c.code, rings: rings[i] })) };
const store = (name, lines, small) => { const all = lines.map((l, i) => pack(l, small(i))); world[name] = all.map((a) => a[0]); world[`${name}Keep`] = all.map((a) => a[1]); };
store("arcs", arcs, (i) => lone[i] && sizes[users[i][0]] > 0.2); store("extra", extra.map((e) => e.r), () => true); store("inner", borders, () => false); store("lakes", lakes, () => true);
const file = path.join(root, "public/assets/world-atlas.json"); fs.writeFileSync(file, JSON.stringify(world));
console.log(LEVELS.map((_, l) => `level ${l}: ${["arcs", "extra", "lakes"].map((k) => world[`${k}Keep`].reduce((t, a) => t + [...a].filter((c) => c <= l).length, 0)).join(" + ")}`).join(", "), "KB", Math.round(fs.statSync(file).size / 1024));
if (process.argv.includes("--report")) { const far = report.kept.filter((k) => k[1] > 0.6).sort((a, b) => b[1] - a[1]); console.log({ arcs: A.arcs.length, swapped: report.swapped, islands: report.islands, added: report.added, kept: report.kept.length, points: arcs.reduce((s, a) => s + a.length, 0), inner: borders.map((l) => `${l[0].map((v) => v.toFixed(1))} to ${l.at(-1).map((v) => v.toFixed(1))}`).join(" | "), extra: extra.length, extraPoints: extra.reduce((s, e) => s + e.r.length, 0) }); console.log(far.slice(0, 60).map((k) => k.slice(0, 3).join(" ")).join(" | ")); }
