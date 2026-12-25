/** A day of flight paths, ready for the graphics card. */

export interface RoutesBody {
  aircraft: number;
  paths: number[][];
  /** Sample day, such as 2026-12-22 */
  day?: string;
  /** Hours of our own log that were used */
  hours?: number;
}

export interface RoutesData {
  aircraft: number;
  paths: number;
  /** Longitude, latitude, height in metres, one after another for every path. */
  points: Float32Array;
  /** Where each path starts, counted in points. */
  starts: Uint32Array;
}

export function unpack(body: RoutesBody): RoutesData {
  const good = body.paths.filter((p) => p.length >= 6 && p.length % 3 === 0);
  const starts = new Uint32Array(good.length + 1);
  good.forEach((p, i) => (starts[i + 1] = starts[i] + p.length / 3));
  const points = new Float32Array(starts[good.length] * 3);
  let at = 0;
  for (const p of good) {
    for (let i = 0; i < p.length; i += 3) {
      points[at++] = p[i] / 1000;
      points[at++] = p[i + 1] / 1000;
      points[at++] = p[i + 2] * 100;
    }
  }
  return { aircraft: body.aircraft, paths: good.length, points, starts };
}
