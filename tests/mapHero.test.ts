// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { createMapHero } from "../src/ui/components/mapHero";
import type { MapHero } from "../src/ui/components/mapHero";

// A map whose shapes are already loaded, as they are after any map round: it answers straight away.
vi.mock("../src/ui/map/worldMap", () => ({
  createWorldMap: () => ({
    element: document.createElement("div"),
    map: { whenReady: (run: () => void) => run(), set: vi.fn() },
    setLabel: vi.fn(),
    destroy: vi.fn(),
  }),
}));

describe("createMapHero", () => {
  it("lets `show` use the hero it belongs to, even when the map is already loaded", async () => {
    const shown: MapHero[] = [];
    const hero: MapHero = createMapHero({ label: "World map", words: [], show: () => shown.push(hero) });
    await Promise.resolve();
    expect(shown).toEqual([hero]);
  });

  it("draws nothing on a page that closed first", async () => {
    const show = vi.fn();
    createMapHero({ label: "World map", words: [], show }).destroy();
    await Promise.resolve();
    expect(show).not.toHaveBeenCalled();
  });
});
