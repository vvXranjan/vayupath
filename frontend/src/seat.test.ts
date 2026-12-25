import { readFileSync, statSync } from "node:fs";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";
import { add, arrow, axes, cross, dot, lean, pose, scale, size, toBody, toWorld, turn, type Vec } from "./attitude";
import { pictures, style } from "./basemap";
import { KINDS, type Kind, kindOf, lengthOf, readModel } from "./models";
import { Pace } from "./pace";
import { sunArrow, sunHeight } from "./sun";

const near = (a: Vec, b: Vec) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));

describe("which way an aircraft points", () => {
  it("flies level to the north", () => {
    const [right, nose, top] = axes(0, 0, 0);
    near(right, [1, 0, 0]);
    near(nose, [0, 1, 0]);
    near(top, [0, 0, 1]);
  });

  it("drops the right wing in a right bank, whatever the heading", () => {
    for (const h of [0, 90, 200, 359]) {
      expect(axes(h, 0, 25)[0][2]).toBeCloseTo(-Math.sin((25 * Math.PI) / 180), 5);
      expect(axes(h, 0, -25)[0][2]).toBeGreaterThan(0);
    }
  });

  it("keeps the three axes square, and undoes itself", () => {
    for (const [h, c, b] of [[33, 8, 27], [181, -12, -44], [300, 20, 60]]) {
      const a = axes(h, c, b);
      near(cross(a[0], a[1]), a[2]);
      for (const v of a) expect(size(v)).toBeCloseTo(1, 6);
      near(toBody(a, toWorld(a, [1, 2, 3])), [1, 2, 3]);
      expect(a[1][2]).toBeCloseTo(Math.sin((c * Math.PI) / 180), 5);
    }
  });

  it("tilts the pilot's view by the bank, but a passenger at the side looks up or down instead", () => {
    const a = axes(70, 0, 20);
    expect(lean(a[1], a[2])).toBeCloseTo(20, 4);
    const right = toWorld(a, arrow(90, 0));
    expect(lean(right, a[2])).toBeCloseTo(0, 4);
    expect(right[2]).toBeCloseTo(-Math.sin((20 * Math.PI) / 180), 5);
    expect(Number.isFinite(lean([0, 0, -1], [0, 1, 0]))).toBe(true);
  });

  it("turns from any direction to any other without a jump or a NaN", () => {
    const dirs: Vec[] = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], arrow(33, 40)];
    for (const a of dirs) for (const b of dirs) {
      let last = a;
      for (let k = 0; k <= 1.0001; k += 0.02) {
        const v = turn(a, b, Math.min(1, k));
        expect(v.every(Number.isFinite)).toBe(true);
        if (dot(a, b) > -0.9) expect(size(add(v, scale(last, -1)))).toBeLessThan(0.1);
        last = v;
      }
      if (dot(a, b) > -0.9) near(last, b);
    }
  });

  it("shows a reported bank, then lets it fade when the report gets old", () => {
    const r = { t: 1000, speed: 200, vrate: 10, bank: 24, ground: false };
    expect(pose(r, 1010).bank).toBeCloseTo(24, 5);
    expect(pose(r, 1050).bank).toBeGreaterThan(5);
    expect(pose(r, 1050).bank).toBeLessThan(24);
    expect(pose(r, 1080).bank).toBe(0);
    expect(pose(r, 1010).climb).toBeCloseTo(2.86, 1);
  });

  it("survives missing and silly values", () => {
    expect(pose({ t: 0, ground: false }, 5)).toEqual({ climb: 0, bank: 0 });
    expect(pose({ t: 0, ground: true, bank: 40, speed: 5, vrate: 9 }, 5)).toEqual({ climb: 0, bank: 0 });
    const wild = pose({ t: 0, ground: false, bank: -500, speed: 21, vrate: -400 }, 0);
    expect(wild).toEqual({ climb: -20, bank: -60 });
  });
});

describe("the sun arrow", () => {
  it("agrees with the sun's height and points the right way", () => {
    const at = (iso: string) => Date.parse(iso) / 1000;
    const morning = sunArrow(21, 78, at("2026-12-25T09:00:00+05:30"));
    const noon = sunArrow(21, 78, at("2026-12-25T12:20:00+05:30"));
    const evening = sunArrow(21, 78, at("2026-12-25T16:00:00+05:30"));
    expect(morning[0]).toBeGreaterThan(0.3); // East
    expect(evening[0]).toBeLessThan(-0.3); // West
    expect(noon[1]).toBeLessThan(-0.5); // South, in winter
    for (const s of [morning, noon, evening]) expect(size(s)).toBeCloseTo(1, 4);
    expect(noon[2]).toBeCloseTo(Math.sin((sunHeight(21, 78, at("2026-12-25T12:20:00+05:30")) * Math.PI) / 180), 6);
  });
});

