/** Larger airports in India, and who is near them right now. */

import { type Mover, turnBetween } from "./motion";
import { distanceKm, type Stop, type Trip, tripNow } from "./trip";

export interface Airport {
  code: string;
  name: string;
  lat: number;
  lon: number;
  /** Metres above the sea, roughly. */
  up: number;
  /** Few flights, so an aircraft going down nearby is most likely on its way elsewhere. */
  quiet?: boolean;
}

const LIST: [string, string, number, number, number][] = [
  ["DEL", "Delhi", 28.56, 77.1, 237], ["BOM", "Mumbai", 19.09, 72.87, 11], ["BLR", "Bengaluru", 13.2, 77.71, 915],
  ["HYD", "Hyderabad", 17.24, 78.43, 617], ["MAA", "Chennai", 12.99, 80.17, 16], ["CCU", "Kolkata", 22.65, 88.45, 5],
  ["AMD", "Ahmedabad", 23.07, 72.63, 58], ["COK", "Kochi", 10.15, 76.4, 9], ["PNQ", "Pune", 18.58, 73.92, 592],
  ["GOI", "Goa Dabolim", 15.38, 73.83, 56], ["GOX", "Goa Mopa", 15.74, 73.86, 170], ["GAU", "Guwahati", 26.1, 91.58, 49],
  ["LKO", "Lucknow", 26.76, 80.88, 123], ["JAI", "Jaipur", 26.82, 75.81, 385], ["PAT", "Patna", 25.59, 85.09, 52],
  ["BBI", "Bhubaneswar", 20.24, 85.82, 42], ["VTZ", "Visakhapatnam", 17.72, 83.22, 5],
  ["TRV", "Thiruvananthapuram", 8.48, 76.92, 5], ["CCJ", "Kozhikode", 11.14, 75.95, 104],
  ["NAG", "Nagpur", 21.09, 79.05, 315], ["IDR", "Indore", 22.72, 75.8, 564], ["IXC", "Chandigarh", 30.67, 76.79, 314],
  ["ATQ", "Amritsar", 31.71, 74.8, 231], ["SXR", "Srinagar", 33.99, 74.77, 1655], ["IXL", "Leh", 34.14, 77.55, 3256],
  ["RPR", "Raipur", 21.18, 81.74, 317], ["BHO", "Bhopal", 23.29, 77.34, 523], ["VNS", "Varanasi", 25.45, 82.86, 81],
  ["IXB", "Bagdogra", 26.68, 88.33, 126], ["IXZ", "Port Blair", 11.64, 92.73, 4],
  // Added from Virtual Radar Server standing data (CC0)
  ["NMI", "Navi Mumbai", 18.992, 73.062, 8], ["DXN", "Noida", 28.18, 77.611, 199], ["HDO", "Hindon", 28.706, 77.342, 213], ["CJB", "Coimbatore", 11.03, 77.043, 404],
  ["IXM", "Madurai", 9.835, 78.093, 140], ["TRZ", "Tiruchirappalli", 10.765, 78.71, 88], ["IXE", "Mangaluru", 12.961, 74.89, 103], ["STV", "Surat", 21.124, 72.742, 5],
  ["IXR", "Ranchi", 23.314, 85.322, 655], ["UDR", "Udaipur", 24.618, 73.896, 513], ["AYJ", "Ayodhya", 26.753, 82.15, 102], ["GOP", "Gorakhpur", 26.74, 83.45, 79],
  ["DED", "Dehradun", 30.19, 78.18, 558], ["TIR", "Tirupati", 13.633, 79.543, 107], ["VGA", "Vijayawada", 16.529, 80.796, 25], ["IXJ", "Jammu", 32.689, 74.837, 314],
  ["DIB", "Dibrugarh", 27.484, 95.017, 110], ["IXA", "Agartala", 23.887, 91.24, 14], ["IMF", "Imphal", 24.76, 93.897, 774], ["HSR", "Rajkot", 22.388, 71.028, 199],
  ["CNN", "Kannur", 11.92, 75.55, 76], ["JDH", "Jodhpur", 26.251, 73.049, 219], ["DBR", "Darbhanga", 26.195, 85.918, 52], ["SAG", "Shirdi", 19.689, 74.379, 587],
  ["BDQ", "Vadodara", 22.336, 73.226, 39], ["JLR", "Jabalpur", 23.185, 80.059, 495], ["AGR", "Agra", 27.162, 77.971, 168], ["IXD", "Prayagraj", 25.44, 81.734, 98],
];
/** The first ones on the list are the busy ones. */
const BUSY = 30;
export const AIRPORTS: Airport[] = LIST.map(([code, name, lat, lon, up], i) => ({ code, name, lat, lon, up, ...(i >= BUSY ? { quiet: true } : {}) }));

export function findAirports(want: string): Airport[] {
  const q = want.toUpperCase();
  return AIRPORTS.filter((a) => a.code.startsWith(q) || a.name.toUpperCase().startsWith(q)).slice(0, 3);
}

export type Phase = "Coming in" | "Leaving" | "On the ground";

export interface Visit {
  m: Mover;
  phase: Phase;
  km: number;
  /** Minutes until it lands: earliest, likely and latest. Only for those coming in. */
  minutes?: [number, number, number];
}

