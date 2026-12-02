// Run with Node 24+ from the repository root. The game boundaries are the source for every plate.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { geoArea, geoAzimuthalEqualArea, geoDistance, geoGraticule, geoPath } from "d3-geo";
import { DAILY_THEMES } from "../src/core/dailyThemes.ts";

const records = JSON.parse(readFileSync("node_modules/world-countries/countries.json"));
const places = new Map(records.map(r => [r.cca2, { name: r.name.common, point: [...r.latlng].reverse() }]));
const features = JSON.parse(readFileSync("public/assets/world-map.json")).map(feature => {
  const { geometry } = feature;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const coordinates = polygons.map(poly => poly.map((ring, index) => {
    const kept = [ring[0]];
    for (const p of ring.slice(1, -1)) {
      const last = kept.at(-1);
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.22) kept.push(p);
    }
    kept.push(kept[0]);
    const points = kept.length > 3 ? kept : ring;
    const clockwise = geoArea({ type: "Polygon", coordinates: [points] }) < 2 * Math.PI;
    return clockwise === (index === 0) ? points : [...points].reverse();
  }));
  return { code: feature.code, geometry: { type: "MultiPolygon", coordinates } };
});
const directory = "public/assets/field-maps";
mkdirSync(directory, { recursive: true });
const xml = s => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
for (const theme of DAILY_THEMES) {
  const selected = theme.countryCodes.map(code => places.get(code)).filter(Boolean);
  const totalDistance = p => selected.reduce((sum, c) => sum + geoDistance(c.point, p), 0);
  const centre = [...selected].sort((a, b) => totalDistance(a.point) - totalDistance(b.point))[0].point;
  const distances = selected.map(c => geoDistance(c.point, centre)).sort((a,b) => a-b);
  const spread = distances[Math.floor(distances.length * 0.75)];
  const scale = Math.min(1150, Math.max(198, 157 / Math.max(0.13, spread)));
  const projection = geoAzimuthalEqualArea().rotate([-centre[0], -centre[1]]).scale(scale)
    .translate([265, 170]).clipAngle(88).clipExtent([[-3, -3], [533, 343]]);
  const path = geoPath(projection).digits(1);
  const land = features.map(f => {
    const d = path(f.geometry);
    return d ? '<path fill="' + (theme.countryCodes.includes(f.code) ? '#244c3c' : '#e4c477') + '" d="' + d + '"/>' : '';
  }).join('');
  const boxes = [];
  const labels = selected.flatMap(place => {
    const [x, y] = projection(place.point);
    if (geoDistance(centre, place.point) > 1.4 || boxes.length === 6 || y < 28 || y > 303) return [];
    const width = Math.max(20, place.name.length * 6.2);
    if (x < 14 + width / 2 || x > 516 - width / 2 || boxes.some(b => Math.abs(b.x - x) < (b.width + width) / 2 + 8 && Math.abs(b.y - y) < 22)) return [];
    boxes.push({x, y, width});
    return '<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '">' + xml(place.name.toUpperCase()) + '</text>';
  }).join('');
  const grid = path(geoGraticule().step(scale > 560 ? [5, 5] : [15, 15])());
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 530 340"><defs><pattern id="sea" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".6" fill="#826831" opacity=".38"/></pattern></defs><rect width="530" height="340" fill="#f3ce76"/><rect width="530" height="340" fill="url(#sea)"/><g stroke="#a98b53" stroke-width=".8" stroke-linejoin="round">' + land + '</g><path d="' + grid + '" fill="none" stroke="#927a48" stroke-width=".65" opacity=".58"/><g text-anchor="middle" fill="#fff4d1" stroke="#244c3c" stroke-width="3" stroke-linejoin="round" paint-order="stroke" font-family="Arial, sans-serif" font-size="9" font-weight="bold" letter-spacing="1.2">' + labels + '</g></svg>';
  writeFileSync(directory + '/' + theme.id + '.svg', svg);
}
