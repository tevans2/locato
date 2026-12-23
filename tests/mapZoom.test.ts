// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorldMap, type WorldMap } from "../src/ui/map/worldMap";

/** A pen that draws nothing: only where the map is looking matters here. */
const pen = (): unknown => new Proxy({ measureText: () => ({ width: 40 }) } as Record<string | symbol, unknown>, {
  get: (known, key) => known[key] ?? (() => undefined),
  set: () => true,
});

/** Two fingers on a trackpad: gentle, quick, then a long tail. */
const SWIPE = [2, 6, 14, 25, 38, 52, 60, 64, 60, 55, 50, 46, 42, 38, 35, 32, 28, 25, 22, 19, 17, 15, 13, 11, 9, 8, 7, 6, 5, 4, 3, 3, 2, 2, 1, 1, ...Array<number>(30).fill(0)];

describe("zooming the world map", () => {
  let world: WorldMap;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    vi.stubGlobal("Path2D", class { moveTo(): void {} lineTo(): void {} closePath(): void {} addPath(): void {} });
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => JSON.parse(readFileSync("public/assets/world-atlas.json", "utf8")) as unknown }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(pen as never);
    vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(1200);
    vi.spyOn(HTMLCanvasElement.prototype, "clientHeight", "get").mockReturnValue(700);
    world = createWorldMap({ label: "World map", aim: true });
    document.body.append(world.element);
    await new Promise<void>((resolve) => world.map.whenReady(resolve));
    world.map.whole({ now: true });
    vi.advanceTimersToNextFrame();
  });
  afterEach(() => {
    world.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Pixels between two places: how far in the map is. */
  const scale = (): number => world.map.at([20, 0])[0] - world.map.at([10, 0])[0];
  const turnWheel = (pixels: number): void => {
    if (pixels) world.canvas.dispatchEvent(Object.assign(new Event("wheel", { cancelable: true }), { deltaY: -pixels, deltaMode: 0, ctrlKey: false, clientX: 700, clientY: 300 }));
    vi.advanceTimersToNextFrame();
  };

  it("grows and slows evenly through a trackpad swipe, with no stall and no jump", () => {
    let before = scale();
    const start = before;
    const growth = SWIPE.map((pixels) => {
      turnWheel(pixels);
      const now = scale();
      const grown = now / before - 1;
      before = now;
      return grown;
    });
    expect(before / start).toBeGreaterThan(5);
    expect(Math.max(...growth)).toBeLessThan(0.14);
    growth.slice(1).forEach((grown, i) => expect(Math.abs(grown - growth[i]!)).toBeLessThan(0.03));
  });

  it("keeps the place under the pointer where it is", () => {
    const place = world.map.from(700, 300)!;
    for (const pixels of SWIPE) {
      turnWheel(pixels);
      const [x, y] = world.map.at(place);
      expect(Math.hypot(x - 700, y - 300)).toBeLessThan(1);
    }
  });

  it("follows a pinch exactly", () => {
    const touch = (type: string, pointerId: number, clientX: number): void => {
      world.canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId, pointerType: "touch", button: 0, clientX, clientY: 300 }));
    };
    const start = scale();
    touch("pointerdown", 1, 550);
    touch("pointerdown", 2, 650);
    for (let step = 0; step <= 50; step += 1) {
      touch("pointermove", 1, 550 - step * 2);
      touch("pointermove", 2, 650 + step * 2);
      vi.advanceTimersToNextFrame();
    }
    // The fingers end three times as far apart as they began.
    expect(scale() / start).toBeCloseTo(3, 1);
  });

  it("never zooms out past the whole world", () => {
    const start = scale();
    for (let i = 0; i < 40; i += 1) turnWheel(200);
    for (let i = 0; i < 120; i += 1) turnWheel(-200);
    expect(scale()).toBeLessThanOrEqual(start + 1e-6);
    expect(scale()).toBeGreaterThan(start * 0.8);
  });
});
