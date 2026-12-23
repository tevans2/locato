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
    world.element.remove();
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

  function addCard(left: number, top: number): HTMLElement {
    const card = document.createElement("aside");
    card.dataset.mapCard = "";
    world.element.dataset.mapStage = "";
    world.element.append(card);
    vi.spyOn(card, "offsetWidth", "get").mockReturnValue(400);
    vi.spyOn(card, "offsetLeft", "get").mockReturnValue(left);
    vi.spyOn(card, "offsetTop", "get").mockReturnValue(top);
    return card;
  }

  it("centres the camera and keyboard aim above the bottom dock as the history grows", () => {
    const card = addCard(400, 530);
    card.style.setProperty("--map-dock", "bottom");
    const route = [[10, 0], [30, 0]] as const;
    world.map.fit(route, { now: true });
    expect(world.map.middle()).toEqual([600, 295]);
    expect(world.map.at([20, 0])[1]).toBeCloseTo(295);
    expect(world.map.at([20, 0])[0]).toBeCloseTo(600);
    const start = world.map.at(route[0]);
    vi.spyOn(card, "offsetTop", "get").mockReturnValue(390);
    world.map.fit(route, { now: true });
    expect(world.map.at(route[0])).toEqual(start);

    world.map.whole({ now: true });
    const [x, y] = world.map.at([14, 0]);
    expect(x).toBeCloseTo(600);
    card.hidden = true;
    world.map.whole({ now: true });
    expect(world.map.at([14, 0])[1]).toBeGreaterThan(y);
  });

  it("keeps both ends centred when folding the question on a tall phone", () => {
    vi.spyOn(world.canvas, "clientWidth", "get").mockReturnValue(390);
    const height = vi.spyOn(world.canvas, "clientHeight", "get").mockReturnValue(660);
    const route = [[14, 48], [104, 61]] as const;
    world.map.fit(route, { pad: 32, zoom: 0.78, now: true });
    const routeY = () => (world.map.at(route[0])[1] + world.map.at(route[1])[1]) / 2;
    world.map.drawNow();
    expect(routeY()).toBeCloseTo(330);
    height.mockReturnValue(710);
    world.map.drawNow();
    expect(routeY()).toBeCloseTo(355);
  });

  it("keeps a side card clear and ignores a tray below the map", () => {
    const card = addCard(48, 390);
    world.map.fit([[20, 0]], { now: true });
    expect(world.map.middle()).toEqual([824, 350]);
    expect(world.map.at([20, 0])[0]).toBeCloseTo(824);
    card.style.setProperty("--map-dock", "bottom");
    vi.spyOn(card, "offsetTop", "get").mockReturnValue(700);
    expect(world.map.middle()).toEqual([600, 350]);
  });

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
