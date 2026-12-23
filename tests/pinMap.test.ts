// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { createPinMap, type PinMap } from "../src/ui/components/PinMap";
import { createMapTapGlobe } from "../src/ui/components/MapTapGlobe";

vi.mock("../src/ui/components/MapTapGlobe", () => ({ createMapTapGlobe: vi.fn() }));

function setup() {
  const globe = {
    element: document.createElement("div"),
    reset: vi.fn(), reveal: vi.fn(), revealMultiplayer: vi.fn(),
    setAcceptingGuesses: vi.fn(), destroy: vi.fn(),
  } satisfies PinMap;
  const controller = new AbortController();
  const factory = vi.mocked(createMapTapGlobe).mockReset().mockReturnValue(globe);
  const map = createPinMap({ signal: controller.signal, onGuess: vi.fn() });
  return { map, globe, controller, factory };
}

describe("loading the MapTap globe", () => {
  it("applies the latest round state if a room reveals its pins before the globe mounts", async () => {
    const { map, globe, controller } = setup();
    const target = { lat: 50, lng: 1, name: "English Channel" };
    const pins = [{ lat: 48, lng: -2, label: "Alex", color: "#123456" }];
    map.revealMultiplayer(target, pins);
    await vi.waitFor(() => expect(map.element.firstElementChild).toBe(globe.element));
    expect(globe.setAcceptingGuesses).toHaveBeenLastCalledWith(false);
    expect(globe.revealMultiplayer).toHaveBeenCalledWith(target, pins);
    controller.abort();
    map.destroy();
    expect(globe.destroy).toHaveBeenCalledTimes(1);
  });

  it("discards a stale reveal when a new round starts while the globe loads", async () => {
    const { map, globe } = setup();
    map.revealMultiplayer({ lat: 12, lng: 11 }, []);
    map.reset();
    map.setAcceptingGuesses(false);
    await vi.waitFor(() => expect(globe.setAcceptingGuesses).toHaveBeenCalledWith(false));
    expect(globe.revealMultiplayer).not.toHaveBeenCalled();
    map.destroy();
  });

  it("does not create a WebGL context after leaving during the import", async () => {
    const { controller, factory } = setup();
    controller.abort();
    await import("../src/ui/components/MapTapGlobe");
    expect(factory).not.toHaveBeenCalled();
  });
});
