/**
 * How often is the route we show right, and how good is the time left? Compares both with where
 * and when aircraft really landed, in the last 24 hours of a running server.
 * Run with: npm run check:routes
 */

import { test } from "vitest";
import type { HourLog } from "../src/feed";
import type { Report } from "../src/motion";
import { seaLevel } from "../src/sea";
import { distanceKm, minutesLeft, tripNow } from "../src/trip";

const URL = process.env.VAYU_URL ?? "http://127.0.0.1:8000";
const AFTER = Number(process.env.AFTER ?? 0);

test("routes against real landings", async () => {
  const { hours } = (await (await fetch(`${URL}/api/history`)).json()) as { hours: number[] };
  type Row = { r: Report; name: string };
  const planes = new Map<string, Row[]>();
  for (const h of hours) {
    const log = (await (await fetch(`${URL}/api/history/${h}`)).json()) as HourLog;
    for (const [hex, a] of Object.entries(log.aircraft)) {
      const rows = planes.get(hex) ?? [];
      for (const [t, lon, lat, alt, speed, track, vrate, ground] of a.fixes) {
        rows.push({ name: a.callsign ?? "", r: { hex, t, seen: t, lat, lon, alt: alt === null ? undefined : alt - seaLevel(lat, lon), speed: speed ?? undefined, track: track ?? undefined, vrate: vrate ?? undefined, ground: !!ground, route: a.route ?? undefined, situation: "cruise" } });
      }
      planes.set(hex, rows);
    }
  }
  let end = 0;
  for (const rows of planes.values()) end = Math.max(end, rows.sort((a, b) => a.r.t - b.r.t).at(-1)!.r.t);
  let [listed, shown, right, plainRight] = [0, 0, 0, 0];
  const errors: { left: number; e: number }[] = [];
  for (const rows of planes.values()) {
    const landings = rows.filter(({ r }, i) => {
      const before = rows[i - 1]?.r;
      if (!before) return false;
      if (r.ground) return !before.ground && r.t - before.t < 900;
      const quiet = (rows[i + 1]?.r.t ?? Infinity) - r.t > 900 && end - r.t > 900;
      return quiet && r.alt !== undefined && r.alt < 1300 && (r.vrate ?? 0) < -0.5;
    });
    let last = -1e9;
    for (const { r, name } of rows) {
      if (r.ground || r.t - last < 300 || r.t < AFTER || !r.route) continue;
      const down = landings.find((l) => l.r.t > r.t && l.r.t < r.t + 5 * 3600 && l.name === name)?.r;
      if (!down) continue;
      last = r.t;
      listed++;
      const near = (s: { 2: number; 3: number }) => distanceKm(down.lat, down.lon, s[2], s[3]) < 30;
      if (near(r.route.at(-1)!)) plainRight++;
      const trip = tripNow(r, r);
      if (!trip) continue;
      shown++;
      if (!near(trip.to)) continue;
      right++;
      const m = minutesLeft(r, trip);
      if (m !== null) errors.push({ left: trip.left, e: Math.abs(m - (down.t - r.t) / 60) });
    }
  }
  const pct = (a: number, b: number) => `${((100 * a) / b).toFixed(1)}%`;
  console.log(`${listed} moments of flights with a listed route and a known landing.`);
  console.log(`Listed destination right: ${pct(plainRight, listed)}. After our check: ${pct(right, shown)}, with ${pct(listed - shown, listed)} hidden.`);
  console.table([[0, 120], [120, 300], [300, 600], [600, 1000], [1000, 5000]].map(([a, b]) => {
    const e = errors.filter((x) => x.left >= a && x.left < b).map((x) => x.e).sort((x, y) => x - y);
    return { "km left": `${a} to ${b}`, moments: e.length, "half within (min)": e[e.length >> 1]?.toFixed(1), "9 in 10 within (min)": e[Math.floor(e.length * 0.9)]?.toFixed(1) };
  }));
});