describe("the right shape for each type", () => {
  // Type codes heard over India on 24 and 25 December 2026.
  const heard: Record<Kind, string> = {
    narrow: "A20N A21N B38M A320 B738 A321 A319 E75S B752 E170 B732 B737 B733 B739 A19N B39M",
    wide: "B77W A359 B789 B788 B77L A333 B78X B763 A388 B744 B772 A339 A332 C17 A35K B742 A343",
    prop: "AT76 AT75 DH8D C295 B350 D228 BE20 AN32 PC12 AT46 C172",
    bizjet: "E35L F2TH C25A GL7T GLEX E50P LJ60 CL60 C56X PRM1 H25B PC24 CL35",
    heli: "EC45 A139 AS50 B412 H160 A109",
  };
  it("matches every type in our own log", () => {
    for (const [kind, types] of Object.entries(heard)) {
      for (const t of types.split(" ")) expect([t, kindOf(t)]).toEqual([t, kind]);
    }
  });
  it("draws unknown types as a small jet of the usual length", () => {
    for (const t of [undefined, "", "ZZZZ", "TWR", "<b>"]) {
      expect(kindOf(t)).toBe("narrow");
      expect(lengthOf(t)).toBe(37.6);
    }
    expect(lengthOf("A388")).toBe(72.7);
  });
});

describe("the model files", () => {
  const load = (name: string) => {
    const b = readFileSync(new URL(`./models/${name}.glb`, import.meta.url));
    return readModel(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  };
  const extent = (p: Float32Array, axis: number) => {
    let [lo, hi] = [Infinity, -Infinity];
    for (let i = axis; i < p.length; i += 3) [lo, hi] = [Math.min(lo, p[i]), Math.max(hi, p[i])];
    return [lo, hi];
  };

  for (const name of [...Object.keys(KINDS), "cabin", "cockpit"]) {
    it(`${name} is whole`, () => {
      const model = load(name);
      for (const m of Object.values(model)) {
        const n = m.position.length / 3;
        expect(m.normal.length).toBe(n * 3);
        expect(m.colour.length).toBe(n * 3);
        expect(m.index.length % 3).toBe(0);
        expect(m.index.reduce((a, b) => Math.max(a, b), 0)).toBeLessThan(n);
        expect(m.position.every(Number.isFinite)).toBe(true);
        expect(m.colour.every((v) => v >= 0 && v <= 1)).toBe(true);
      }
      expect(statSync(new URL(`./models/${name}.glb`, import.meta.url)).size).toBeLessThan(1_250_000);
    });
  }

  it("has the size the app believes, with the nose to the front and the wings even", () => {
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const { body, accent } = load(kind);
      const [back, front] = extent(body.position, 1);
      expect(front - back).toBeGreaterThan(KINDS[kind].length * 0.6);
      expect(front - back).toBeLessThan(KINDS[kind].length * 1.1);
      const [left, right] = extent(body.position, 0);
      expect(left).toBeCloseTo(-right, 1);
      // The tail fin is the highest coloured point, and it is at the back.
      let top = 0;
      for (let i = 0; i < accent.position.length; i += 3) if (accent.position[i + 2] > accent.position[top + 2]) top = i;
      expect(accent.position[top + 1]).toBeLessThan(0);
    }
  });

  it("gives the cockpit six screens and the cabin its parts to repeat", () => {
    expect(Object.keys(load("cockpit")).sort()).toEqual(["body", "lit", "screen0", "screen1", "screen2", "screen3", "screen4", "screen5", "seat"]);
    expect(Object.keys(load("cabin")).sort()).toEqual(["bay", "body", "glow", "mid", "seat"]);
  });

  it("refuses a file that is not a model", () => {
    expect(() => readModel(new ArrayBuffer(0))).toThrow();
    expect(() => readModel(new TextEncoder().encode("<!doctype html><title>Not found</title>").buffer as ArrayBuffer)).toThrow("Not a .glb");
  });
});

describe("detail follows what the device can draw", () => {
  /** Time per frame for a device that needs this long at full detail, on a 60 Hz screen. */
  const run = (cost: (detail: number) => number, frames = 1000) => {
    const p = new Pace();
    for (let i = 0; i < frames; i++) p.frame(cost(p.detail));
    return p.detail;
  };
  it("leaves a fast device alone", () => expect(run(() => 16.7)).toBe(1));
  it("draws fewer dots on a slow one until it is smooth", () => {
    const d = run((k) => Math.max(16.7, 30 * k * k));
    expect(d).toBeLessThan(1);
    expect(30 * d * d).toBeLessThan(21);
  });
  it("does not blur the picture when a battery saver sets the pace", () => expect(run(() => 33.3)).toBe(1));
  it("never goes below half", () => expect(run((k) => 400 * k * k)).toBe(0.5));
});

describe("the map style", () => {
  it("is valid, with open pictures and with a key", () => {
    expect(validateStyleMin(style)).toEqual([]);
    const keyed = { ...style, sources: { ...style.sources, ...pictures("a key/with?odd=signs") } };
    expect(validateStyleMin(keyed)).toEqual([]);
    expect(JSON.stringify(keyed)).toContain("token=a%20key%2Fwith%3Fodd%3Dsigns");
  });
});
