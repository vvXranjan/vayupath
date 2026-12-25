/**
 * Where a flight is probably going.
 *
 * The server only knows where this callsign usually flies. Here each route is checked against
 * where the aircraft is and which way it points. On recordings of 25 December that raised the share
 * of right destinations from 85% to 96%, and hid 9% of the routes (npm run check:routes).
 */

import { AIRPORTS } from "./airports";
import { type Place, type Report, turnBetween } from "./motion";

export type Stop = [code: string, city: string, lat: number, lon: number];
export interface Trip {
  from: Stop;
  to: Stop;
  /** Share of the way flown, from 0 to 1. */
  done: number;
  /** Kilometres left in a straight line. */
  left: number;
}

const RAD = Math.PI / 180;
/** A flight may be this much longer than the straight line, and this many km more. */
const DETOUR = [1.2, 90] as const;
/** How far it may point away from its destination, in degrees, when well under way. */
const AWAY = 75;

export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const [p, q] = [aLat * RAD, bLat * RAD];
  const h = Math.sin((q - p) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(((bLon - aLon) * RAD) / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function bearing(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const [p, q, d] = [aLat * RAD, bLat * RAD, (bLon - aLon) * RAD];
  return (Math.atan2(Math.sin(d) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(d)) / RAD + 360) % 360;
}

/** The names we use everywhere else, such as Bengaluru for Bangalore. */
export const cityOf = (s: Stop): string => AIRPORTS.find((a) => a.code === s[0])?.name ?? s[1];

/** The part of its route this aircraft is on now, or null when no part fits. */
export function tripNow(r: Report, p: Pick<Place, "lat" | "lon">): Trip | null {
  let best: (Trip & { extra: number }) | null = null;
  const stops = r.route ?? [];
  for (let i = 0; i + 1 < stops.length; i++) {
    const [from, to] = [stops[i], stops[i + 1]];
    const whole = distanceKm(from[2], from[3], to[2], to[3]);
    const flown = distanceKm(from[2], from[3], p.lat, p.lon);
    const left = distanceKm(p.lat, p.lon, to[2], to[3]);
    if (whole < 1 || flown + left > whole * DETOUR[0] + DETOUR[1]) continue;
    // Parked somewhere on the way fits no flight.
    if (r.ground && flown > 15 && left > 15) continue;
    if (!r.ground && r.track !== undefined && left > 120 && flown > 60
      && Math.abs(turnBetween(bearing(p.lat, p.lon, to[2], to[3]), r.track)) > AWAY) continue;
    const extra = flown + left - whole;
    if (!best || extra < best.extra) best = { from, to, left, done: flown / (flown + left), extra };
  }
  if (!best) return null;
  const { extra: _, ...trip } = best;
  return trip;
}

/**
 * Minutes until landing. Far out it is mostly distance over speed. The last 250 km take longer,
 * for the descent and the queue. Fitted on 24 December; on the 25th half the estimates were
 * within 7 minutes and 9 in 10 within 14, or 20 on flights with over 1,000 km to go.
 */
export function minutesLeft(r: Report, trip: Trip): number | null {
  if (r.ground || r.speed === undefined || r.speed < 40) return null;
  // Low, sinking and close: it flies straight in now, with no queue left to wait in.
  if (trip.left < 25 && (r.vrate ?? 0) < -1.5 && r.alt !== undefined && r.alt < 1600) return Math.max(0.5, (trip.left * 1000) / r.speed / 60);
  // Still climbing, it will soon be faster.
  const speed = (r.vrate ?? 0) > 1.5 ? Math.max(r.speed, 215) : Math.max(r.speed, 120);
  return 7 + 0.129 * Math.min(trip.left, 250) + (0.918 * Math.max(0, trip.left - 250) * 1000) / speed / 60;
}

/** Points along the shortest way between two places, for drawing. */
export function arc(a: { lat: number; lon: number }, b: { lat: number; lon: number }, steps = 48): [number, number][] {
  const unit = (p: { lat: number; lon: number }) => [Math.cos(p.lat * RAD) * Math.cos(p.lon * RAD), Math.cos(p.lat * RAD) * Math.sin(p.lon * RAD), Math.sin(p.lat * RAD)];
  const [u, v] = [unit(a), unit(b)];
  const angle = distanceKm(a.lat, a.lon, b.lat, b.lon) / 6371;
  if (angle < 1e-5) return [[a.lon, a.lat], [b.lon, b.lat]];
  return Array.from({ length: steps + 1 }, (_, i) => {
    const k = i / steps;
    const [s, t] = [Math.sin((1 - k) * angle) / Math.sin(angle), Math.sin(k * angle) / Math.sin(angle)];
    const [x, y, z] = u.map((n, j) => n * s + v[j] * t);
    return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
  });
}
