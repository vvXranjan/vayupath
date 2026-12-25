/** Checks what arrives over the stream. One broken row must never stop the map. */

import type { Report } from "./motion";

export type Trail = [number, number, number][];
export type Row = Report & { trail?: Trail };

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const text = (v: unknown): v is string => typeof v === "string" && v !== "" && v.length <= 80;
const SITUATIONS = new Set(["cruise", "changing", "busy"]);

/** Lowest and highest value that an aircraft can really have, in metres, m/s and degrees. */
const NUMBERS = {
  alt: [-1000, 30_000], speed: [0, 1000], track: [-360, 360], vrate: [-200, 200], bank: [-90, 90],
  set_alt: [-1000, 30_000], set_heading: [-360, 360], nic: [0, 20],
} as const;
const TEXTS = ["callsign", "reg", "type"] as const;

function points(v: unknown, size: number): boolean {
  return Array.isArray(v) && v.length > 0 && v.every((p) => Array.isArray(p) && p.length >= size && p.slice(0, size).every(num));
}

const onEarth = (lat: unknown, lon: unknown): boolean => num(lat) && num(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180;

/** An airport on a route: code, city, latitude, longitude. */
const isStop = (s: unknown): boolean => Array.isArray(s) && text(s[0]) && typeof s[1] === "string" && onEarth(s[2], s[3]);

/** The row without its broken parts, or null when it cannot be placed on the map at all. */
export function cleanRow(row: unknown): Row | null {
  if (typeof row !== "object" || row === null) return null;
  const r = { ...row } as Record<string, unknown>;
  if (!text(r.hex) || !num(r.t) || !onEarth(r.lat, r.lon)) return null;
  if (!num(r.seen)) r.seen = r.t;
  r.ground = r.ground === true;
  for (const [key, [low, high]] of Object.entries(NUMBERS)) {
    const v = r[key];
    if (!num(v) || v < low || v > high) delete r[key];
  }
  for (const key of TEXTS) if (!text(r[key])) delete r[key];
  if (!SITUATIONS.has(r.situation as string)) r.situation = "changing";
  if (!points(r.path, 4)) delete r.path;
  if (Array.isArray(r.trail)) {
    r.trail = r.trail.filter((p) => points([p], 2) && onEarth(p[1], p[0])).map((p) => [p[0], p[1], num(p[2]) ? p[2] : 0]);
  }
  if (!Array.isArray(r.trail) || r.trail.length === 0) delete r.trail;
  if (!Array.isArray(r.notes) || !r.notes.every((n) => typeof n === "string")) delete r.notes;
  if (!Array.isArray(r.route) || !r.route.every(isStop)) delete r.route;
  return r as unknown as Row;
}

/** The message as an object, or null when it is not one we can use. */
export function readMessage(data: unknown): Record<string, unknown> | null {
  let m: unknown;
  try {
    m = JSON.parse(String(data));
  } catch {
    return null;
  }
  if (typeof m !== "object" || m === null) return null;
  const { type, now, meta } = m as Record<string, unknown>;
  if (type !== "snapshot" && type !== "update" && type !== "status") return null;
  if (!num(now) || typeof meta !== "object" || meta === null || !num((meta as Record<string, unknown>).expire_s)) return null;
  return m as Record<string, unknown>;
}
