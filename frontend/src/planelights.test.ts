import { expect, test } from "vitest";
import { axes, toBody, toWorld, unit, type Vec } from "./attitude";
import { type Kind, KINDS } from "./models";
import { beacon, offsetOf, planeLights, strobe } from "./planelights";

const cruise = { ground: false, speed: 230, above: 10_000 };
const seen = (eye: Vec, f: Parameters<typeof planeLights>[1] = cruise, ms = 400, mine = false, calm = false) => new Set(planeLights("narrow", f, unit(eye), ms, mine, calm).map((l) => l.name));

test("red is on the left and green on the right, on every shape", () => {
  for (const kind of Object.keys(KINDS) as Kind[]) {
    const all = planeLights(kind, cruise, [0, 1, 0], 400);
    const left = all.find((l) => l.name === "left")!;
    const right = all.find((l) => l.name === "right")!;
    expect(left.place[0]).toBeLessThan(0);
    expect(right.place[0]).toBe(-left.place[0]);
    expect(left.colour[0]).toBeGreaterThan(left.colour[1]);
    expect(right.colour[1]).toBeGreaterThan(right.colour[0]);
    // Flying north, the red one is in the west.
    expect(toWorld(axes(0, 0, 0), left.place)[0]).toBeLessThan(0);
  }
});

test("other aircraft show what a real one shows from that side", () => {
  expect(seen([0, 1, 0])).toEqual(new Set(["left", "right"]));
  expect(seen([-1, 0.2, 0])).toEqual(new Set(["left"]));
  expect(seen([1, 0.2, 0])).toEqual(new Set(["right"]));
  expect(seen([0, -1, 0])).toEqual(new Set(["tail"]));
});

test("our own aircraft keeps all three from every side", () => {
  for (let a = 0; a < 360; a += 15) expect(seen([Math.sin(a / 57.3), Math.cos(a / 57.3), 0.3], cruise, 400, true)).toEqual(new Set(["left", "right", "tail"]));
});

test("landing lights only when low, moving fast, and seen from ahead", () => {
  const low = { ...cruise, above: 900 };
  expect(seen([0, 1, 0], low)).toContain("landing");
  expect(seen([0, -1, 0], low)).not.toContain("landing");
  expect(seen([0, 1, 0])).not.toContain("landing");
  expect(seen([0, 1, 0], { ground: true, speed: 5, above: 0 })).not.toContain("landing");
});

test("a parked aircraft does not flash, a taxiing one has only beacons", () => {
  for (let ms = 0; ms < 3000; ms += 20) {
    const parked = seen([0, 1, 1], { ground: true, speed: 0, above: 0 }, ms);
    expect(parked.has("beacon") || parked.has("strobe")).toBe(false);
    expect(seen([0, 1, 1], { ground: true, speed: 7, above: 0 }, ms).has("strobe")).toBe(false);
  }
});

test("flashes stay under three a second, and stop for people who ask for less motion", () => {
  let [on, flashes, pulses] = [0, 0, 0];
  for (let ms = 0; ms < 60_000; ms += 5) {
    if (strobe(ms) && !on) flashes++;
    on = strobe(ms);
    if (beacon(ms) > 0 && beacon(ms - 5 < 0 ? 0 : ms - 5) === 0) pulses++;
    expect(seen([0, 1, 1], cruise, ms, true, true).has("strobe")).toBe(false);
  }
  expect(flashes / 60).toBeLessThan(3);
  expect(pulses / 60).toBeLessThan(1);
});

test("missing speed and odd names do no harm", () => {
  expect(planeLights("heli", { ground: true, above: NaN }, [0, 0, 1], 0).every((l) => Number.isFinite(l.bright))).toBe(true);
  for (const hex of ["", "~abc", "76ceed"]) expect(offsetOf(hex)).toBeGreaterThanOrEqual(0);
  expect(toBody(axes(90, 0, 0), [1, 0, 0])[1]).toBeCloseTo(1);
});
