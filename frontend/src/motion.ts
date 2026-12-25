/** Where an aircraft is right now, estimated from its last report. Same maths as backend geo.py. */

const R = 6_371_008.8;
const RAD = Math.PI / 180;

/** Stop guessing after this. The aircraft then holds its place and fades. Tune with real data. */
export const MAX_GUESS_S = 120;
/** A taxiing aircraft turns at every corner, so carrying it straight on puts it in the grass. */
const TAXI_GUESS_S = 8;
/** Faster than this on the ground it is on a runway, which is straight. In metres a second. */
const ROLLING = 25;
const ROLL_GUESS_S = 20;

/** Time constant for closing the gap between the old guess and a new report. */
const EASE_S = 1.2;
/** Used only until the server has measured real errors. Always shown as assumed. */
const ASSUMED_ERROR = 0.15;

/** What the aircraft was doing at its last report. Decided by the server (accuracy.py). */
export type Situation = "cruise" | "changing" | "busy";
/** For each kind of flight: [age in seconds, ring size in metres]. */
export type Rings = Partial<Record<Situation | "all", [number, number][]>>;

export interface Report {
  hex: string;
  t: number;
  seen: number;
  lat: number;
  lon: number;
  callsign?: string;
  reg?: string;
  type?: string;
  ground: boolean;
  alt?: number;
  alt_src?: "geo" | "baro";
  speed?: number;
  track?: number;
  vrate?: number;
  /** Tilt in degrees. Right wing down is positive. */
  bank?: number;
  /** Height in metres and heading that the crew has set on the autopilot. */
  set_alt?: number;
  set_heading?: number;
  nic?: number;
  situation: Situation;
  /**
   * Correction from the trained model, if there is one. Each point is: age in seconds, metres
   * to shift along the track, metres to the right, ring size in metres.
   */
  path?: [number, number, number, number][];
  /** Where this callsign usually flies, stop by stop. Check it with tripNow before showing it. */
  route?: import("./trip").Stop[];
  /** Plain observations, such as a holding pattern. */
  notes?: string[];
}

export interface Place {
  lat: number;
  lon: number;
  alt: number;
}

export function move(lat: number, lon: number, bearing: number, dist: number): [number, number] {
  const d = dist / R;
  const b = bearing * RAD;
  const p = lat * RAD;
  const p2 = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b));
  const lam2 =
    lon * RAD +
    Math.atan2(
      Math.sin(b) * Math.sin(d) * Math.cos(p),
      Math.cos(d) - Math.sin(p) * Math.sin(p2),
    );
  return [p2 / RAD, ((lam2 / RAD + 540) % 360) - 180];
}

/** The model's shift and ring at this age. Same maths as follow() in backend forecast.py. */
export function correction(path: NonNullable<Report["path"]>, dt: number): [number, number, number] {
  let [a0, x0, y0, r0] = [0, 0, 0, path[0][3]];
  for (const [a1, x1, y1, r1] of path) {
    if (dt <= a1) {
      const k = (dt - a0) / (a1 - a0);
      return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k, r0 + (r1 - r0) * k];
    }
    [a0, x0, y0, r0] = [a1, x1, y1, r1];
  }
  return [x0, y0, r0];
}

/** A descent is only guessed this far. Longer, and a plane we lost far from the runway would sink into the town below. */
const SINK_GUESS_S = 45;

export function predict(r: Report, now: number): Place {
  const limit = !r.ground ? MAX_GUESS_S : (r.speed ?? 0) > ROLLING ? ROLL_GUESS_S : TAXI_GUESS_S;
  const dt = Math.min(Math.max(0, now - r.t), limit);
  let { lat, lon } = r;
  if (r.speed !== undefined && r.track !== undefined) {
    const [along, right] = r.path ? correction(r.path, dt) : [0, 0];
    [lat, lon] = move(lat, lon, r.track, r.speed * dt + along);
    if (right) [lat, lon] = move(lat, lon, r.track + 90, right);
  }
  const climb = r.vrate ?? 0;
  return { lat, lon, alt: Math.max(0, (r.alt ?? 0) + climb * (climb < 0 ? Math.min(dt, SINK_GUESS_S) : dt)) };
}

/** Smallest signed turn from a to b, in degrees. */
export function turnBetween(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

/** An aircraft on screen. New reports pull it in smoothly, so it never jumps. */
export class Mover {
  report: Report;
  trail: [number, number, number][];
  private gap = { lat: 0, lon: 0, alt: 0, track: 0, at: 0 };

  constructor(report: Report, trail: [number, number, number][] = []) {
    this.report = report;
    this.trail = trail;
  }

  private ease(now: number): number {
    return Math.exp(-Math.max(0, now - this.gap.at) / EASE_S);
  }

  place(now: number): Place {
    const p = predict(this.report, now);
    const k = this.ease(now);
    if (k < 0.001) return p;
    return {
      lat: p.lat + this.gap.lat * k,
      lon: p.lon + this.gap.lon * k,
      alt: Math.max(0, p.alt + this.gap.alt * k),
    };
  }

  heading(now: number): number {
    return (this.report.track ?? 0) + this.gap.track * this.ease(now);
  }

  update(next: Report, now: number, maxTrail: number): void {
    if (next.t <= this.report.t) return;
    const shown = this.place(now);
    const track = this.heading(now);
    this.report = next;
    const p = predict(next, now);
    this.gap = {
      lat: shown.lat - p.lat,
      lon: shown.lon - p.lon,
      alt: shown.alt - p.alt,
      track: turnBetween(next.track ?? 0, track),
      at: now,
    };
    this.trail.push([next.lon, next.lat, next.alt ?? 0]);
    if (this.trail.length > maxTrail) this.trail.splice(0, this.trail.length - maxTrail);
  }
}

/** 1 while we trust the guess, falling to 0.25 as the report gets old. */
export function freshness(age: number, expire: number): number {
  if (age <= MAX_GUESS_S) return 1;
  return Math.max(0.25, 1 - (0.75 * (age - MAX_GUESS_S)) / (expire - MAX_GUESS_S));
}

/**
 * Distance that 9 in 10 past guesses of this age and kind of flight stayed within.
 * Before enough guesses are measured, returns an assumption and says so.
 * Same maths as ring() in backend accuracy.py.
 */
export function errorRadius(
  age: number,
  speed: number | undefined,
  rings: Rings,
  situation: Situation,
  path?: Report["path"],
): { metres: number; measured: boolean } {
  const v = speed ?? 0;
  const guessed = Math.min(Math.max(age, 0), MAX_GUESS_S);
  // After we stop guessing, the aircraft flies on while our marker stands still.
  const drift = v * Math.max(0, age - MAX_GUESS_S);
  if (path) return { metres: correction(path, guessed)[2] + drift, measured: true };
  const points = rings[situation] ?? rings.all ?? [];
  const last = points.at(-1);
  if (!last) return { metres: v * guessed * ASSUMED_ERROR + drift, measured: false };
  if (guessed <= points[0][0]) return { metres: points[0][1] + drift, measured: true };
  for (let i = 1; i < points.length; i++) {
    const [a0, m0] = points[i - 1];
    const [a1, m1] = points[i];
    if (guessed <= a1) {
      return { metres: m0 + ((m1 - m0) * (guessed - a0)) / (a1 - a0) + drift, measured: true };
    }
  }
  return { metres: (last[1] * guessed) / last[0] + drift, measured: true };
}
