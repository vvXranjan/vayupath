import { describe, expect, it } from "vitest";

import { arrowTo, moonAt, partOfDay, skyColours, STARS } from "./heavens";
import { taxiLights } from "./lights";
import { Mover, type Report } from "./motion";
import { grid, layerHeight, mercator, worldAt } from "./outside";
import { compass, overhead, where } from "./overhead";
import { sunArrow } from "./sun";
import { minutesLeft, type Trip } from "./trip";
import { stretchFor } from "./view-math";

const at = (s: string) => Date.parse(s) / 1000;
const up = (a: readonly number[]) => (Math.asin(a[2]) * 180) / Math.PI;

describe("the sky", () => {
  it("has a colour for every height of the sun, without jumps", () => {
    let last = skyColours(-90);
    for (let h = -30; h <= 90; h += 0.25) {
      const now = skyColours(h);
      for (const k of ["zenith", "middle", "away", "toward", "lit", "shade"] as const) {
        now[k].forEach((v, i) => {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
          expect(Math.abs(v - last[k][i]), `${k} at ${h}`).toBeLessThan(0.08);
        });
      }
      last = now;
    }
  });
  it("puts the pole star over the north, as high as the latitude", () => {
    const polaris = STARS.find(([n]) => n === "Polaris")!;
    for (const t of ["2026-12-25T15:00:00Z", "2026-06-25T03:00:00Z"]) {
      const a = arrowTo(polaris[1], polaris[2], 28.6, 77.2, at(t));
      expect(Math.abs(up(a) - 28.6)).toBeLessThan(1.2);
      expect(a[1]).toBeGreaterThan(0.8);
    }
  });
  it("has Sirius due south at local midnight at the start of January", () => {
    const s = STARS[0];
    // Midnight by the sun in Delhi is 18:55 UTC.
    const a = arrowTo(s[1], s[2], 28.6, 77.2, at("2027-01-01T18:55:00Z"));
    expect(Math.abs(a[0])).toBeLessThan(0.08);
    expect(up(a)).toBeCloseTo(90 - 28.6 - 16.7, 0);
  });
  it("has the full moon opposite the sun and the new moon next to it", () => {
    const apart = (t: number) => {
      const m = moonAt(t);
      const [a, b] = [arrowTo(m.ra, m.dec, 20, 78, t), sunArrow(20, 78, t)];
      return (Math.acos(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * 180) / Math.PI;
    };
    // Total eclipse of the sun on 2 August 2027, and of the moon on 3 March 2026
    expect(apart(at("2027-08-02T10:07:00Z"))).toBeLessThan(2);
    expect(apart(at("2026-03-03T11:34:00Z"))).toBeGreaterThan(177);
  });
  it("calls the parts of an Indian day by their names", () => {
    const say = (ist: string) => partOfDay(22.5, 79, at(`2026-12-25T${ist}:00+05:30`));
    expect(["02:00", "06:15", "09:00", "14:00", "17:15", "18:10", "21:00"].map(say))
      .toEqual(["Night", "Dawn", "Morning", "Afternoon", "Evening", "Dusk", "Night"]);
  });
});

describe("lamps of towns", () => {
  it("stay where they are while we fly over them", () => {
    const world = worldAt(20);
    const [x, y] = mercator(78, 20);
    const lamp = (cam: [number, number], cell: [number, number]) => {
      const g = grid(cam, world, 315);
      return [0, 1].map((i) => (cell[i] - g.first[i] - g.rest[i]) * g.metres);
    };
    const cell: [number, number] = [Math.floor(x / (315 / 40_075_017)) + 5, Math.floor(-y / (315 / 40_075_017)) - 9];
    const a = lamp([x, y], cell);
    const b = lamp([x + 1000 / world, y], cell); // 1 km further east
    expect(a[0] - b[0]).toBeCloseTo(1000, 2);
    expect(a[1]).toBeCloseTo(b[1], 2);
  });
});

it("draws clouds clear of our own height", () => {
  for (const alt of [300, 3000, 5900, 6100, 10_300, 12_000]) {
    for (let top = 2500; top <= 11_000; top += 250) expect(Math.abs(layerHeight(top, alt) - alt)).toBeGreaterThanOrEqual(1200);
  }
  expect(layerHeight(3000, 11_000)).toBe(3000);
});

it("lays green and blue lamps along a taxiway, once, and not too many", () => {
  const line = { points: [[77, 28], [77.003, 28]] };
  const lamps = taxiLights([line, line]);
  const green = lamps.filter((l) => l.colour === "green").length;
  expect(green).toBe(10);
  expect(lamps.filter((l) => l.colour === "blue")).toHaveLength(10);
  expect(taxiLights(Array.from({ length: 900 }, (_, i) => ({ points: [[77, 28 + i / 500], [77.02, 28 + i / 500]] })), 500).length).toBeLessThan(505);
  expect(taxiLights([{ points: [[77, 28]] }])).toEqual([]);
});

it("changes heights in small steps while zooming", () => {
  for (let z = 3; z < 12; z += 0.1) {
    expect(stretchFor(z) / stretchFor(z + 0.1)).toBeLessThan(1.06);
    expect(stretchFor(z)).toBeGreaterThanOrEqual(1);
  }
  expect([stretchFor(4), stretchFor(11)]).toEqual([10, 1]);
});

it("gives a landing aircraft minutes, not the time of a queue it has left", () => {
  const trip = (left: number) => ({ from: ["A", "A", 0, 0], to: ["B", "B", 0, 0], left, done: 0.9 }) as unknown as Trip;
  const r = { ground: false, speed: 70, vrate: -3.5, alt: 330 } as Report;
  expect(minutesLeft(r, trip(5))).toBeCloseTo(1.19, 1);
  expect(minutesLeft({ ...r, vrate: 0 }, trip(5))).toBeGreaterThan(7);
  expect(minutesLeft({ ...r, alt: 9000 }, trip(5))).toBeGreaterThan(7);
});

describe("near me", () => {
  const plane = (hex: string, lat: number, lon: number, more: Partial<Report> = {}) =>
    new Mover({ hex, t: 0, seen: 0, lat, lon, alt: 10_000, speed: 230, track: 90, vrate: 0, ground: false, situation: "cruise", ...more } as Report);
  const here = { lat: 28, lon: 77 };
  it("says where to look", () => {
    const [a] = overhead(here, [plane("a", 28.09, 77)], 0);
    expect(compass(a.toward)).toBe("north");
    expect(a.up).toBeCloseTo(45, 0);
    expect(where(a)).toBe("Look north, 45° up, 10 km away");
    expect(where(overhead(here, [plane("b", 28.001, 77)], 0)[0])).toMatch(/^Straight up/);
  });
  it("sees one coming, and leaves out what flies away or stands on the ground", () => {
    const list = [
      plane("coming", 28, 76), plane("leaving", 28, 78), plane("ground", 28, 77, { ground: true }),
      plane("low", 28, 77.1, { alt: undefined }), plane("seen", 28.2, 77.1),
    ];
    const got = overhead(here, list, 0);
    expect(got.map((p) => p.m.report.hex)).toEqual(["seen", "coming"]);
    expect(where(got[1])).toMatch(/^Comes from the west, closest in 7 min, 0.0 km away$/);
  });
  it("copes with missing speed and direction", () => {
    expect(overhead(here, [plane("a", 28.1, 77, { speed: undefined, track: undefined })], 0)[0].soon).toBe(0);
    expect(overhead(here, [], 0)).toEqual([]);
  });
});
