/**
 * How good is the airport board? Goes through the last 24 hours that a running server has
 * recorded, asks the board's own code for its guess once a minute, and compares it with where
 * each aircraft really came down. Run with: npm run check:arrivals
 */

import { test } from "vitest";
import { AIRPORTS, everywhere, wayTo } from "../src/airports";
import type { HourLog } from "../src/feed";
import { Mover } from "../src/motion";
import type { Stop } from "../src/trip";
import { seaLevel } from "../src/sea";

const URL = process.env.VAYU_URL ?? "http://127.0.0.1:8000";
/** Only guesses made after this time, in seconds since 1970. For testing on days not used to build it. */
const AFTER = Number(process.env.AFTER ?? 0);
const SILENT_S = 900;
type Fix = HourLog["aircraft"][string]["fixes"][number];

const closest = (lat: number, lon: number) =>
  AIRPORTS.map((a) => ({ a, km: wayTo({ lat, lon }, a).km })).reduce((x, y) => (y.km < x.km ? y : x));

/** Where and when it landed: heard on the ground, or last heard low and sinking and then silent. */
function landings(fixes: Fix[], end: number): { t: number; code: string }[] {
  return fixes.flatMap((f, i) => {
    const before = fixes[i - 1];
    if (!before) return [];
    const [t, lon, lat, alt, , , vrate, ground] = f;
    const { a, km } = closest(lat, lon);
    if (ground) return !before[7] && t - before[0] < SILENT_S ? [{ t, code: km < 8 ? a.code : "?" }] : [];
    const quiet = (fixes[i + 1]?.[0] ?? Infinity) - t > SILENT_S && end - t > SILENT_S;
    if (!quiet || alt === null || alt - a.up > 1200 || (vrate ?? 0) > -0.5) return [];
    return [{ t: t + (km * 1000) / 75, code: km < 30 ? a.code : "?" }];
  });
}

test("airport board against real landings", async () => {
  const { hours } = (await (await fetch(`${URL}/api/history`)).json()) as { hours: number[] };
  const planes = new Map<string, Fix[]>();
  /** The route list as it was in each hour, because a callsign changes with each flight. */
  const routes = new Map<string, Stop[] | null | undefined>();
  for (const h of hours) {
    const log = (await (await fetch(`${URL}/api/history/${h}`)).json()) as HourLog;
    for (const [hex, a] of Object.entries(log.aircraft)) {
      planes.set(hex, [...(planes.get(hex) ?? []), ...a.fixes]);
      if (!process.env.NO_ROUTES) routes.set(`${hex}/${h}`, a.route);
    }
  }
  let end = 0;
  for (const f of planes.values()) {
    f.sort((a, b) => a[0] - b[0]);
    for (const x of f) if (x[3] !== null) x[3] -= seaLevel(x[2], x[1]);
    end = Math.max(end, f.at(-1)![0]);
  }
  const rows = [["under 5", 0, 5], ["5 to 10", 5, 10], ["10 to 20", 10, 20], ["over 20", 20, 99]]
    .map(([name, from, to]) => ({ name, from: Number(from), to: Number(to), right: 0, wrong: 0, unknown: 0, inRange: 0 }));
  let [soon, found] = [0, 0];
  const who = new Set<string>();
  for (const [hex, fixes] of planes) {
    const real = landings(fixes, end);
    let last = -1e9;
    for (const [t, lon, lat, alt, speed, track, vrate, ground] of fixes) {
      if (ground || t - last < 60 || t < AFTER) continue;
      last = t;
      const m = new Mover({ hex, t, seen: t, lat, lon, alt: alt ?? undefined, speed: speed ?? undefined, track: track ?? undefined, vrate: vrate ?? undefined, route: routes.get(`${hex}/${Math.floor(t / 3600)}`) ?? undefined, ground: false, situation: "cruise" });
      const guess = [...everywhere([m], t)].find(([, v]) => v[0]?.phase === "Coming in");
      const truth = real.find((l) => l.t > t - 5 && l.t < t + 3600);
      if (truth && truth.code !== "?" && truth.t - t < 900) {
        soon++;
        if (guess?.[0] === truth.code) found++;
      }
      if (!guess) continue;
      const [early, likely, late] = guess[1][0].minutes!;
      const row = rows.find((r) => likely >= r.from && likely < r.to)!;
      if (truth) {
        who.add(hex);
        if (truth.code !== guess[0]) row.wrong++;
        else {
          row.right++;
          const took = (truth.t - t) / 60;
          if (took >= Math.floor(early) - 0.5 && took <= Math.ceil(late) + 0.5) row.inRange++;
        }
      } else if (fixes.some((f) => f[0] > t + likely * 60 + SILENT_S && f[0] < t + 7200 && !f[7])) row.wrong++;
      else row.unknown++;
    }
  }
  console.table(rows.map((r) => ({
    "minutes to go": r.name, guesses: r.right + r.wrong, "right airport": `${((100 * r.right) / (r.right + r.wrong)).toFixed(1)}%`,
    "landed in our range": `${((100 * r.inRange) / r.right).toFixed(1)}%`, "could not check": r.unknown,
  })));
  const near = rows.slice(0, 2);
  const sum = (k: "right" | "wrong" | "inRange", of = rows) => of.reduce((s, r) => s + r[k], 0);
  console.log(`Within 10 minutes: right airport ${((100 * sum("right", near)) / (sum("right", near) + sum("wrong", near))).toFixed(1)}%.`);
  console.log(`All: right airport ${((100 * sum("right")) / (sum("right") + sum("wrong"))).toFixed(1)}%, in range ${((100 * sum("inRange")) / sum("right")).toFixed(1)}%.`);
  console.log(`Of landings less than 15 minutes away, ${((100 * found) / soon).toFixed(1)}% were on the right board. ${who.size} aircraft.`);
});