/** Straight distance in km, and the direction to go, in degrees. */
export function wayTo(from: { lat: number; lon: number }, to: { lat: number; lon: number }): { km: number; bearing: number } {
  const y = (to.lat - from.lat) * 111.2;
  const x = (to.lon - from.lon) * 111.2 * Math.cos((((to.lat + from.lat) / 2) * Math.PI) / 180);
  return { km: Math.hypot(x, y), bearing: ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360 };
}

/**
 * Aircraft wait their turn and fly around to the runway, so a straight line lands too early.
 * From 3,899 guesses on 24 December: for a straight-line time of the first number of minutes, half had landed
 * by the second, and 9 in 10 by the third.
 */
const REAL: [number, number, number][] = [
  [0, 1, 3], [1.5, 2, 5], [4.5, 5.2, 13.6], [7.5, 9.4, 20], [10.5, 14.3, 24], [13.5, 18.9, 30], [16.5, 22.4, 34], [19.5, 25, 37],
  [22.5, 29.6, 40.5], [30, 37, 48],
];
function landingTime(straight: number): [number, number, number] {
  const m = Math.min(30, straight);
  const i = Math.max(1, REAL.findIndex(([x]) => m <= x));
  const [a, b] = [REAL[i - 1], REAL[i]];
  const k = (m - a[0]) / (b[0] - a[0]);
  return [m * 0.9, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** Speed over the runway, in metres a second. Nearly every airliner is within 12 of it. */
const LANDING_SPEED = 70;

/**
 * What this aircraft seems to be doing at this airport, or null. The score is lower for a
 * better match, so that one aircraft is not listed at two neighbouring airports.
 */
function visit(a: Airport, m: Mover, now: number, trip: Trip | null): (Visit & { score: number }) | null {
  const r = m.report;
  const p = m.place(now);
  const { km, bearing } = wayTo(p, a);
  if (r.ground) return km < 6 ? { m, phase: "On the ground", km, score: km } : null;
  if (km > 220 || r.alt === undefined || r.track === undefined || r.vrate === undefined) return null;
  // A route that fits the flight tells more than its direction. Close in, what it does counts.
  const there = (s: Stop) => distanceKm(s[2], s[3], a.lat, a.lon) < 15;
  const [to, from] = [trip && there(trip.to), trip && there(trip.from)];
  const height = p.alt - a.up;
  const off = Math.abs(turnBetween(bearing, r.track));
  // Far out it must point at the airport. Close in, it may be flying around to the runway.
  const aimed = off < (to ? 120 : km > 90 ? 30 : km > 45 ? 50 : km > 20 ? 100 : 180) && (to !== false || km < 12);
  // A normal descent loses 1 km of height every 19 km. Much higher than that, it is passing by.
  const fits = height < km * 85 + 1200 && height > -200;
  // Without a route that says so, a quiet airport is only believed when the aircraft is low and close.
  const believed = !a.quiet || to || (km < 25 && height < 1800);
  if (r.vrate < -1.5 && believed && aimed && fits && height < 9500) {
    const metres = km * 1000 * (km < 40 && off > 60 ? 1.6 : 1.12);
    const speed = ((r.speed ?? LANDING_SPEED) + LANDING_SPEED) / 2;
    return { m, phase: "Coming in", km, minutes: landingTime(metres / speed / 60), score: km * (1 + off / 60) * (to ? 0.3 : a.quiet ? 2 : 1) };
  }
  if (r.vrate > 1.5 && km < 80 && height < 6000 && height > -200 && (off > 80 || km < 12 || from) && (from !== false || km < 12)) {
    return { m, phase: "Leaving", km, score: km };
  }
  return null;
}

/**
 * A guess from height, climb and direction. We have no flight plans. Each aircraft is listed
 * at the airport that fits it best, and at no other.
 */
export function near(airport: Airport, movers: Iterable<Mover>, now: number): Visit[] {
  const out: Visit[] = [];
  for (const m of movers) {
    const trip = tripNow(m.report, m.report);
    const mine = visit(airport, m, now, trip);
    if (!mine) continue;
    const better = AIRPORTS.some((a) => a !== airport && (visit(a, m, now, trip)?.score ?? Infinity) < mine.score);
    if (better) continue;
    const { score: _, ...v } = mine;
    out.push(v);
  }
  const order: Phase[] = ["Coming in", "Leaving", "On the ground"];
  return out.sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase) || (a.minutes?.[1] ?? a.km) - (b.minutes?.[1] ?? b.km));
}

/** Every likely visit now, by airport code. Cheaper than asking airport by airport. */
export function everywhere(movers: Iterable<Mover>, now: number): Map<string, Visit[]> {
  const out = new Map<string, Visit[]>(AIRPORTS.map((a) => [a.code, []]));
  for (const m of movers) {
    const trip = tripNow(m.report, m.report);
    let best: { a: Airport; v: Visit & { score: number } } | null = null;
    for (const a of AIRPORTS) {
      const v = visit(a, m, now, trip);
      if (v && (!best || v.score < best.v.score)) best = { a, v };
    }
    if (best) out.get(best.a.code)!.push(best.v);
  }
  return out;
}
