import { describe, expect, it, test } from "vitest";
import cases from "../../shared/ask_cases.json";
import { AIRPORTS, everywhere, near } from "./airports";
import { answer, EXAMPLES, inWords, isQuestion, NOTHING, read, type Search } from "./ask";
import { pickArrival, scene } from "./landing";
import { Mover, type Report } from "./motion";
import { seaLevel } from "./sea";
import { parse, write } from "./share";
import { mix } from "./sound";
import { cloudAlpha } from "./weather";

const T = 1_800_000_000;
const plane = (r: Partial<Report>): Mover =>
  new Mover({ hex: "800001", t: T, seen: T, lat: 20, lon: 78, ground: false, alt: 10_000, speed: 230, track: 90, vrate: 0, situation: "cruise", callsign: "IGO101", type: "A20N", ...r } as Report);
const [DEL, BOM] = ["DEL", "BOM"].map((c) => AIRPORTS.find((a) => a.code === c)!);
/** So many km south of an airport, flying north unless told otherwise. */
const south = (a: typeof DEL, km: number, r: Partial<Report> = {}) => plane({ lat: a.lat - km / 111.2, lon: a.lon, track: 0, ...r });

describe("reading questions", () => {
  for (const { q, want, by } of cases) {
    if (by === "rules") test(q, () => expect(read(q)).toEqual({ search: { ...NOTHING, ...want }, unread: [] }));
    // It must know that it did not understand, and not answer something else with confidence.
    else test(`needs a model: ${q}`, () => expect(read(q).unread.length).toBeGreaterThan(0));
  }
  test("the examples we show are all understood", () => {
    for (const q of EXAMPLES) expect(read(q).unread, q).toEqual([]);
  });
  test("odd input never throws", () => {
    for (const q of ["", "   ", "?", "a".repeat(5000), "above above above", "within km of", "((((", "नमस्ते दिल्ली", "\\b[a-z", "between 5 and", "$& $1", "1e999 ft above 99999999999 m"]) {
      expect(() => answer(read(q).search, [plane({})], T)).not.toThrow();
    }
  });
  test("a callsign or a city is not a question", () => {
    expect(["IGO123", "Lucknow", "goa mopa", "new delhi", " DEL "].map(isQuestion)).toEqual([false, false, false, false, false]);
    expect(isQuestion("planes near goa")).toBe(true);
  });
  test("heights without a unit are left to the model, not guessed", () => {
    expect(read("planes above 35000").unread).toContain("35000");
  });
});

describe("finding answers", () => {
  const s = (x: Partial<Search>): Search => ({ ...NOTHING, ...x });
  const sky = [
    south(DEL, 40, { hex: "800001", callsign: "IGO101", alt: 5000, notes: ["Circling in a small area, such as a holding pattern"] }),
    south(DEL, 90, { hex: "800002", callsign: "AIC202", alt: 11_000, type: "B788", speed: 260 }),
    south(BOM, 30, { hex: "800003", callsign: "AXB303", alt: 2000, type: "B38M", vrate: -5 }),
    plane({ hex: "800004", callsign: undefined, type: undefined, alt: undefined, speed: undefined, track: undefined, vrate: undefined }),
    south(BOM, 1, { hex: "800005", callsign: "SEJ505", ground: true, alt: undefined, speed: 3, vrate: undefined, type: "EC35" }),
  ];
  const names = (x: Partial<Search>) => answer(s(x), sky, T).found.map((f) => f.m.report.callsign ?? "?");
  test("each limit", () => {
    expect(names({ doing: "circling", place: "Delhi" })).toEqual(["IGO101"]);
    expect(names({ place: "Delhi" })).toEqual(["IGO101", "AIC202"]);
    expect(names({ place: "Delhi", within_km: 50 })).toEqual(["IGO101"]);
    expect(names({ airline: "AXB" })).toEqual(["AXB303"]);
    expect(names({ type: "B73" })).toEqual(["AXB303"]);
    expect(names({ type: "A320" })).toEqual(["IGO101"]);
    expect(names({ shape: "wide" })).toEqual(["AIC202"]);
    expect(names({ sort: "highest" })).toEqual(["AIC202", "IGO101", "AXB303"]);
    expect(names({ below_m: 3000 })).toEqual(["AXB303"]);
    expect(names({ faster_kmh: 900 })).toEqual(["AIC202"]);
    expect(names({ doing: "arriving", place: "Mumbai" })).toEqual(["AXB303"]);
    expect(names({ doing: "ground" })).toEqual(["SEJ505"]);
    expect(names({ name: "AIC202" })).toEqual(["AIC202"]);
  });
  test("an aircraft that does not say what it is counts as no kind at all", () => {
    expect(names({ shape: "narrow" })).not.toContain("?");
  });
  test("says so when it cannot know", () => {
    expect(answer(s({ place: "Atlantis" }), sky, T).text).toContain("do not know where Atlantis");
    expect(answer(s({ cannot: "delay" }), sky, T).text).toContain("cannot tell");
    expect(answer(s({ doing: "arriving", place: "Kanpur" }), sky, T).text).toContain("not on our list");
    expect(answer(s({ doing: "circling" }), sky, T, true).text).toContain("live flights only");
    expect(answer(s({ airline: "UAE" }), sky, T).text).toContain("None");
    expect(answer(s({ sort: "fastest" }), [], T).text).toContain("None");
  });
  test("the reading is shown in plain words", () => {
    expect(inWords(s({ airline: "IGO", doing: "descending", place: "Mumbai" }))).toBe("IndiGo, descending, within 100 km of Mumbai");
    expect(inWords(s({ type: "B3", above_m: 10668 }))).toBe("type 737 MAX, above 10,668 m");
    expect(inWords(NOTHING)).toBe("all aircraft");
  });
});

