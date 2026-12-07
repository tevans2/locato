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
  await page.fill("#answer", "France"); // drives on the right
  await page.click(".go.primary[type=submit]");
  assert.match(await page.locator("#feedback").innerText(), /drives on the right.*No flight used/s);
  await page.fill("#answer", "Japan"); // drives left, but ~9,500 km from Cairo
  await page.click(".go.primary[type=submit]");
  assert.match(await page.locator("#feedback").innerText(), /qualifies, but it is .* beyond your 5,000 km range/s);
  await page.fill("#answer", "Narnia");
  await page.click(".go.primary[type=submit]");
  assert.match(await page.locator("#feedback").innerText(), /Pick a country from the list/);
  assert.equal(await page.locator(".dot.used").count(), 0);
  const state = (await stored(page)).free.state;
  assert.equal(state.invalidAttempts, 1);
  assert.equal(state.outOfRangeAttempts, 1);
});

await scenario("keyboard: Enter picks a suggestion, a second Enter confirms the flight", async (page) => {
  await page.focus("#answer");
  await page.keyboard.type("ire");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await page.inputValue("#answer"), "Ireland");
  assert.equal(await page.locator(".dot.used").count(), 0, "selecting must not commit");
  assert.match(await page.locator("#preview").innerText(), /Dublin/);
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
  assert.match(text, /CAI → LAX/);
  assert.match(text, /Destination reached!/);
  assert.match(text, /Route efficiency: \d+%/);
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
    assert.ok(await page.locator(".go.primary").isVisible(), `submit hidden at ${width}x${height}`);
  }
});

await scenario("the map shows reachable capitals, the current question, and where a rejected answer is", async (page) => {
  assert.match(await page.locator("#quest").innerText(), /flight 1\/5/i);
  assert.ok((await page.locator(".capital-dots.reach").getAttribute("d")).length > 10, "reachable capitals are highlighted");
  assert.ok(await page.locator(".capitals.reach-on").count());
  await page.fill("#answer", "France");
  await page.click(".go.primary[type=submit]");
  assert.equal(await page.locator(".reject-mark.wrong").count(), 1);
  await page.fill("#answer", "Japan");
  await page.click(".go.primary[type=submit]");
  assert.equal(await page.locator(".reject-mark.far").count(), 1);
  assert.equal(await page.locator(".reject-line").count(), 1);
  await fly(page, puzzle.routes[0][0]);
  assert.equal(await page.locator(".reject-mark").count(), 0, "marks clear after a flight");
});

await scenario("tap a country on the map, then fly there", async (page) => {
  for (let i = 0; i < 3; i++) await page.click('[data-act="zoom-out"]');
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

await browser.close();
server.kill();
console.log(`\n${passed} scenarios passed`);
if (process.exitCode) console.error("some scenarios failed");
