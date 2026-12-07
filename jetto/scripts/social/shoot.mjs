import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const shots = [
  ["og.html", "../../public/og.png", { width: 1200, height: 630 }, false],
  ["icon180.html", "../../public/apple-touch-icon.png", { width: 180, height: 180 }, false],
  ["icon512.html", "../../public/icon-512.png", { width: 512, height: 512 }, true],
];
for (const [html, out, viewport, transparent] of shots) {
  const page = await browser.newPage({ viewport });
  await page.goto("file://" + here(html));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({ path: here(out), omitBackground: transparent });
  await page.close();
  console.log("wrote", out);
}
await browser.close();
