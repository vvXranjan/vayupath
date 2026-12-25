/** Which way things point, in 3D. World arrows are [east, north, up]. */

export type Vec = readonly [number, number, number];
/** An aircraft's own axes, seen from the world: right wing, nose, top. */
export type Axes = readonly [Vec, Vec, Vec];

const RAD = Math.PI / 180;

export const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
export const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const size = (a: Vec): number => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec): Vec => scale(a, 1 / (size(a) || 1));

/** An arrow from a compass direction and an angle above the horizon, in degrees. */
export function arrow(bearing: number, up: number): Vec {
  const c = Math.cos(up * RAD);
  return [Math.sin(bearing * RAD) * c, Math.cos(bearing * RAD) * c, Math.sin(up * RAD)];
}

/** Heading, climb angle and bank, in degrees. Right wing down is positive. */
export function axes(heading: number, climb: number, bank: number): Axes {
  const nose = arrow(heading, climb);
  const flat = arrow(heading + 90, 0);
  const top = cross(flat, nose);
  const [c, s] = [Math.cos(bank * RAD), Math.sin(bank * RAD)];
  return [
    add(scale(flat, c), scale(top, -s)),
    nose,
    add(scale(top, c), scale(flat, s)),
  ];
}

/** From the aircraft's own axes to the world. */
export const toWorld = (a: Axes, v: Vec): Vec =>
  add(add(scale(a[0], v[0]), scale(a[1], v[1])), scale(a[2], v[2]));
/** From the world to the aircraft's own axes. */
export const toBody = (a: Axes, v: Vec): Vec => [dot(a[0], v), dot(a[1], v), dot(a[2], v)];

/** How far a camera with this up arrow leans to the right, compared with a level one. */
export function lean(forward: Vec, up: Vec): number {
  const right = cross(forward, [0, 0, 1]);
  if (size(right) < 1e-6) return 0;
  const r = unit(right);
  return Math.atan2(dot(up, r), dot(up, cross(r, forward))) / RAD;
}

/** Turn arrow a towards arrow b. 0 gives a, 1 gives b. */
export function turn(a: Vec, b: Vec, k: number): Vec {
  const angle = Math.acos(Math.min(1, Math.max(-1, dot(a, b))));
  if (angle < 1e-4) return b;
  if (angle > Math.PI - 1e-3) return unit(add(scale(a, 1 - k), add(scale(b, k), [0, 0, 0.01])));
  const s = Math.sin(angle);
  return add(scale(a, Math.sin((1 - k) * angle) / s), scale(b, Math.sin(k * angle) / s));
}

/** The climb angle and the bank to draw. A bank reported a while ago fades to level. */
export function pose(
  r: { t: number; speed?: number; vrate?: number; bank?: number; ground: boolean }, now: number,
): { climb: number; bank: number } {
  if (r.ground) return { climb: 0, bank: 0 };
  const climb = r.speed && r.speed > 20 ? Math.atan2(r.vrate ?? 0, r.speed) / RAD : 0;
  const age = Math.max(0, now - r.t);
  const trust = Math.min(1, Math.max(0, (75 - age) / 45));
  return { climb: Math.max(-20, Math.min(20, climb)), bank: Math.max(-60, Math.min(60, (r.bank ?? 0) * trust)) };
}
