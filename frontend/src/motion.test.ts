import { describe, expect, test } from "vitest";
import cases from "../../shared/motion_cases.json";
import ringCases from "../../shared/ring_cases.json";
import pathCases from "../../shared/path_cases.json";
import { errorRadius, freshness, MAX_GUESS_S, Mover, predict, type Report, type Rings, type Situation, turnBetween } from "./motion";

const base: Report = {
  hex: "800abc", t: 1000, seen: 1000, lat: 20, lon: 78, ground: false,
  alt: 10_000, speed: 230, track: 90, vrate: 0, situation: "cruise",
};

describe("predict", () => {
  // The browser caps guesses at 120 s, so longer shared cases are checked only on the server.
  test.each(cases.filter((c) => c.in.dt_s <= MAX_GUESS_S))("matches the server", (c) => {
    const p = predict(
      {
        ...base, lat: c.in.lat, lon: c.in.lon, alt: c.in.alt_m, speed: c.in.speed_ms,
        track: c.in.track_deg, vrate: c.in.vrate_ms ?? undefined,
      },
      1000 + c.in.dt_s,
    );
    expect(p.lat).toBeCloseTo(c.out[0], 9);
    expect(p.lon).toBeCloseTo(c.out[1], 9);
    expect(p.alt).toBeCloseTo(c.out[2], 6);
  });

  test("stops guessing after the limit", () => {
    expect(predict(base, 1000 + MAX_GUESS_S)).toEqual(predict(base, 9999));
  });

  test("stays put when speed or track is missing", () => {
    expect(predict({ ...base, speed: undefined }, 1060)).toEqual({ lat: 20, lon: 78, alt: 10_000 });
  });
});

describe("on the ground", () => {
  const taxi = { ...base, ground: true, alt: 0, vrate: 0, speed: 5 };
  const gone = (r: typeof base, s: number) => (predict(r, base.t + s).lon - base.lon) * 111_320 * Math.cos((20 * Math.PI) / 180);

  test("a taxiing aircraft is not carried across the grass", () => {
    expect(gone(taxi, 4)).toBeCloseTo(20, 0);
    expect(gone(taxi, 200)).toBeCloseTo(40, 0);
  });
  test("one rolling fast down a runway is carried further, but not off the end", () => {
    expect(gone({ ...taxi, speed: 60 }, 200)).toBeCloseTo(1200, -1);
  });
});

describe("Mover", () => {
  test("does not jump when a report arrives, then settles on it", () => {
    const m = new Mover(base);
    const before = m.place(1060);
    const next = { ...base, t: 1060, lat: 20.05, lon: 78.2, track: 100 };
    m.update(next, 1060, 40);
    const after = m.place(1060);
    expect(after.lat).toBeCloseTo(before.lat, 9);
    expect(after.lon).toBeCloseTo(before.lon, 9);
    expect(m.heading(1060)).toBeCloseTo(90, 9);
    expect(m.place(1075)).toEqual(predict(next, 1075));
  });

  test("ignores old reports and limits the trail", () => {
    const m = new Mover(base);
    m.update({ ...base, t: 999, lat: 0 }, 1001, 3);
    expect(m.report.lat).toBe(20);
    for (let i = 1; i < 6; i++) m.update({ ...base, t: 1000 + i }, 1000 + i, 3);
    expect(m.trail).toHaveLength(3);
  });
});

test("turns take the short way round", () => {
  expect(turnBetween(350, 10)).toBe(20);
  expect(turnBetween(10, 350)).toBe(-20);
});

test("freshness fades only after the guess limit", () => {
  expect(freshness(MAX_GUESS_S, 300)).toBe(1);
  expect(freshness(300, 300)).toBe(0.25);
});

describe("errorRadius", () => {
  test.each(ringCases)("matches the server: $name", (c) => {
    const got = errorRadius(c.age, c.speed ?? undefined, c.rings as Rings, c.group as Situation);
    expect(got.metres).toBeCloseTo(c.metres, 6);
    expect(got.measured).toBe(c.measured);
  });
});

test.each(pathCases)("model path matches the server", (c) => {
  const r = { ...base, lat: c.lat, lon: c.lon, speed: c.speed, track: c.track, path: c.path as Report["path"] };
  const p = predict(r, 1000 + c.dt);
  expect(p.lat).toBeCloseTo(c.out[0], 9);
  expect(p.lon).toBeCloseTo(c.out[1], 9);
  expect(errorRadius(c.dt, c.speed, {}, "cruise", r.path).metres).toBeCloseTo(c.out[2], 6);
});
