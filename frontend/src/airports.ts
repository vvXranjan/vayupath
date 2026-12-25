/** Larger airports in India, and who is near them right now. */

import { type Mover, turnBetween } from "./motion";

export interface Airport {
  code: string;
  name: string;
  lat: number;
  lon: number;
}

const LIST: [string, string, number, number][] = [
  ["DEL", "Delhi", 28.56, 77.1], ["BOM", "Mumbai", 19.09, 72.87], ["BLR", "Bengaluru", 13.2, 77.71],
  ["HYD", "Hyderabad", 17.24, 78.43], ["MAA", "Chennai", 12.99, 80.17], ["CCU", "Kolkata", 22.65, 88.45],
  ["AMD", "Ahmedabad", 23.07, 72.63], ["COK", "Kochi", 10.15, 76.4], ["PNQ", "Pune", 18.58, 73.92],
  ["GOI", "Goa Dabolim", 15.38, 73.83], ["GOX", "Goa Mopa", 15.74, 73.86], ["GAU", "Guwahati", 26.1, 91.58],
  ["LKO", "Lucknow", 26.76, 80.88], ["JAI", "Jaipur", 26.82, 75.81], ["PAT", "Patna", 25.59, 85.09],
  ["BBI", "Bhubaneswar", 20.24, 85.82], ["VTZ", "Visakhapatnam", 17.72, 83.22],
  ["TRV", "Thiruvananthapuram", 8.48, 76.92], ["CCJ", "Kozhikode", 11.14, 75.95],
  ["NAG", "Nagpur", 21.09, 79.05], ["IDR", "Indore", 22.72, 75.8], ["IXC", "Chandigarh", 30.67, 76.79],
  ["ATQ", "Amritsar", 31.71, 74.8], ["SXR", "Srinagar", 33.99, 74.77], ["IXL", "Leh", 34.14, 77.55],
  ["RPR", "Raipur", 21.18, 81.74], ["BHO", "Bhopal", 23.29, 77.34], ["VNS", "Varanasi", 25.45, 82.86],
  ["IXB", "Bagdogra", 26.68, 88.33], ["IXZ", "Port Blair", 11.64, 92.73],
];
export const AIRPORTS: Airport[] = LIST.map(([code, name, lat, lon]) => ({ code, name, lat, lon }));

export function findAirports(want: string): Airport[] {
  const q = want.toUpperCase();
  return AIRPORTS.filter((a) => a.code.startsWith(q) || a.name.toUpperCase().startsWith(q)).slice(0, 3);
}

export type Phase = "Coming in" | "Leaving" | "On the ground";

/**
 * A guess from height, climb and direction. We have no flight plans, so a plane landing at
 * a neighbouring airport can be listed too.
 */
export function near(airport: Airport, movers: Iterable<Mover>, now: number): { m: Mover; phase: Phase; km: number }[] {
  const out: { m: Mover; phase: Phase; km: number }[] = [];
  for (const m of movers) {
    const p = m.place(now);
    const y = (airport.lat - p.lat) * 111.2;
    const x = (airport.lon - p.lon) * 111.2 * Math.cos((airport.lat * Math.PI) / 180);
    const km = Math.hypot(x, y);
    const r = m.report;
    if (r.ground) {
      if (km < 6) out.push({ m, phase: "On the ground", km });
      continue;
    }
    if (km > 80 || r.alt === undefined || r.alt > 5000 || r.track === undefined) continue;
    const towards = Math.abs(turnBetween((Math.atan2(x, y) * 180) / Math.PI, r.track)) < 100;
    if ((r.vrate ?? 0) < -1.5 && (towards || km < 25)) out.push({ m, phase: "Coming in", km });
    else if ((r.vrate ?? 0) > 1.5 && (!towards || km < 25)) out.push({ m, phase: "Leaving", km });
  }
  const order: Phase[] = ["Coming in", "Leaving", "On the ground"];
  return out.sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase) || a.km - b.km);
}
