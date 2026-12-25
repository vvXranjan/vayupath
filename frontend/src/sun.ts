/** Where the sun is, and how dark that makes the map. */

const RAD = Math.PI / 180;

/** Height of the sun above the horizon in degrees. Good to a fraction of a degree. */
export function sunHeight(lat: number, lon: number, unix: number): number {
  const d = unix / 86400 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * RAD;
  const q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const dec = Math.asin(Math.sin(e) * Math.sin(l));
  const sidereal = (280.46061837 + 360.98564736629 * d + lon) * RAD;
  const p = lat * RAD;
  return (
    Math.asin(
      Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(sidereal - ra),
    ) / RAD
  );
}

/** 0 in daylight, 1 at night, sliding between them through twilight. */
export function darkness(height: number): number {
  const x = Math.min(1, Math.max(0, (3 - height) / 13));
  return x * x * (3 - 2 * x);
}

/** Which way the sun is: east, north and up parts of an arrow of length 1. */
export function sunArrow(lat: number, lon: number, unix: number): [number, number, number] {
  // The sun is overhead somewhere. Its height at three points of the sky gives the arrow.
  const up = Math.sin(sunHeight(lat, lon, unix) * RAD);
  const north = Math.sin(sunHeight(lat + 90, lon, unix) * RAD);
  const east = Math.sin(sunHeight(0, lon + 90, unix) * RAD);
  return [east, north, up];
}
