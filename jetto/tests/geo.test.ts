import { describe, expect, it } from "vitest";
import { arcPoints, bearingDeg, destinationPoint, distanceKm, interpolate, nearestLng, wrapLng } from "../src/engine/geo";

describe("great-circle distance", () => {
  it("matches known city pairs", () => {
    const london = { lat: 51.51, lng: -0.13 };
    const newYork = { lat: 40.71, lng: -74.01 };
    expect(distanceKm(london, newYork)).toBeGreaterThan(5540);
    expect(distanceKm(london, newYork)).toBeLessThan(5600);
    expect(distanceKm({ lat: -33.92, lng: 18.42 }, { lat: 35.68, lng: 139.69 })).toBeGreaterThan(14_300);
  });
  it("is zero for the same point and symmetric", () => {
    const a = { lat: 10, lng: 20 };
    const b = { lat: -40, lng: 100 };
    expect(distanceKm(a, a)).toBe(0);
    expect(distanceKm(a, b)).toBeCloseTo(distanceKm(b, a), 6);
  });
  it("crosses the date line the short way", () => {
    // Fiji to Samoa straddles 180: about 1,100 km, nowhere near 40,000.
    const nadi = { lat: -17.8, lng: 177.42 };
    const apia = { lat: -13.83, lng: -171.76 };
    expect(distanceKm(nadi, apia)).toBeLessThan(1500);
    expect(distanceKm({ lat: 0, lng: 179 }, { lat: 0, lng: -179 })).toBeCloseTo(222.4, 0);
  });
  it("handles the poles", () => {
    expect(distanceKm({ lat: 90, lng: 0 }, { lat: 90, lng: 123 })).toBeCloseTo(0, 6);
    expect(distanceKm({ lat: 90, lng: 0 }, { lat: -90, lng: 0 })).toBeCloseTo(20_015, -1);
  });
});

describe("longitude helpers", () => {
  it("wraps into [-180, 180)", () => {
    expect(wrapLng(190)).toBe(-170);
    expect(wrapLng(-190)).toBe(170);
    expect(wrapLng(540)).toBe(-180);
  });
  it("picks the nearest equivalent longitude", () => {
    expect(nearestLng(-170, 175)).toBe(190);
    expect(nearestLng(170, -175)).toBe(-190);
  });
});

describe("arcs", () => {
  it("interpolates endpoints and midpoint", () => {
    const a = { lat: 0, lng: 0 };
    const b = { lat: 0, lng: 90 };
    expect(interpolate(a, b, 0).lng).toBeCloseTo(0);
    expect(interpolate(a, b, 1).lng).toBeCloseTo(90);
    expect(interpolate(a, b, 0.5).lng).toBeCloseTo(45);
  });
  it("unwraps longitudes across the date line so the arc is continuous", () => {
    const pts = arcPoints({ lat: 35, lng: 140 }, { lat: 37, lng: -122 }, 40);
    for (let i = 1; i < pts.length; i++) expect(Math.abs(pts[i]!.lng - pts[i - 1]!.lng)).toBeLessThan(30);
    expect(pts[0]!.lng).toBeCloseTo(140);
    expect(pts.at(-1)!.lng).toBeCloseTo(238, 0);
  });
  it("bends toward the pole on long routes", () => {
    const mid = interpolate({ lat: 40, lng: -74 }, { lat: 51, lng: 0 }, 0.5);
    expect(mid.lat).toBeGreaterThan(48);
  });
});

describe("bearing and destination point", () => {
  it("round-trips", () => {
    const a = { lat: 10, lng: 10 };
    const b = destinationPoint(a, 90, 1000);
    expect(distanceKm(a, b)).toBeCloseTo(1000, 0);
    expect(bearingDeg(a, b)).toBeGreaterThan(85);
    expect(bearingDeg(a, b)).toBeLessThan(95);
  });
});
