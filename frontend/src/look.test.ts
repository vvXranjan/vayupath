import { expect, test } from "vitest";
import { Mover, type Report } from "./motion";
import { unpack } from "./routes";
import { darkness, sunHeight } from "./sun";
import { heightColour, palette, type RGB, settle, through } from "./theme";
import { anyPlane, choose } from "./tour";

const at = (iso: string) => Date.parse(iso) / 1000;

test("sunrise and sunset in Delhi on 24 December", () => {
  // Printed almanac times: about 07:11 and 17:31 IST. The sun is then 0.8 degrees below 0.
  expect(sunHeight(28.61, 77.21, at("2026-12-24T07:11:00+05:30"))).toBeCloseTo(-0.8, 0);
  expect(sunHeight(28.61, 77.21, at("2026-12-24T17:31:00+05:30"))).toBeCloseTo(-0.8, 0);
});

test("the sun is overhead at the equator on an equinox noon", () => {
  expect(sunHeight(0, 0, at("2026-03-20T12:07:00Z"))).toBeGreaterThan(89);
});

test("darkness runs from day to night without a jump", () => {
  expect(darkness(40)).toBe(0);
  expect(darkness(-20)).toBe(1);
  let last = 0;
  for (let h = 5; h > -15; h -= 0.25) {
    const d = darkness(h);
    expect(d).toBeGreaterThanOrEqual(last);
    expect(d - last).toBeLessThan(0.05);
    last = d;
  }
});

test("every height has a real colour, day and night", () => {
  for (const night of [0, 0.5, 1]) {
    for (const alt of [undefined, -100, 0, 6000, 12_000, 99_999]) {
      for (const c of heightColour(palette(night), alt)) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(255);
      }
    }
  }
});

test("paths are unpacked, and damaged ones are left out", () => {
  const r = unpack({ aircraft: 2, paths: [[78000, 20000, 100, 79000, 21000, 0], [1, 2, 3], [1, 2, 3, 4, 5, 6, 7], []] });
  expect(r.paths).toBe(1);
  expect([...r.points]).toEqual([78, 20, 10_000, 79, 21, 0]);
  expect([...r.starts]).toEqual([0, 2]);
  expect(unpack({ aircraft: 0, paths: [] }).points).toHaveLength(0);
});

const plane = (hex: string, more: Partial<Report>) =>
  new Mover({
    hex, t: 1000, seen: 1000, lat: 13.2, lon: 77.3, ground: false, alt: 2500, speed: 120,
    track: 90, vrate: -5, situation: "busy", ...more,
  });

test("the tour picks the busiest airport and a plane on its way in", () => {
  const movers = [plane("a", {}), plane("b", { lat: 13.1 }), plane("c", { lat: 28.56, lon: 76.8 })];
  const got = choose(movers, 1000)!;
  expect(got.airport.code).toBe("BLR");
  expect(["a", "b"]).toContain(got.plane.report.hex);
});

test("the tour copes when nobody is landing, or nobody is there", () => {
  const cruise = plane("a", { alt: 11_000, vrate: 0 });
  expect(choose([cruise], 1000)).toBeNull();
  expect(anyPlane([cruise, plane("g", { ground: true })], 1000)).toBe(cruise);
  expect(anyPlane([cruise], 5000)).toBeNull();
  expect(choose([], 0)).toBeNull();
  expect(anyPlane([], 0)).toBeNull();
});

test("aircraft stand out from the land at every hour, dusk included", () => {
  const light = (c: RGB) => {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (let dark = 0; dark <= 1.001; dark += 0.02) {
    const night = settle(dark);
    const land = light(through("#edf1e6", "#5c5682", "#1a2142", night));
    for (const alt of [0, 6000, 12_000]) {
      const plane = light(heightColour(palette(night), alt));
      const contrast = (Math.max(land, plane) + 0.05) / (Math.min(land, plane) + 0.05);
      expect(contrast, `night ${night.toFixed(2)}, ${alt} m`).toBeGreaterThan(2);
    }
  }
});
