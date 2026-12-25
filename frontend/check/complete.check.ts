/**
 * How much of India's traffic do we hear? Counts take-offs and landings in the last 24 hours of
 * a running server, and sets them against the official totals of October 2026.
 * Run with: npm run check:complete
 */

import { test } from "vitest";
import { AIRPORTS, wayTo } from "../src/airports";
import type { HourLog } from "../src/feed";
import { seaLevel } from "../src/sea";

const URL = process.env.VAYU_URL ?? "http://127.0.0.1:8000";
/** Aircraft movements in October 2026, from DGCA figures as reported by The Core. */
const OCTOBER = { India: 239_826, DEL: 41_642, BOM: 26_120, BLR: 23_023, HYD: 15_473, MAA: 12_047, AMD: 7_494, NMI: 3_676, DXN: 1_050 };
const hourly = (month: number) => month / 31 / 24;
const SILENT_S = 900;

test("completeness against official totals", async () => {
  const { hours } = (await (await fetch(`${URL}/api/history`)).json()) as { hours: number[] };
  type Fix = HourLog["aircraft"][string]["fixes"][number];
  const planes = new Map<string, Fix[]>();
  const minutes = new Map<number, Set<number>>();
  for (const h of hours) {
    const log = (await (await fetch(`${URL}/api/history/${h}`)).json()) as HourLog;
    for (const [hex, a] of Object.entries(log.aircraft)) {
      planes.set(hex, [...(planes.get(hex) ?? []), ...a.fixes]);
      for (const f of a.fixes) {
        const hour = Math.floor(f[0] / 3600);
        minutes.set(hour, (minutes.get(hour) ?? new Set()).add(Math.floor(f[0] / 60)));
      }
    }
  }
  // Only hours in which the app really listened, nearly every minute.
  const good = [...minutes].filter(([, m]) => m.size >= 50).map(([h]) => h);
  let end = 0;
  for (const f of planes.values()) end = Math.max(end, f.sort((a, b) => a[0] - b[0]).at(-1)![0]);
  const count = new Map<string, number>();
  for (const fixes of planes.values()) {
    fixes.forEach((f, i) => {
      const [t, lon, lat, alt, , , vrate, ground] = f;
      if (ground || alt === null || !good.includes(Math.floor(t / 3600))) return;
      const [before, after] = [fixes[i - 1], fixes[i + 1]];
      const last = (after?.[0] ?? Infinity) - t > SILENT_S && end - t > SILENT_S;
      const first = t - (before?.[0] ?? -Infinity) > SILENT_S;
      const down = (vrate ?? 0) < -0.5 && (last || !!after?.[7]);
      const up = (vrate ?? 0) > 0.5 && (first || !!before?.[7]);
      if (!down && !up) return;
      const near = AIRPORTS.map((a) => ({ a, km: wayTo({ lat, lon }, a).km })).reduce((x, y) => (y.km < x.km ? y : x));
      if (near.km < 45 && alt - seaLevel(lat, lon) - near.a.up < 2500) count.set(near.a.code, (count.get(near.a.code) ?? 0) + 1);
    });
  }
  const n = good.length;
  const all = [...count.values()].reduce((a, b) => a + b, 0) / n;
  console.log(`${n} good hours (IST): ${good.sort().map((h) => new Date(h * 3_600_000 + 19_800_000).toISOString().slice(8, 13)).join(", ")}`);
  console.log(`India: ${all.toFixed(0)} take-offs and landings an hour. Official average: ${hourly(OCTOBER.India).toFixed(0)}. Share: ${((100 * all) / hourly(OCTOBER.India)).toFixed(0)}%`);
  console.table(Object.entries(OCTOBER).slice(1).map(([code, month]) => ({ airport: code, ours: ((count.get(code) ?? 0) / n).toFixed(1), official: hourly(month).toFixed(1) })));
  console.log("Others, an hour:", AIRPORTS.filter((a) => !(a.code in OCTOBER)).map((a) => `${a.code} ${((count.get(a.code) ?? 0) / n).toFixed(1)}`).join(", "));
});
