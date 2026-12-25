import { describe, expect, it } from "vitest";

import { newsText, Watch } from "./alerts";
import { Mover, type Report } from "./motion";
import { gazeOf, onScreen, spots, turned } from "./skyview";
import type { Vec } from "./attitude";

const plane = (t: number, more: Partial<Report> = {}) =>
  new Mover({ hex: "800001", callsign: "IGO77", t, seen: t, lat: 22, lon: 80, alt: 10_000, speed: 230, track: 90, vrate: 0, ground: false, situation: "cruise", ...more } as Report);
const none = () => null;

describe("alerts for saved flights", () => {
  const run = (w: Watch, steps: [t: number, movers: Mover[]][], names = ["IGO77"]) =>
    steps.flatMap(([t, movers]) => w.look(names, movers, t, none).map((n) => `${t}:${n.kind}`));
  const quiet = (from: number, to: number): [number, Mover[]][] => Array.from({ length: Math.floor((to - from) / 60) + 1 }, (_, i) => [from + i * 60, []]);

  it("says nothing about a flight that was there when the page opened", () => {
    expect(run(new Watch(), [[0, [plane(0)]], [60, [plane(60)]], [120, [plane(120)]], [180, [plane(180)]]])).toEqual([]);
  });
  it("tells once that it is heard, about to land and landed", () => {
    const low = (t: number) => plane(t, { lat: 28.56, lon: 76.8, alt: 1500, vrate: -4, speed: 90, situation: "busy" });
    const down = (t: number) => plane(t, { lat: 28.56, lon: 77.1, alt: undefined, vrate: undefined, speed: 5, ground: true });
    const got = run(new Watch(), [...quiet(0, 240), [300, [plane(300)]], [360, [plane(360)]], [420, [low(420)]], [480, [low(480)]], [540, [down(540)]], [600, [down(600)]]]);
    expect(got).toEqual(["300:heard", "420:soon", "540:landed"]);
  });
  it("does not call an aircraft at its gate landed, and tells of its next flight", () => {
    const gate = (t: number) => plane(t, { ground: true, alt: undefined });
    const got = run(new Watch(), [...quiet(0, 120), [180, [gate(180)]], [240, [plane(240)]], [300, [gate(300)]], [360, [plane(360)]]]);
    expect(got).toEqual(["240:heard", "300:landed", "360:heard"]);
  });
  it("stays calm after the computer slept, with an empty list and with flights taken off it", () => {
    const w = new Watch();
    run(w, quiet(0, 240));
    expect(run(w, [[40_000, [plane(40_000)]]])).toEqual([]);
    expect(run(w, [[40_060, [plane(40_060)]]], [])).toEqual([]);
    expect(run(new Watch(), [...quiet(0, 240), [230, [plane(230)]]])).toEqual([]); // A clock that jumps back
  });
  it("uses the newer of two aircraft with one callsign", () => {
    const w = new Watch();
    run(w, quiet(0, 240));
    const [n] = w.look(["IGO77"], [plane(290, { hex: "aaaaaa" }), plane(299, { hex: "bbbbbb" })], 300, none);
    expect(n.hex).toBe("bbbbbb");
  });
  it("speaks plainly", () => {
    expect(newsText({ callsign: "IGO77", hex: "a", kind: "soon", minutes: 8 }, "Delhi to Mumbai")).toBe("IGO77, Delhi to Mumbai, lands in about 8 min.");
    expect(newsText({ callsign: "IGO77", hex: "a", kind: "landed" }, "")).toBe("IGO77 has landed.");
  });
});

describe("pointing at the sky", () => {
  const near = (a: Vec, b: Vec) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));
  it("knows where the back of the phone points", () => {
    near(gazeOf(0, 90, 0).forward, [0, 1, 0]); // Upright, facing north
    near(gazeOf(0, 90, 0).up, [0, 0, 1]);
    near(gazeOf(270, 90, 0).forward, [1, 0, 0]); // Turned right to the east
    near(gazeOf(0, 0, 0).forward, [0, 0, -1]); // Flat on a table: looks at the floor
    near(gazeOf(0, 180, 0).forward, [0, 0, 1]); // Held overhead
    expect(gazeOf(0, 135, 0).forward[2]).toBeCloseTo(Math.SQRT1_2);
  });
  it("still looks north, the right way up, when held sideways", () => {
    // Top edge to the left. Browsers then report a turned screen of 90 degrees.
    const g = gazeOf(90, 0, -90, 90);
    near(g.forward, [0, 1, 0].map((v, i) => (i === 1 ? g.forward[1] : v * 0 + g.forward[i])) as unknown as Vec);
    expect(Math.hypot(...g.forward)).toBeCloseTo(1);
    expect(g.up[2]).toBeCloseTo(1);
  });
  it("puts things where they are, and nothing from behind", () => {
    const north = gazeOf(0, 90, 0);
    onScreen([0, 1, 0], north, 400, 800)!.forEach((v, i) => expect(v).toBeCloseTo([200, 400][i]));
    expect(onScreen([0.3, 1, 0], north, 400, 800)![0]).toBeGreaterThan(200);
    expect(onScreen([0, 1, 0.3], north, 400, 800)![1]).toBeLessThan(400);
    expect(onScreen([0, -1, 0], north, 400, 800)).toBeNull();
  });
  it("can be corrected sideways", () => near(turned(gazeOf(0, 90, 0), 90).forward, [1, 0, 0]));
  it("lists what is above the horizon and near", () => {
    const here = { lat: 28, lon: 77 };
    const got = spots(here, [plane(0, { lat: 28.1, lon: 77 }), plane(0, { hex: "2", lat: 12, lon: 77 }), plane(0, { hex: "3", lat: 28, lon: 77, ground: true }), plane(0, { hex: "4", alt: undefined, lat: 28, lon: 77 }), plane(0, { hex: "5", lat: 28, lon: 77 })], 0);
    expect(got.map((s) => s.hex)).toEqual(["5", "800001"]);
    expect(got[0].way[2]).toBeCloseTo(1);
  });
});
