/**
 * Lights of a runway at night, laid out from its line by the usual international pattern. The
 * real layout differs a little at each airport, and nobody surveyed these.
 */

import type { End } from "./runways";

export type Colour = "white" | "green" | "red" | "blue";
export interface Light {
  at: [lon: number, lat: number];
  colour: Colour;
  /** Bright ones: thresholds and the bars that lead to the runway. */
  strong?: true;
}

export function runwayLights(ends: End[]): Light[] {
  const out: Light[] = [];
  for (const e of ends) {
    const put = (along: number, right: number, colour: Colour, strong?: true) => out.push({
      at: [e.from[0] + e.along[0] * along + e.right[0] * right, e.from[1] + e.along[1] * along + e.right[1] * right], colour, ...(strong ? { strong } : {}),
    });
    // Each end lights its own half, so the two halves meet in the middle.
    const half = e.long / 2;
    for (let a = 0; a <= half; a += 60) for (const s of [-1, 1]) put(a, s * 24, "white");
    for (let a = 30; a <= half; a += 30) put(a, 0, "white");
    // Green faces the pilots who land here.
    for (let r = -22.5; r <= 22.5; r += 3) put(-2, r, "green", true);
    for (let r = -20; r <= 20; r += 8) put(3, r, "red");
    // The way in: a short bar every 30 metres for 900 metres, and one wide bar at 300.
    for (let a = 30; a <= 900; a += 30) for (const r of [-2, -0.7, 0.7, 2]) put(-a, r, "white", true);
    for (let r = -15; r <= 15; r += 3) if (Math.abs(r) > 2) put(-300, r, "white", true);
    // Touchdown zone: rows on both sides of the middle
    for (let a = 60; a <= Math.min(900, half); a += 60) for (const s of [-1, 1]) for (const r of [9, 10.5, 12]) put(a, s * r, "white");
  }
  return out;
}

/**
 * Lamps of the taxiways: green along the middle, blue at both edges. Laid along each taxiway of
 * the map at the usual spacing. No more than the graphics card can take.
 */
export function taxiLights(lines: { points: number[][] }[], most = 9000): Light[] {
  const out: Light[] = [];
  const seen = new Set<string>();
  for (const { points } of lines) {
    // How far along this line the next lamp is
    let left = 15;
    let n = 0;
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const [kx, ky] = [111_320 * Math.cos((a[1] * Math.PI) / 180), 111_320];
      const [dx, dy] = [(b[0] - a[0]) * kx, (b[1] - a[1]) * ky];
      const long = Math.hypot(dx, dy);
      for (; left < long; left += 30) {
        const at: [number, number] = [a[0] + (dx * left) / long / kx, a[1] + (dy * left) / long / ky];
        // The same taxiway can come in two pieces of map that overlap.
        const key = `${Math.round(at[0] * kx / 12)},${Math.round(at[1] * ky / 12)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ at, colour: "green" });
        if (n++ % 2) continue;
        for (const s of [-12, 12]) out.push({ at: [at[0] + (dy / long) * s / kx, at[1] - (dx / long) * s / ky], colour: "blue" });
        if (out.length >= most) return out;
      }
      left -= long;
    }
  }
  return out;
}

/** Where the four glide path lamps of a runway end stand: left of the runway, 300 metres in. */
export const glideLamps = (e: End): [number, number][] =>
  [57, 48, 39, 30].map((r) => [e.from[0] + e.along[0] * 300 - e.right[0] * r, e.from[1] + e.along[1] * 300 - e.right[1] * r]);

/** White above the lamp's own angle, red below. Two and two means a three degree descent. */
const ANGLES = [3.5, 3.17, 2.83, 2.5];
export const glideColours = (degrees: number): Colour[] => ANGLES.map((a) => (degrees > a ? "white" : "red"));
