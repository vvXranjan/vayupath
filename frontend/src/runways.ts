/** The white paint on runways: stripes, numbers and aiming blocks, laid out from the runway's own line. */

import type { Feature, FeatureCollection, Polygon, Position } from "geojson";

export interface Line {
  ref: string;
  points: Position[];
}
/** One end of a runway: where it starts, which way it runs, and what is painted there. */
export interface End {
  name: string;
  from: Position;
  /** One metre along the runway and one metre to the right, in degrees. */
  along: Position;
  right: Position;
  /** Length of the whole runway in metres. */
  long: number;
}

const RAD = Math.PI / 180;
const DEG = 111_320;

/** Strokes of each sign on a grid 2 wide and 4 high, as [x0, y0, x1, y1]. */
const [A, B, C, D, E, F, G] = [[0, 4, 2, 4], [2, 2, 2, 4], [2, 0, 2, 2], [0, 0, 2, 0], [0, 0, 0, 2], [0, 2, 0, 4], [0, 2, 2, 2]];
const SIGNS: Record<string, number[][]> = {
  0: [A, B, C, D, E, F], 1: [[1, 0, 1, 4]], 2: [A, B, G, E, D], 3: [A, B, G, C, D], 4: [F, G, B, C], 5: [A, F, G, C, D],
  6: [A, F, G, E, C, D], 7: [A, B, C], 8: [A, B, C, D, E, F, G], 9: [A, B, C, D, F, G],
  L: [F, E, D], C: [A, F, E, D], R: [E, F, A, B, G, [0.7, 2, 2, 0]],
};

const metres = (a: Position, b: Position): number =>
  Math.hypot((b[0] - a[0]) * DEG * Math.cos(a[1] * RAD), (b[1] - a[1]) * DEG);

/** Both ends of every runway. A runway arrives in pieces, one per map tile, so join them first. */
export function ends(lines: Line[]): End[] {
  const groups: Line[] = [];
  for (const l of lines) {
    if (!/^\d{2}[LCR]?\/\d{2}[LCR]?$/.test(l.ref) || l.points.length < 2) continue;
    // The same name at another airport is another runway.
    const g = groups.find((o) => o.ref === l.ref && metres(o.points[0], l.points[0]) < 6000);
    if (g) g.points.push(...l.points);
    else groups.push({ ref: l.ref, points: [...l.points] });
  }
  return groups.flatMap(({ ref, points }) => {
    const farthest = (p: Position) => points.reduce((a, b) => (metres(p, b) > metres(p, a) ? b : a));
    const a = farthest(points[0]);
    const b = farthest(a);
    const long = metres(a, b);
    if (long < 600) return [];
    const east = DEG * Math.cos(a[1] * RAD);
    const [x, y] = [((b[0] - a[0]) * east) / long, ((b[1] - a[1]) * DEG) / long];
    // A number is the heading you land on, in tens of degrees.
    const heading = ((Math.atan2(x, y) / RAD) + 360) % 360;
    const off = (n: string) => Math.abs(((Number(n.slice(0, 2)) * 10 - heading + 540) % 360) - 180);
    const [m, n] = ref.split("/");
    const [atA, atB] = off(m) <= off(n) ? [m, n] : [n, m];
    const end = (name: string, from: Position, s: 1 | -1): End => ({
      name, from, long, along: [(s * x) / east, (s * y) / DEG], right: [(s * y) / east, (-s * x) / DEG],
    });
    return [end(atA, a, 1), end(atB, b, -1)];
  });
}

export function paint(lines: Line[]): FeatureCollection<Polygon> {
  const features: Feature<Polygon>[] = [];
  for (const e of ends(lines)) {
    const at = (along: number, right: number): Position => [
      e.from[0] + e.along[0] * along + e.right[0] * right, e.from[1] + e.along[1] * along + e.right[1] * right,
    ];
    const shape = (corners: [number, number][], kind = "white") => {
      const ring = corners.map(([a, r]) => at(a, r));
      features.push({ type: "Feature", properties: { kind }, geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] } });
    };
    const block = (a0: number, a1: number, r0: number, r1: number) => shape([[a0, r0], [a1, r0], [a1, r1], [a0, r1]]);
    const letter = e.name.slice(2);
    // The centre line stops for the stripes and the number. This covers it with plain tarmac.
    const clear = letter ? 104 : 80;
    shape([[0, -1.4], [clear, -1.4], [clear, 1.4], [0, 1.4]], "bare");
    for (const s of [-1, 1]) {
      for (let i = 0; i < 6; i++) block(6, 36, s * (2.7 + i * 3.35), s * (4.5 + i * 3.35));
      block(300, 345, s * 7, s * 13);
      for (const [far, bars] of [[150, 3], [450, 2], [600, 1]]) {
        for (let i = 0; i < bars; i++) block(far, far + 22.5, s * (8 + i * 3.3), s * (9.8 + i * 3.3));
      }
    }
    // The letter comes first and the number after it, both upright for a landing pilot.
    // Signs are drawn tall, because a pilot sees them at a low angle.
    const [size, tall, thick] = [3.1, 5.2, 1.6];
    const write = (text: string, along: number) => {
      const wide = 2 * size + 2.6;
      [...text].forEach((sign, i) => {
        const left = (i - (text.length - 1) / 2) * wide - size;
        for (const [x0, y0, x1, y1] of SIGNS[sign] ?? []) {
          const [dx, dy] = [(x1 - x0) * size, (y1 - y0) * tall];
          const long = Math.hypot(dx, dy);
          const [ux, uy] = [dx / long, dy / long];
          const [t, u] = [thick / 2, thick / 2];
          const p = (x: number, y: number, a: number, b: number): [number, number] =>
            [along + y * tall + a * uy + b * ux, left + x * size + a * ux - b * uy];
          shape([p(x0, y0, -t, u), p(x1, y1, t, u), p(x1, y1, t, -u), p(x0, y0, -t, -u)]);
        }
      });
    };
    if (letter) write(letter, 48);
    write(e.name.slice(0, 2), letter ? 78 : 50);
  }
  return { type: "FeatureCollection", features };
}
