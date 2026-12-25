import { describe, expect, it } from "vitest";

import { AIRPORTS } from "./airports";
import { COUNT, DEAF, OUT_OF_TEN } from "./complete";
import { glideColours, glideLamps, runwayLights } from "./lights";
import { predict, type Report } from "./motion";
import { ends } from "./runways";
import { about, GUESS_M, tallOf, TOWERS } from "./towers";

const RUNWAY = [{ ref: "09/27", points: [[77, 28], [77.03, 28]] }];

describe("lights of a runway", () => {
  const lamps = runwayLights(ends(RUNWAY));
  it("has green lamps at the start, red ones at the end and white ones along it", () => {
    expect(new Set(lamps.map((l) => l.colour))).toEqual(new Set(["green", "red", "white"]));
    expect(lamps.length).toBeGreaterThan(200);
    for (const l of lamps) expect(Math.abs(l.at[1] - 28)).toBeLessThan(0.002);
  });
  it("draws nothing where the map has no runway", () => expect(runwayLights([])).toEqual([]));
  it("shows two white and two red glide lamps on a 3 degree path", () => {
    const count = (deg: number) => glideColours(deg).filter((c) => c === "white").length;
    expect([count(1.5), count(3), count(5)]).toEqual([0, 2, 4]);
    expect(glideLamps(ends(RUNWAY)[0])).toHaveLength(4);
  });
});

describe("control towers", () => {
  it("stand near an airport on our list, once each", () => {
    for (const t of TOWERS) {
      const a = AIRPORTS.find((x) => x.code === t.code);
      if (a) expect(Math.hypot(a.lat - t.lat, a.lon - t.lon), t.code).toBeLessThan(0.06);
    }
    expect(new Set(TOWERS.map((t) => `${t.lat},${t.lon}`)).size).toBe(TOWERS.length);
  });
  it("says so when a height is only assumed", () => {
    const plain = TOWERS.find((t) => !t.height)!;
    expect(tallOf(plain)).toBe(GUESS_M);
    expect(about(plain)).toMatch(/not|assum/i);
  });
});

describe("how complete the map is", () => {
  it("claims less than the plain count, as our hours were busy ones", () => {
    expect(OUT_OF_TEN).toBe(6);
    expect(OUT_OF_TEN / 10).toBeLessThan(COUNT.heard / COUNT.official);
  });
  it("only calls airports deaf that are on the list", () => {
    for (const code of DEAF) expect(AIRPORTS.some((a) => a.code === code), code).toBe(true);
  });
});

describe("a descent we lost sight of", () => {
  const r = { hex: "a", t: 0, lat: 28, lon: 77, alt: 500, speed: 70, track: 90, vrate: -4, ground: false } as unknown as Report;
  it("stops sinking after 45 seconds, but still moves on", () => {
    expect(predict(r, 30).alt).toBeCloseTo(380);
    expect(predict(r, 200).alt).toBeCloseTo(320);
    expect(predict(r, 200).lon).toBeGreaterThan(predict(r, 60).lon);
  });
  it("still climbs as before", () => expect(predict({ ...r, vrate: 4 }, 100).alt).toBeCloseTo(900));
});
