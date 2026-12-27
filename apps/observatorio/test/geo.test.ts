import { describe, expect, it } from "vitest";
import { bandDepth, makeWorld, staggerLevels, sunPosition, sunVector } from "../src/scene/geo.ts";

describe("scene geometry", () => {
  const b = { latN: -27.36, latS: -27.87, lonW: -48.7, lonE: -48.32 };
  it("maps coordinates to kilometres, north toward negative Z", () => {
    const w = makeWorld(b);
    expect(w.widthKm).toBeGreaterThan(36);
    expect(w.widthKm).toBeLessThan(39);
    expect(w.heightKm).toBeCloseTo(56.4, 0);
    const [x, z] = w.toWorld(b.latN, b.lonW);
    expect(x).toBeCloseTo(-w.widthKm / 2, 6);
    expect(z).toBeCloseTo(-w.heightKm / 2, 6);
    expect(w.toWorld(-27.615, -48.51).map((v) => Math.abs(v) < 0.5)).toEqual([true, true]);
  });
  it("puts the December noon sun almost overhead, to the north", () => {
    const noon = sunPosition(new Date("2026-12-21T15:12:00Z"), -27.6, -48.5);
    expect(noon.elevation).toBeGreaterThan(85);
    expect(noon.elevation).toBeLessThan(87);
    const v = sunVector(noon.azimuth, noon.elevation);
    expect(v[1]).toBeGreaterThan(0.99);
    expect(v[2]).toBeLessThan(0); // north is negative Z
  });
  it("puts the early sun low in the east-south-east", () => {
    const early = sunPosition(new Date("2026-12-21T09:00:00Z"), -27.6, -48.5);
    expect(early.elevation).toBeGreaterThan(3);
    expect(early.elevation).toBeLessThan(16);
    expect(early.azimuth).toBeGreaterThan(100);
    expect(early.azimuth).toBeLessThan(120);
  });
  it("reads depth bands and stacks neighbouring markers", () => {
    expect(bandDepth(0, 18, [0, 2, 4])).toBe(0);
    expect(bandDepth(27, 18, [0, 2, 4])).toBe(3);
    expect(bandDepth(255, 18, [0, 2, 4])).toBe(2);
    expect(staggerLevels([[0, 0], [0.1, 0], [5, 5], null, [0.2, 0.1]], 0.45, 5)).toEqual([0, 1, 0, 0, 2]);
  });
});
