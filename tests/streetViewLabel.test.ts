import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Google writes the place's name along the top of its Street View frame. Showing it gives the answer away.
describe("Google's place label", () => {
  it.each([
    ["Street View country", "src/styles/street.css", /\.streetview-stage \.streetview-frame \{ top: calc\(-1 \* var\(--google-label\)\); height: calc\(100% \+ var\(--google-label\)\); \}/],
    ["GeoGuessr in a room", "src/styles/multiplayer-hub.css", /\.mp-street iframe\.geo-panorama \{ top: -160px; height: calc\(100% \+ 160px\); \}/],
  ])("is kept out of sight in %s", (_name, file, rule) => {
    expect(readFileSync(file, "utf8")).toMatch(rule);
  });
});