describe("airport board", () => {
  const down = { vrate: -6 };
  test("arrivals carry a range of minutes that makes sense", () => {
    for (const km of [5, 20, 60, 120, 200]) {
      const [v] = near(DEL, [south(DEL, km, { ...down, alt: 237 + Math.min(9000, km * 55) })], T);
      expect(v?.phase, `${km} km`).toBe("Coming in");
      const [a, b, c] = v.minutes!;
      expect(a).toBeLessThanOrEqual(b);
      expect(b).toBeLessThanOrEqual(c);
      expect(c).toBeLessThanOrEqual(48);
    }
  });
  test("not an arrival: too high, turned away, climbing, or unknown", () => {
    for (const r of [{ ...down, alt: 9000 }, { ...down, alt: 3000, track: 180 }, { alt: 3000, vrate: 5 }, { ...down, alt: undefined }, { ...down, alt: 3000, track: undefined }]) {
      expect(near(DEL, [south(DEL, 35, r)], T).filter((v) => v.phase === "Coming in")).toEqual([]);
    }
  });
  test("one aircraft is on one board only, also between Goa's two airports", () => {
    const goa = AIRPORTS.filter((a) => a.code.startsWith("GO"));
    const m = south(goa[0], 25, { ...down, alt: 1500 });
    expect(goa.flatMap((a) => near(a, [m], T))).toHaveLength(1);
    expect([...everywhere([m], T).values()].flat()).toHaveLength(1);
  });
  test("a high airport such as Leh works", () => {
    const leh = AIRPORTS.find((a) => a.code === "IXL")!;
    expect(near(leh, [south(leh, 15, { ...down, alt: 4400 })], T)[0]?.phase).toBe("Coming in");
  });
});

describe("landing camera", () => {
  const at = (km: number, ground = false, runway = true) => ({ km, ground, runway });
  test("scenes follow the aircraft down, and never go back", () => {
    expect(scene("follow", 20, at(30))).toBe("follow");
    expect(scene("follow", 20, at(12))).toBe("cockpit");
    expect(scene("cockpit", 20, at(7))).toBe("window");
    expect(scene("window", 20, at(3))).toBe("runway");
    expect(scene("runway", 5, at(0, true))).toBe("runway");
    expect(scene("runway", 20, at(1, true))).toBe("rollout");
    expect(scene("window", 20, at(14))).toBe("window");
    expect(scene("rollout", 20, at(3))).toBe("rollout");
  });
  test("cuts are not too quick, but the runway is never missed", () => {
    expect(scene("cockpit", 2, at(7))).toBe("cockpit");
    expect(scene("cockpit", 2, at(4))).toBe("runway");
  });
  test("without runway data it stays on board", () => {
    expect(scene("window", 20, at(3, false, false))).toBe("window");
    expect(scene("window", 20, at(1, true, false))).toBe("rollout");
  });
  test("picks a fresh arrival a few minutes out, and prefers airports we hear well", () => {
    const good = south(BOM, 25, { hex: "a00001", vrate: -5, alt: 1300, speed: 120 });
    const far = south(DEL, 180, { hex: "a00002", vrate: -5, alt: 8000 });
    const stale = south(BOM, 22, { hex: "a00003", vrate: -5, alt: 1300, t: T - 90 });
    const parked = south(BOM, 1, { hex: "a00004", ground: true });
    expect(pickArrival([far, stale, good, parked], T)?.visit.m.report.hex).toBe("a00001");
    expect(pickArrival([far, stale, good, parked], T, DEL)?.visit.m.report.hex).toBe("a00002");
    const away = south(DEL, 14, { hex: "a00005", vrate: -5, alt: 1300, speed: 120, track: 180 });
    const lined = south(DEL, 32, { hex: "a00006", vrate: -5, alt: 1800, speed: 120 });
    expect(pickArrival([away, lined], T)?.visit.m.report.hex).toBe("a00006");
    expect(pickArrival([stale, parked], T)).toBeNull();
    expect(pickArrival([], T)).toBeNull();
  });
});

