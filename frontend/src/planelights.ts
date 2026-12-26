/**
 * The lights an aircraft carries outside. Red on the left wing tip, green on the right, white at
 * the tail, red flashing beacons above and below the body, white flashes at the wing tips, and
 * landing lights when low. Aircraft do not report which of them are on, so this is usual practice.
 */

import type { Vec } from "./attitude";
import type { Kind } from "./models";

/** Places on each model, in metres: right of the middle, ahead, up. */
const PLACES: Record<Kind, { tip: Vec; tail: Vec; top: Vec; belly: Vec; root: Vec }> = {
  narrow: { tip: [17.95, -3.7, 1.7], tail: [0, -18.95, 1.23], top: [0, 1.5, 2.1], belly: [0, 0.5, -2.45], root: [2.6, 5.6, -0.9] },
  wide: { tip: [32.4, -6.5, 3.3], tail: [0, -33.6, 1.85], top: [0, 3, 3.1], belly: [0, 1, -3.65], root: [4, 10.6, -1.4] },
  prop: { tip: [13.6, 1.35, 1.8], tail: [0, -13.75, 1.1], top: [0, -11.2, 5.6], belly: [0, 0, -1.55], root: [1.3, 2.4, -0.9] },
  bizjet: { tip: [9.05, -2.9, 0.2], tail: [0, -10.15, 3.9], top: [0, 0.5, 1.2], belly: [0, 0, -1.2], root: [1.2, 1.6, -0.75] },
  // The side lights of a helicopter sit on its small tail wing.
  heli: { tip: [1.32, -5.7, 0.8], tail: [0, -7.45, 1.2], top: [0, -6.9, 2.05], belly: [0, 0.5, -1.1], root: [0.35, 2.4, -0.95] },
};

export type RGB = readonly [number, number, number];
const RED: RGB = [255, 45, 35];
const GREEN: RGB = [40, 255, 120];
const WHITE: RGB = [255, 250, 240];

export interface PlaneLight {
  name: "left" | "right" | "tail" | "beacon" | "strobe" | "landing";
  /** On the model, in metres: right, ahead, up. */
  place: Vec;
  colour: RGB;
  /** How bright, from 0 to 1, for this eye at this moment. */
  bright: number;
  /** Width of the glow, in metres on a small jet. */
  wide: number;
}

/** What the lights depend on. */
export interface Flying {
  ground: boolean;
  /** Metres a second. */
  speed?: number;
  /** Metres above the land. */
  above: number;
}

const RAD = Math.PI / 180;
/** 1 inside this many degrees, 0 when 12 degrees further. */
const within = (degrees: number, limit: number): number => Math.min(1, Math.max(0, (limit + 12 - degrees) / 12));

/** Two short white flashes each second and a half, as in the window seat. */
export function strobe(ms: number, offset = 0): number {
  const beat = (ms + offset) % 1500;
  return beat < 60 || (beat > 150 && beat < 210) ? 1 : 0;
}

/** A red pulse that swells and fades, each 1.2 seconds. */
export function beacon(ms: number, offset = 0): number {
  const beat = (ms + offset) % 1200;
  return beat < 260 ? Math.sin((beat / 260) * Math.PI) : 0;
}

/** Each aircraft flashes in its own time, always the same one. */
export function offsetOf(hex: string): number {
  let n = 0;
  for (const c of hex) n = (n * 31 + c.charCodeAt(0)) % 6000;
  return n;
}

/**
 * The lights that shine towards an eye.
 * @param eye Arrow from the aircraft to the eye, on the aircraft's own axes: right, ahead, up.
 * @param mine The aircraft being followed. Its side lights stay on from every side. On a real one
 *   they cannot be seen from straight behind.
 * @param calm For people who ask for less motion: no flashes, and the beacons glow steadily.
 */
export function planeLights(kind: Kind, f: Flying, eye: Vec, ms: number, mine = false, calm = false): PlaneLight[] {
  const p = PLACES[kind];
  const mirror = (v: Vec): Vec => [-v[0], v[1], v[2]];
  const out: PlaneLight[] = [];
  const put = (name: PlaneLight["name"], place: Vec, colour: RGB, bright: number, wide: number) => {
    if (bright > 0.01) out.push({ name, place, colour, bright, wide });
  };

  // Degrees around from the nose, positive to the right. Each side light shines from straight
  // ahead to 110 degrees on its own side. The tail light covers the other 140 degrees.
  const round = Math.atan2(eye[0], eye[1]) / RAD;
  const side = (s: 1 | -1) => (round * s >= 0 ? within(round * s, 110) : within(-round * s, 0));
  const least = mine ? 0.9 : 0;
  put("left", mirror(p.tip), RED, Math.max(least, side(-1)), 6.5);
  put("right", p.tip, GREEN, Math.max(least, side(1)), 6.5);
  put("tail", p.tail, WHITE, Math.max(mine ? 0.7 : 0, within(180 - Math.abs(round), 70)), 5);

  // Beacons mean that the engines run. White flashes belong to the sky and the runway.
  const moving = !f.ground || (f.speed ?? 0) > 1;
  const quick = !f.ground || (f.speed ?? 0) > 30;
  if (moving) {
    const pulse = calm ? 0.35 : beacon(ms);
    put("beacon", p.top, RED, pulse, 7);
    put("beacon", p.belly, RED, pulse, 7);
  }
  if (quick && !calm) {
    put("strobe", mirror(p.tip), WHITE, strobe(ms), 11);
    put("strobe", p.tip, WHITE, strobe(ms), 11);
  }
  // Landing lights are on below 10,000 feet, and point ahead.
  if (quick && f.above < 3048) {
    const off = Math.acos(Math.min(1, Math.max(-1, eye[1]))) / RAD;
    const beam = Math.max(0, 1 - off / 50) ** 2;
    put("landing", mirror(p.root), WHITE, beam, 13);
    put("landing", p.root, WHITE, beam, 13);
  }
  return out;
}


/** A soft round glow with a bright middle, to be tinted. */
export function glowPicture(size = 64): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d")!;
  const r = size / 2;
  const fade = g.createRadialGradient(r, r, 0, r, r, r);
  for (let i = 0; i <= 12; i++) {
    const x = i / 12;
    fade.addColorStop(x, `rgba(255,255,255,${(0.62 * Math.exp(-((x / 0.17) ** 4)) + 0.38 * (1 - x) ** 2.2).toFixed(4)})`);
  }
  g.fillStyle = fade;
  g.fillRect(0, 0, size, size);
  return canvas;
}
