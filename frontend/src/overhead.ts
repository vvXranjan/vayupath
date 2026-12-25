/** Which aircraft can be seen from where someone stands, and where to look for them. */

import type { Mover } from "./motion";

export interface Pass {
  m: Mover;
  /** Now: metres away over the ground, compass direction, and degrees above the horizon. */
  far: number;
  toward: number;
  up: number;
  /** Seconds until it is closest if it flies straight on, and how close over the ground then. */
  soon: number;
  closest: number;
}

const RAD = Math.PI / 180;
/** Further away, even a large jet is only a dot in the haze. */
const SEEN_M = 40_000;
const NEAR_M = 25_000;
const AHEAD_S = 15 * 60;

export function overhead(here: { lat: number; lon: number }, movers: Iterable<Mover>, now: number): Pass[] {
  const out: Pass[] = [];
  const east = 111_320 * Math.cos(here.lat * RAD);
  for (const m of movers) {
    const r = m.report;
    if (r.ground || r.alt === undefined) continue;
    const p = m.place(now);
    const [e, n] = [(p.lon - here.lon) * east, (p.lat - here.lat) * 111_320];
    const far = Math.hypot(e, n);
    let [soon, closest] = [0, far];
    if (r.speed && r.track !== undefined && r.speed > 20) {
      const [ve, vn] = [r.speed * Math.sin(r.track * RAD), r.speed * Math.cos(r.track * RAD)];
      const t = -(e * ve + n * vn) / (r.speed * r.speed);
      if (t > 0) [soon, closest] = [t, Math.hypot(e + ve * t, n + vn * t)];
    }
    if (far > SEEN_M && (soon > AHEAD_S || closest > NEAR_M)) continue;
    out.push({ m, far, toward: (Math.atan2(e, n) / RAD + 360) % 360, up: Math.atan2(p.alt, far) / RAD, soon, closest });
  }
  // What can be seen now comes first, the highest in the sky on top. Then what is on its way.
  const seen = (p: Pass) => p.far <= SEEN_M;
  return out.sort((a, b) => Number(seen(b)) - Number(seen(a)) || (seen(a) ? b.up - a.up : a.soon - b.soon)).slice(0, 20);
}

const WAYS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
export const compass = (deg: number): string => WAYS[Math.round(deg / 45) % 8];

export function where(p: Pass): string {
  const km = (m: number) => `${m < 9500 ? (m / 1000).toFixed(1) : Math.round(m / 1000)} km`;
  const look = p.far > SEEN_M ? "" : p.up > 70 ? "Straight up" : `Look ${compass(p.toward)}, ${Math.round(p.up)}° up`;
  const min = Math.round(p.soon / 60);
  const next = p.soon > 45 && p.closest < p.far * 0.8 ? `${look ? "closest" : `Comes from the ${compass(p.toward)}, closest`} in ${Math.max(1, min)} min, ${km(p.closest)} away` : `${km(p.far)} away`;
  return look ? `${look}, ${next}` : next;
}
