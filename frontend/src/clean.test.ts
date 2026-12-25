import { expect, test } from "vitest";
import { cleanRow, readMessage } from "./clean";
import { Feed } from "./feed";

const good = { hex: "abcdef", t: 1000, seen: 1000, lat: 20, lon: 78, ground: false, situation: "cruise", alt: 9000, speed: 230, track: 90, vrate: 0, callsign: "IGO1" };
const meta = { expire_s: 300 };

test("a good row is left as it is", () => {
  const row = { ...good, trail: [[78, 20, 9000]], path: [[30, 1, 2, 3]], notes: ["Turning"], route: [["DEL", "Delhi", 28.5, 77.1], ["BOM", "Mumbai", 19, 72.8]] };
  expect(cleanRow(row)).toEqual(row);
});

test("a row without a place, a time or a name is dropped", () => {
  for (const bad of [null, 5, "x", [], {}, { ...good, hex: "" }, { ...good, hex: 4 }, { ...good, lat: null }, { ...good, lat: 91 }, { ...good, lon: "78" }, { ...good, lon: Infinity }, { ...good, t: NaN }]) expect(cleanRow(bad)).toBeNull();
});

test("impossible values are removed and the rest is kept", () => {
  const row = cleanRow({ ...good, alt: 1e9, speed: "fast", track: null, vrate: -1e5, bank: 999, callsign: 7, path: [], route: "DEL", notes: [1], trail: [[78, 20, null], "x", [500, 0, 0]] })!;
  expect(row).toEqual({ hex: "abcdef", t: 1000, seen: 1000, lat: 20, lon: 78, ground: false, situation: "cruise", trail: [[78, 20, 0]] });
});

test("only whole messages are used", () => {
  for (const bad of ["", "{", "null", "5", "[]", "{}", '{"type":"update"}', '{"type":"other","now":1,"meta":{"expire_s":1}}', '{"type":"update","now":null,"meta":{"expire_s":1}}', '{"type":"update","now":1,"meta":{}}']) expect(readMessage(bad)).toBeNull();
  expect(readMessage(JSON.stringify({ type: "update", now: 1, meta }))).toEqual({ type: "update", now: 1, meta });
});

test("3,000 random rows never throw and never move an aircraft to nowhere", () => {
  let s = 11;
  const rnd = (n: number) => (s = (s * 48271) % 2147483647) % n;
  const odd = [null, undefined, NaN, Infinity, -Infinity, "", "x", {}, [], [[]], [null], -1, 0, 1e308, true, "<b>"];
  const feed = new Feed("");
  const now = Date.now() / 1000;
  for (let i = 0; i < 3000; i++) {
    const row: Record<string, unknown> = { ...good, hex: `a${rnd(40)}`, t: now - rnd(200), seen: now, trail: [[78, 20, 1]] };
    const keys = Object.keys(row).concat("path", "route", "notes", "bank", "alt_src");
    for (let k = rnd(4); k > 0; k--) row[keys[rnd(keys.length)]] = odd[rnd(odd.length)];
    feed.receive({ type: rnd(50) ? "update" : "snapshot", now, meta, aircraft: [row] } as never);
    for (const m of feed.aircraft.values()) {
      const p = m.place(now + rnd(400));
      expect(Number.isFinite(p.lat) && Number.isFinite(p.lon) && Number.isFinite(p.alt)).toBe(true);
    }
  }
});