describe("links", () => {
  test("what is written can be read", () => {
    const m = { hex: "80162f", callsign: "IGO2417", view: "cockpit" as const, at: { lat: 28.5561, lon: 77.1, zoom: 8, pitch: 50, bearing: -20 }, airport: "DEL", satellite: true, weather: true };
    expect(parse(`#${write(m)}`)).toEqual(m);
    expect(parse(write({ at: m.at }))).toEqual({ at: m.at });
  });
  test("bad links are cut down to what is safe", () => {
    expect(parse("")).toBeNull();
    expect(parse("#top")).toBeNull();
    expect(parse("#f=<script>&v=runway&a=del&m=1_2_3")).toBeNull();
    expect(parse("#f=80162f.<b>&v=admin")).toBeNull();
    expect(parse("#m=NaN_1_2_3_4")).toBeNull();
    expect(parse("#m=1__2_3_4")).toBeNull();
    expect(parse("#m=900_-900_99_999_9999")?.at).toEqual({ lat: 48, lon: 48, zoom: 18, pitch: 85, bearing: 360 });
    expect(parse("#f=80162f&%E0%A4%A")).toEqual({ hex: "80162f" });
  });
});

describe("sound", () => {
  const h = { view: "cockpit" as const, speed: 230, climb: 0, ground: false, propeller: false, metres: 0 };
  test("every level stays in range, whatever the aircraft reports", () => {
    for (const view of ["cockpit", "window", "follow", "runway", "tilt", "top"] as const) {
      for (const speed of [0, 230, 5000]) for (const climb of [-60, 0, 60]) for (const metres of [0, 100, 1e6]) {
        const m = mix({ ...h, view, speed, climb, metres });
        for (const v of [m.rumble, m.air, m.tone]) expect(v >= 0 && v <= 1).toBe(true);
        expect(m.pitch).toBeGreaterThan(20);
      }
    }
  });
  test("silent on the open map, louder in a climb, quieter far away", () => {
    expect(mix(null).rumble + mix({ ...h, view: "tilt" }).rumble).toBe(0);
    expect(mix({ ...h, climb: 10 }).rumble).toBeGreaterThan(mix({ ...h, climb: -8 }).rumble);
    expect(mix({ ...h, view: "follow", metres: 5000 }).air).toBeLessThan(mix({ ...h, view: "follow", metres: 100 }).air / 5);
  });
});

test("the sea lies where the EGM96 model puts it", () => {
  // Checked against the full model with the egm96-universal package.
  for (const [lat, lon, metres] of [[28.56, 77.1, -52.4], [19.09, 72.87, -68.4], [13.2, 77.71, -85.6], [12.99, 80.17, -92.1], [22.65, 88.45, -56.7]]) {
    expect(Math.abs(seaLevel(lat, lon) - metres)).toBeLessThan(4);
  }
  for (const [lat, lon] of [[-90, -180], [90, 180], [0, 0]]) expect(Number.isFinite(seaLevel(lat, lon))).toBe(true);
});

it("clouds: warm ground is clear, cold cloud is white", () => {
  expect([0, 60, 105].map(cloudAlpha)).toEqual([0, 0, 0]);
  expect(cloudAlpha(160)).toBeGreaterThan(80);
  expect(cloudAlpha(255)).toBe(235);
});
