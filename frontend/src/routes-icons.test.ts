import { describe, expect, test } from "vitest";
import { AIRPORTS, everywhere, near } from "./airports";
import { answer, NOTHING, read } from "./ask";
import { tintOf } from "./icons";
import { Mover, type Report } from "./motion";
import { DUSKS, night, overhead, reach } from "./night";
import { flip } from "./saved";
import { sunHeight } from "./sun";
import { arc, distanceKm, minutesLeft, type Stop, tripNow } from "./trip";

const T = 1_800_000_000;
const DEL: Stop = ["DEL", "New Delhi", 28.566, 77.103];
const BOM: Stop = ["BOM", "Mumbai", 19.089, 72.868];
const BLR: Stop = ["BLR", "Bangalore", 13.198, 77.706];
const DXB: Stop = ["DXB", "Dubai", 25.253, 55.364];
const report = (r: Partial<Report>): Report => ({ hex: "800001", t: T, seen: T, lat: 24, lon: 75, ground: false, alt: 11_000, speed: 230, track: 205, vrate: 0, situation: "cruise", callsign: "IGO1", ...r }) as Report;
const trip = (r: Partial<Report>) => {
  const x = report(r);
  return tripNow(x, x);
};

describe("where a flight is going", () => {
  test("a route that fits is used, with how far along it is", () => {
    const t = trip({ route: [DEL, BOM] })!;
    expect([t.from[0], t.to[0]]).toEqual(["DEL", "BOM"]);
    expect(t.done).toBeGreaterThan(0.4);
    expect(t.done).toBeLessThan(0.6);
  });
  test("a route that does not fit is not shown", () => {
    expect(trip({ route: [DEL, BOM], track: 25 })).toBeNull(); // Flying the other way
    expect(trip({ route: [DEL, BOM], lat: 13, lon: 80 })).toBeNull(); // Nowhere near
    expect(trip({ route: [DEL, BOM], ground: true })).toBeNull(); // Parked half-way
    expect(trip({ route: undefined })).toBeNull();
    expect(trip({ route: [DEL] })).toBeNull();
    expect(trip({ route: [DEL, DEL] })).toBeNull();
  });
  test("of several legs, the one being flown", () => {
    expect(trip({ route: [DEL, BOM, BLR] })!.to[0]).toBe("BOM");
    expect(trip({ route: [DEL, BOM, BLR], lat: 16, lon: 75.5, track: 140 })!.to[0]).toBe("BLR");
  });
  test("parked at either end is fine, and so is a missing heading", () => {
    expect(trip({ route: [DEL, BOM], ground: true, lat: 28.55, lon: 77.1 })!.done).toBeLessThan(0.01);
    expect(trip({ route: [DEL, BOM], track: undefined })).not.toBeNull();
  });
  test("near the airport it may point anywhere, as it queues to land", () => {
    expect(trip({ route: [DEL, BOM], lat: 19.4, lon: 73, track: 20 })).not.toBeNull();
  });
  test("time left is sane", () => {
    const at = (r: Partial<Report>) => minutesLeft(report(r), trip({ route: [DEL, BOM], ...r })!);
    expect(at({})).toBeGreaterThan(40);
    expect(at({})).toBeLessThan(75);
    expect(at({ lat: 19.2, lon: 72.9 })).toBeLessThan(12);
    expect(at({ speed: undefined })).toBeNull();
    expect(at({ speed: 3 })).toBeNull();
  });
  test("the drawn way starts and ends in the right places", () => {
    const a = arc({ lat: 28.566, lon: 77.103 }, { lat: 25.253, lon: 55.364 });
    expect(a[0][0]).toBeCloseTo(77.103, 5);
    expect(a.at(-1)![1]).toBeCloseTo(25.253, 5);
    expect(a.flat().every(Number.isFinite)).toBe(true);
    expect(arc({ lat: 1, lon: 1 }, { lat: 1, lon: 1 })).toHaveLength(2);
    expect(distanceKm(28.566, 77.103, 19.089, 72.868)).toBeCloseTo(1136, -1);
  });
});

