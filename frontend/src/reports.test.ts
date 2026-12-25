import { afterEach, describe, expect, it, vi } from "vitest";

import rows from "../../backend/tests/fixtures/metar_india.json";
import { type AirportReport, delayWords, inWords, layer, Reports, sight, weatherWords } from "./reports";

const base: AirportReport = {
  station: "VIDP", lat: 28.567, lon: 77.117, at: 1000, visibility: 2100, wind_from: 120, wind_knots: 6, gust_knots: null, temp: 19,
  clouds: [["FEW", 10_000]], hidden_sky: false, weather: "BR", raw: "",
};

describe("weather in words", () => {
  it("reads like a sentence", () => {
    expect(inWords(base)).toBe("One can see 2,100 m, mist. Wind 11 km/h from the south-east. 19°C. A few clouds at 3,050 m.");
    expect(inWords({ ...base, wind_from: null, gust_knots: 20 })).toContain("from changing directions, gusts 37");
    expect(inWords({ ...base, wind_knots: 0 })).toContain("No wind");
    expect(inWords({ ...base, hidden_sky: true })).toContain("The sky cannot be seen");
  });
  it("leaves out what is missing", () => {
    expect(inWords({ ...base, visibility: null, wind_knots: null, temp: null, clouds: [], weather: "" })).toBe("");
    expect(inWords({ ...base, visibility: null, weather: "FG", wind_knots: null, temp: null, clouds: [] })).toBe("Fog.");
  });
  it("knows the codes of the real reports, and never shows an unknown one", () => {
    expect(["BR", "HZ", "FU", "-TSRA", "SN -RA", "+SHRA", "", "XYZ"].map(weatherWords))
      .toEqual(["mist", "haze", "smoke", "thunderstorm and rain", "snow and rain", "heavy rain and showers", "", ""]);
    for (const r of rows) expect(weatherWords(r.wxString ?? "")).not.toMatch(/[A-Z]/);
  });
  it("picks the layer that hides the ground", () => {
    expect(layer({ ...base, clouds: [["SCT", 3000], ["FEW", 3500], ["BKN", 9000]] })).toEqual({ cover: 0.5, metres: 9000 * 0.3048 });
    expect(layer({ ...base, clouds: [["SCT", 1500], ["SCT", 8000]] })?.metres).toBeCloseTo(457.2);
    expect(layer(base)).toBeNull();
  });
  it("rounds what can be seen", () => expect([50, 2100, 6000, 10_000].map(sight)).toEqual(["50 m", "2,100 m", "6 km", "10 km or more"]));
  it("says how long the wait is, and on what it rests", () => {
    expect(delayWords({ minutes: 1.2, landings: 5 })).toMatch(/^Hardly any waiting/);
    expect(delayWords({ minutes: 9.8, landings: 32 })).toBe("Long waiting before landing, about 10 min. Measured on 32 landings in the last hour.");
  });
});

describe("the poller", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
  const get = async () => {
    vi.stubGlobal("window", { setTimeout: () => 0 });
    const r = new Reports("");
    await r.update();
    return r;
  };
  it("keeps the good rows and drops the broken ones", async () => {
    answer(200, { reports: [base, null, 5, { station: "X" }, { ...base, lat: null }], delays: { DEL: { minutes: 9, landings: 5 }, BOM: null, BLR: { minutes: "x" } }, loading: false });
    const r = await get();
    expect(r.reports).toHaveLength(1);
    expect(Object.keys(r.delays)).toEqual(["DEL"]);
  });
  it("survives every kind of bad answer", async () => {
    for (const [s, b] of [[500, "x"], [404, ""], [200, "<html>"], [200, null], [200, { reports: "no", delays: 3 }]] as const) {
      answer(s, b);
      expect((await get()).reports).toEqual([]);
    }
  });
  it("finds the nearest fresh report", () => {
    const r = new Reports("");
    r.reports = [base, { ...base, station: "VIDX", lat: 28.706, lon: 77.342 }];
    expect(r.near(28.56, 77.1, 1100)?.report.station).toBe("VIDP");
    expect(r.near(28.7, 77.34, 1100)?.report.station).toBe("VIDX");
    expect(r.near(28.56, 77.1, 1000 + 7201)).toBeNull();
    expect(r.near(20, 77.1, 1100)).toBeNull();
  });
});
