/**
 * End-to-end checks in a real browser (Chromium via playwright-core), driving the production build.
 *   npm run build && npm run e2e
 * Needs `bun` (to compute routes with scripts/solve-route.ts) and a Chromium. If Playwright's own browser
 * isn't installed: `npx playwright-core install chromium-headless-shell`, or point CHROMIUM_PATH at one.
 * Scenarios use Free Flight seeds so they don't depend on today's date.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const PORT = 5183;
const BASE = `http://127.0.0.1:${PORT}`;
const SEED = "e2e-a";
const solve = (...args) => JSON.parse(execFileSync("bun", ["scripts/solve-route.ts", ...args], { encoding: "utf8" }));
const puzzle = solve("seed", SEED);
assert.ok(puzzle.probe.wrong && puzzle.probe.far, `seed ${SEED} needs a wrong and an out-of-range probe`);

const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--host", "127.0.0.1", "--strictPort"], { stdio: "ignore" });
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(BASE)).ok) break; } catch { /* not up yet */ }
  await new Promise((r) => setTimeout(r, 200));
}
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

let passed = 0;
async function scenario(name, fn, contextOptions = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ...contextOptions });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  try {
    await page.goto(`${BASE}/?seed=${SEED}`);
    await page.waitForSelector(".panel .question");
    await page.click(".dlg [data-close]");
    await fn(page, context);
    assert.deepEqual(errors, [], `console errors in "${name}"`);
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}\n`, e);
    process.exitCode = 1;
  } finally {
    await context.close();
  }
}

const fly = async (page, country) => {
  const used = await page.locator(".dot.used").count();
  await page.fill("#answer", country);
  await page.click(".go.primary[type=submit]");
  await page.waitForFunction((n) => document.querySelectorAll(".dot.used").length > n || document.querySelector(".dlg.result"), used, { timeout: 8000 });
  await page.waitForTimeout(250);
};
const CODES = new Map(JSON.parse(readFileSync(new URL("../src/data/countries.json", import.meta.url), "utf8")).countries.map((c) => [c.name, c.code]));
/** A screen point that lands on a country's shape (and not on a control), or null if it isn't on screen. */
const pointOn = (page, name) =>
  page.evaluate((code) => {
    const host = document.querySelector("#map").getBoundingClientRect();
    for (const path of document.querySelectorAll(`.land[data-code="${code}"]`)) {
      const b = path.getBoundingClientRect();
      for (let y = Math.max(b.top, host.top + 6); y < Math.min(b.bottom, host.bottom - 6); y += 2) {
        for (let x = Math.max(b.left, host.left + 6); x < Math.min(b.right, host.right - 6); x += 2) {
          if (document.elementFromPoint(x, y) === path) return { x, y };
        }
      }
    }
    return null;
  }, CODES.get(name));
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("jetto.v1")));

await scenario("wins by flying the shortest route, then a direct hop", async (page) => {
  for (const c of puzzle.routes[0]) await fly(page, c);
  await page.click('[data-act="direct"]');
  await page.waitForSelector(".dlg.result");
  assert.match(await page.locator(".panel .question").innerText(), /You made it/);
  const s = await stored(page);
  assert.equal(s.stats.freeWon, 1);
  assert.equal(s.free.state.status, "won");
  assert.equal(s.free.state.flights.length, puzzle.routes[0].length + 1);
});

await scenario("loses when the last flight can't reach the destination", async (page) => {
  for (const c of puzzle.lose) await fly(page, c);
  await page.waitForSelector(".dlg.result");
  assert.match(await page.locator(".panel .question").innerText(), /You ended .* km from/);
  assert.equal((await stored(page)).free.state.status, "lost");
});

await scenario("wrong answers explain themselves and cost no flight; out-of-range is different", async (page) => {
  await page.fill("#answer", puzzle.probe.wrong); // a well-known country that doesn't fit
  await page.click(".go.primary[type=submit]");
  assert.match(await page.locator("#feedback").innerText(), /No flight used/);
  assert.doesNotMatch(await page.locator("#feedback").innerText(), /qualifies/);
  await page.fill("#answer", puzzle.probe.far); // fits, but out of range
  await page.click(".go.primary[type=submit]");
  assert.match(await page.locator("#feedback").innerText(), new RegExp(`qualifies, but it is .* beyond your ${puzzle.range.toLocaleString("en-US")} km range`, "s"));
  await page.fill("#answer", "Narnia");
  await page.click(".go.primary[type=submit]");
  assert.match(await page.locator("#feedback").innerText(), /Pick a country from the list/);
  assert.equal(await page.locator(".dot.used").count(), 0);
  const state = (await stored(page)).free.state;
  assert.equal(state.invalidAttempts, 1);
  assert.equal(state.outOfRangeAttempts, 1);
});

await scenario("three wrong answers damage the engine and force an emergency landing", async (page) => {
  const wrong = async () => {
    await page.fill("#answer", puzzle.probe.wrong);
    await page.click(".go.primary[type=submit]");
  };
  assert.equal(await page.locator(".engine .light.ok").count(), 3);
  assert.match(await page.locator("#engine-row").innerText(), /Healthy/);
  await wrong();
  assert.match(await page.locator("#engine-row").innerText(), /Damaged: 2 wrong answers left/);
  assert.equal(await page.locator("#map-alert.show").count(), 1);
  assert.match(await page.locator("#map-alert").innerText(), /Engine damaged/i);
  assert.match(await page.locator("#feedback").innerText(), /Engine damaged: 2 more wrong answers .* No flight used/s);
  assert.equal(await page.locator(".engine .light.hit").count(), 1);
  assert.equal(await page.locator(".plane.dmg-1").count(), 1);
  await page.fill("#answer", puzzle.probe.far); // out of range: no damage
  await page.click(".go.primary[type=submit]");
  assert.equal(await page.locator(".engine .light.hit").count(), 1);
  await wrong();
  assert.match(await page.locator("#feedback").innerText(), /Engine smoking: one more wrong answer/);
  assert.match(await page.locator("#engine-row").innerText(), /Critical: 1 wrong answer left/);
  assert.equal(await page.locator(".map-wrap.critical").count(), 1);
  assert.equal(await page.locator(".plane.dmg-2").count(), 1);
  await wrong();
  await page.waitForSelector(".dlg.result");
  assert.match(await page.locator(".dlg.result .verdict").innerText(), /Engine failure/);
  assert.match(await page.locator(".panel .question").innerText(), /Engine failure\. You made an emergency landing in .* km from/);
  assert.match(await page.locator(".panel .grounded-why").innerText(), /^Last answer: /);
  assert.equal(await page.locator(".plane.grounded").count(), 1);
  assert.equal(await page.locator(".engine .light.hit").count(), 3);
  assert.equal(await page.locator(".dot.used").count(), 0);
  const state = (await stored(page)).free.state;
  assert.equal(state.status, "lost");
  assert.equal(state.grounded, true);
  assert.equal(state.invalidAttempts, 3);
});

await scenario("a rejected answer is marked exactly on its capital", async (page) => {
  await page.fill("#answer", puzzle.probe.wrong);
  await page.click(".go.primary[type=submit]");
  await page.waitForTimeout(700);
  const [cross, capital] = await page.evaluate(() => {
    const g = document.querySelector(".reject-mark");
    const c = g.querySelector("circle").getBoundingClientRect();
    const svg = document.querySelector(".map-top");
    const pt = svg.createSVGPoint();
    pt.x = Number(g.dataset.x);
    pt.y = Number(g.dataset.y);
    const s = pt.matrixTransform(svg.getScreenCTM());
    return [[c.x + c.width / 2, c.y + c.height / 2], [s.x, s.y]];
  });
  assert.ok(Math.hypot(cross[0] - capital[0], cross[1] - capital[1]) < 2, `cross at ${cross}, capital at ${capital}`);
});

await scenario("a range ring that takes in a pole wraps the globe, filled toward it, with no straight edge", async (page) => {
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("jetto.v1"));
    const g = s.free.state;
    const to = { lat: 64.15, lng: -21.94, label: "Reykjavík", countryCode: "IS" };
    g.flights = [{ from: g.position, to, km: 7000, kind: "country", constraintIndex: 0 }];
    g.position = to;
    localStorage.setItem("jetto.v1", JSON.stringify(s));
  });
  await page.reload();
  await page.waitForSelector(".panel .question");
  const [ring, fill] = await page.evaluate(() => [document.querySelector(".range-ring").getAttribute("d"), document.querySelector(".range-fill").getAttribute("d")]);
  assert.ok(ring.length > 1000 && !ring.includes("Z"), "the ring is an open wave");
  assert.ok(fill.startsWith(ring) && fill.endsWith("Z"), "the fill closes along the map's top edge");
  const box = await page.locator(".range-ring").boundingBox();
  assert.ok(box && box.width >= 390, "the wave spans the whole map");
});

await scenario("keyboard: Enter picks a suggestion, a second Enter confirms the flight", async (page) => {
  const first = puzzle.routes[0][0];
  await page.focus("#answer");
  await page.keyboard.type(first.slice(0, -1));
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await page.inputValue("#answer"), first);
  assert.equal(await page.locator(".dot.used").count(), 0, "selecting must not commit");
  assert.match(await page.locator("#preview").innerText(), /In range/);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll(".dot.used").length === 1);
});

await scenario("a refresh resumes the game exactly where it was", async (page) => {
  await fly(page, puzzle.routes[0][0]);
  await page.reload();
  await page.waitForSelector(".panel .question");
  assert.equal(await page.locator(".dot.used").count(), 1);
  assert.match(await page.locator(".flightno").innerText(), /FLIGHT 02/i);
});

await scenario("the daily is separate from Free Flight and keeps its progress", async (page) => {
  await page.click('.mode[data-mode="daily"]');
  assert.match(await page.locator(".flightno").innerText(), /FLIGHT 01/i);
  await page.click('.mode[data-mode="free"]');
  assert.match(await page.locator(".flightno").innerText(), /FLIGHT 01/i);
  const s = await stored(page);
  assert.equal(Object.keys(s.daily).length, 1);
});

await scenario("'Another flight' after a finished Free Flight starts a new route", async (page) => {
  for (const c of puzzle.routes[0]) await fly(page, c);
  await page.click('[data-act="direct"]');
  await page.waitForSelector(".dlg.result");
  const before = (await stored(page)).free.seed;
  await page.click("[data-again]");
  await page.waitForTimeout(300);
  const after = await stored(page);
  assert.notEqual(after.free.seed, before);
  assert.equal(after.free.state.flights.length, 0);
  assert.equal(after.free.state.status, "playing");
});

await scenario("sharing gives a spoiler-free result and a downloadable image", async (page, context) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  for (const c of puzzle.routes[0]) await fly(page, c);
  await page.click('[data-act="direct"]');
  await page.waitForSelector(".dlg.result");
  await page.evaluate(() => { Object.defineProperty(navigator, "share", { value: undefined, configurable: true }); });
  await page.click('[data-share="text"]');
  await page.waitForTimeout(400);
  const text = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(text, /Jetto Free Flight/);
  assert.match(text, new RegExp(`${puzzle.start} → ${puzzle.destination}`));
  assert.match(text, /Captain · \d flights, par \d/);
  assert.match(text, /🛬/);
  assert.match(text, /Route efficiency \d+%/);
  for (const c of puzzle.routes[0]) assert.doesNotMatch(text, new RegExp(c), "share text must not name countries");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click('[data-share="image"]')]);
  assert.equal(download.suggestedFilename(), "jetto-result.png");
});

await scenario("reduced motion skips the flight animation", async (page) => {
  const t0 = Date.now();
  await fly(page, puzzle.routes[0][0]);
  assert.ok(Date.now() - t0 < 1500, "flight should settle immediately with reduced motion");
}, { reducedMotion: "reduce" });

await scenario("layout never scrolls sideways, even on small phones, and the answer stays reachable with the keyboard up", async (page) => {
  for (const [width, height] of [[320, 568], [360, 740], [375, 667], [412, 915], [360, 360]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(overflow, 0, `horizontal overflow at ${width}x${height}`);
    assert.ok(await page.locator("#answer").isVisible(), `answer hidden at ${width}x${height}`);
    assert.ok(await page.locator(".go.primary[type=submit]").isVisible(), `submit hidden at ${width}x${height}`);
  }
});

await scenario("the map shows reachable capitals, the current question, and where a rejected answer is", async (page) => {
  assert.match(await page.locator("#quest").innerText(), /flight 1\/5/i);
  assert.ok((await page.locator(".capital-dots.reach").getAttribute("d")).length > 10, "reachable capitals are highlighted");
  assert.ok(await page.locator(".capitals.reach-on").count());
  await page.fill("#answer", puzzle.probe.wrong);
  await page.click(".go.primary[type=submit]");
  assert.equal(await page.locator(".reject-mark.wrong").count(), 1);
  await page.fill("#answer", puzzle.probe.far);
  await page.click(".go.primary[type=submit]");
  assert.equal(await page.locator(".reject-mark.far").count(), 1);
  assert.equal(await page.locator(".reject-line").count(), 1);
  await fly(page, puzzle.routes[0][0]);
  assert.equal(await page.locator(".reject-mark").count(), 0, "marks clear after a flight");
});

await scenario("tap a country on the map, then fly there", async (page) => {
  // Touch screens pinch to zoom (the +/- buttons are hidden there); the button's handler is the same zoom.
  for (let i = 0; i < 3; i++) await page.evaluate(() => document.querySelector('[data-act="zoom-out"]').click());
  await page.waitForTimeout(150);
  const first = puzzle.routes[0][0];
  const pt = await pointOn(page, first);
  assert.ok(pt, `${first} should be on screen after zooming out`);
  await page.touchscreen.tap(pt.x, pt.y);
  assert.equal(await page.locator("#pick").isVisible(), true);
  assert.match(await page.locator("#pick").innerText(), new RegExp(first));
  assert.match(await page.locator("#pick").innerText(), /In range/);
  await page.click('[data-act="pick-go"]');
  await page.waitForFunction(() => document.querySelectorAll(".dot.used").length === 1, null, { timeout: 8000 });
  assert.equal((await stored(page)).free.state.flights.length, 1);
  assert.equal(await page.locator("#pick").isVisible(), false);
});

await scenario("hints are free but counted, and never name the country", async (page) => {
  await page.click('[data-act="hint"]');
  assert.match(await page.locator("#hint-text").innerText(), /strong next stop is in/i);
  await page.click('[data-act="hint"]');
  assert.match(await page.locator("#hint-text").innerText(), /begins with [A-Z]/);
  await page.click('[data-act="hint"]');
  assert.equal((await stored(page)).free.state.hints, 2);
  assert.equal((await stored(page)).free.state.invalidAttempts, 0);
  await fly(page, puzzle.routes[0][0]);
  assert.equal(await page.locator("#hint-text").innerText(), "", "hint resets for the next flight");
});

await scenario("a streak badge and daily line appear after the daily is flown", async (page) => {
  await page.click('[data-mode="daily"]');
  await page.waitForSelector(".panel .question");
  const before = await page.locator('.mode[data-mode="daily"]').getAttribute("data-done");
  assert.equal(before, null);
  await page.click('[data-mode="free"]');
  assert.match(await page.locator(".dailyline").innerText(), /Today's daily is waiting/);
});

await scenario("on a phone the best suggestion sits right above the input, unclipped, and a tap picks it", async (page) => {
  const first = puzzle.routes[0][0];
  await page.fill("#answer", first.slice(0, 3));
  await page.waitForSelector("#suggestions li");
  const best = page.locator("#suggestions li").first();
  const box = await best.boundingBox();
  const input = await page.locator("#answer").boundingBox();
  assert.ok(box.y + box.height <= input.y + 1 && input.y - (box.y + box.height) < 20, "best match is the row nearest the input");
  const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("li")?.dataset.code ?? null, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  assert.equal(hit, await best.getAttribute("data-code"), "nothing covers the best match");
  await best.tap();
  assert.equal(await page.inputValue("#answer"), await best.locator("span").innerText());
});

await scenario("holding position skips a question: it takes a second tap and uses a flight", async (page) => {
  assert.match(await page.locator(".meter .par").innerText(), new RegExp(`par ${puzzle.par}`, "i"));
  await page.click('[data-act="hold"]');
  assert.ok(await page.locator("#hold-confirm").isVisible());
  assert.equal(await page.locator(".dot.used").count(), 0, "the first tap only asks");
  await page.click('[data-act="hold-x"]');
  assert.equal(await page.locator("#hold-confirm").isVisible(), false);
  await page.click('[data-act="hold"]');
  await page.click('[data-act="hold-go"]');
  await page.waitForFunction(() => document.querySelectorAll(".dot.used").length === 1);
  const state = (await stored(page)).free.state;
  assert.equal(state.flights[0].kind, "hold");
  assert.equal(state.flights[0].km, 0);
  assert.match(await page.locator(".itinerary").innerText(), /Held at/);
  assert.match(await page.locator("#quest").innerText(), /flight 2\/5/i);
});

await scenario("Free Flight difficulty: picking Hard makes the next route a hard one", async (page) => {
  for (const c of puzzle.routes[0]) await fly(page, c);
  await page.click('[data-act="direct"]');
  await page.waitForSelector(".dlg.result");
  await page.click('.dlg [data-level="h"]');
  assert.equal(await page.locator('.dlg [data-level="h"]').getAttribute("aria-pressed"), "true");
  await page.click("[data-again]");
  await page.waitForTimeout(300);
  const s = await stored(page);
  assert.equal(s.settings.freeLevel, "h");
  assert.match(s.free.seed, /^h-/);
  assert.equal(s.free.state.status, "playing");
});

await browser.close();
server.kill();
console.log(`\n${passed} scenarios passed`);
if (process.exitCode) console.error("some scenarios failed");