test("the airport board believes a route that fits", () => {
  const del = AIRPORTS.find((a) => a.code === "DEL")!;
  // Descending past Delhi, on the way to Chandigarh
  const IXC: Stop = ["IXC", "Chandigarh", 30.673, 76.789];
  const m = new Mover(report({ lat: 29, lon: 77.2, track: 355, alt: 5000, vrate: -6, route: [BLR, IXC] }));
  expect(near(del, [m], T)).toEqual([]);
  expect(everywhere([m], T).get("IXC")![0].phase).toBe("Coming in");
});

describe("questions about routes", () => {
  const sky = [
    new Mover(report({ callsign: "IGO1", route: [DEL, BOM] })), new Mover(report({ hex: "800002", callsign: "UAE5", route: [DEL, DXB], lat: 27.6, lon: 70, track: 265 })),
    new Mover(report({ hex: "800003", callsign: "IGO3" })),
  ];
  const names = (q: string) => answer(read(q, ["Dubai", "New Delhi"]).search, sky, T).found.map((f) => f.m.report.callsign);
  test("from, to, and both", () => {
    expect(names("flights from Delhi to Mumbai")).toEqual(["IGO1"]);
    expect(names("flights from Delhi").sort()).toEqual(["IGO1", "UAE5"]);
    expect(names("flights to Dubai")).toEqual(["UAE5"]);
    expect(read("flights to Dubai", ["Dubai"]).unread).toEqual([]);
    expect(read("flights to Dubai").unread).toContain("dubai");
  });
  test("says how many it does not know, and where one flight goes", () => {
    expect(answer(read("flights to Mumbai").search, sky, T).note).toContain("1 aircraft have none");
    expect(answer({ ...NOTHING, name: "IGO1" }, sky, T).found[0].fact).toBe("Delhi to Mumbai");
    expect(answer({ ...NOTHING, name: "IGO3" }, sky, T).found[0].fact).toBe("Route not known");
  });
});

describe("night on the map", () => {
  // The longest night, an equinox at midnight and noon, and midsummer
  const times = [Date.UTC(2026, 11, 21, 13), Date.UTC(2026, 2, 20, 0), Date.UTC(2026, 2, 20, 12), Date.UTC(2026, 5, 21, 1), Date.UTC(2026, 5, 21, 18)].map((t) => t / 1000);
  test("the edge is where the sun stands at that height", () => {
    for (const t of times) {
      const sun = overhead(t);
      expect(sunHeight(sun.lat, sun.lon, t)).toBeGreaterThan(89.5);
      for (const h of DUSKS) for (const lat of [0, 20, 45]) {
        const away = reach(lat, sun.lat, h);
        if (away !== null) expect(sunHeight(lat, sun.lon + away, t)).toBeCloseTo(h, 0);
      }
    }
  });
  test("a place is in the shadow exactly when its sun is down", () => {
    const inside = ([x, y]: number[], ring: number[][]) => {
      let hit = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [[ax, ay], [bx, by]] = [ring[i], ring[j]];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
      }
      return hit;
    };
    for (const t of times) {
      const { features } = night(t);
      for (const lat of [9, 19, 29, 35]) for (const lon of [50, 68, 77, 90, 110]) {
        const sun = sunHeight(lat, lon, t);
        if (Math.abs(sun - DUSKS[0]) < 1.5) continue;
        const dark = features.some((f) => f.properties!.step === 0 && inside([lon, lat], f.geometry.coordinates[0]));
        expect(dark, `${lat} ${lon} ${new Date(t * 1000).toISOString()} sun ${sun}`).toBe(sun < DUSKS[0]);
      }
    }
  });
});

test("colours step with height and never leave the sheet", () => {
  expect([undefined, -50, 0, 5999, 11_999, 60_000].map(tintOf)).toEqual(["unknown", 0, 0, 5, 11, 11]);
});

test("saving is by flight, not by aircraft, and does not grow for ever", () => {
  const none = { flights: [], airports: [] };
  const one = flip(none, { hex: "800001", callsign: "IGO1" });
  expect(flip(one, { hex: "80ffff", callsign: "IGO1" })).toEqual(none);
  expect(flip(flip(none, "DEL"), "DEL")).toEqual(none);
  let many = none as ReturnType<typeof flip>;
  for (let i = 0; i < 50; i++) many = flip(many, { hex: "800001", callsign: `IGO${i}` });
  expect(many.flights).toHaveLength(20);
  expect(many.flights[0].callsign).toBe("IGO49");
});
