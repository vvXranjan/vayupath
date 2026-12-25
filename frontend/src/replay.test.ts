import { beforeEach, describe, expect, test, vi } from "vitest";
import { findAirports, near } from "./airports";
import type { Feed, HourLog } from "./feed";
import { Mover, type Report } from "./motion";
import { Replay } from "./replay";

const H = 499_476;
const T = H * 3600;
const fixes = (from: number, n: number): HourLog["aircraft"][string]["fixes"] =>
  Array.from({ length: n }, (_, i) => [from + i * 60, 78 + i * 0.1, 20, 10_000, 200, 90, 0, 0]);
const logs: Record<number, HourLog> = {
  [H]: { hour: H, aircraft: { aaaaaa: { callsign: "IGO1", fixes: fixes(T + 600, 40) }, bbbbbb: { fixes: fixes(T + 600, 3) } } },
  [H + 1]: { hour: H + 1, aircraft: { aaaaaa: { callsign: "IGO1", fixes: fixes(T + 3600, 5) } } },
};
let clock = 0;
beforeEach(() => {
  clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
const feed = (hours = [H, H + 1]) =>
  ({ meta: null, now: () => T + 3900, hours: async () => hours, hour: async (h: number) => logs[h] }) as unknown as Feed;

describe("Replay", () => {
  test("says so when there is nothing to play", async () => {
    expect(await new Replay(feed([])).open()).toBe(false);
  });

  test("starts at the first data, moves at the chosen speed and stops at the end", async () => {
    const r = new Replay(feed());
    await r.open();
    expect(r.now()).toBe(T + 600);
    r.setSpeed(60);
    clock += 5000;
    expect(r.now()).toBe(T + 900);
    r.step();
    expect(r.aircraft.get("aaaaaa")!.report.t).toBe(T + 900);
    clock += 1_000_000;
    r.step();
    expect(r.now()).toBe(T + 3900);
    expect(r.playing).toBe(false);
  });

  test("jumping back never shows the future, and silent aircraft leave", async () => {
    const r = new Replay(feed());
    await r.open();
    r.play(false);
    r.seek(T + 1500);
    expect(r.aircraft.has("bbbbbb")).toBe(false);
    r.seek(T + 650);
    expect(r.aircraft.get("aaaaaa")!.report.t).toBe(T + 600);
    expect(r.aircraft.size).toBe(2);
  });
});

test("airports are found by code and name", () => {
  expect(findAirports("blr")[0].name).toBe("Bengaluru");
  expect(findAirports("luck")[0].code).toBe("LKO");
  expect(findAirports("xyz")).toEqual([]);
});

test("near sorts arrivals, departures and parked aircraft", () => {
  const blr = findAirports("BLR")[0];
  const at = (hex: string, more: Partial<Report>) =>
    new Mover({ hex, t: 0, seen: 0, lat: blr.lat, lon: blr.lon - 0.4, ground: false, alt: 2000, speed: 0, track: 90, situation: "busy", ...more });
  const got = near(blr, [
    at("parked", { ground: true, lon: blr.lon }),
    at("leaving", { vrate: 8, track: 270 }),
    at("coming", { vrate: -5 }),
    at("passing", { alt: 11_000, vrate: 0 }),
    at("parked-elsewhere", { ground: true }),
  ], 0);
  expect(got.map((g) => [g.m.report.hex, g.phase])).toEqual([
    ["coming", "Coming in"], ["leaving", "Leaving"], ["parked", "On the ground"],
  ]);
});
