/** The shadow of the night on the ground, in four steps from sunset to full darkness. */

import type { FeatureCollection, Polygon } from "geojson";
import { sunHeight } from "./sun";

const [WEST, EAST, SOUTH, NORTH] = [40, 126, -14, 52];
/** Height of the sun at sunset, and at the end of civil, nautical and astronomical twilight. */
export const DUSKS = [-0.8, -6, -12, -18];
const RAD = Math.PI / 180;

/** Where on Earth the sun is straight overhead. */
export function overhead(unix: number): { lat: number; lon: number } {
  // The sun's height at the pole is its latitude. Its height along the equator gives the longitude.
  const lat = sunHeight(90, 0, unix);
  const at = (lon: number) => Math.sin(sunHeight(0, lon, unix) * RAD);
  return { lat, lon: Math.atan2(at(90), at(0)) / RAD };
}

/** How far east or west of the sun, in degrees, it stands this high. Null: never at this latitude. */
export function reach(lat: number, sunLat: number, height: number): number | null {
  const cos = (Math.sin(height * RAD) - Math.sin(lat * RAD) * Math.sin(sunLat * RAD)) / (Math.cos(lat * RAD) * Math.cos(sunLat * RAD));
  return Math.abs(cos) > 1 ? null : Math.acos(cos) / RAD;
}

export function night(unix: number): FeatureCollection<Polygon> {
  const sun = overhead(unix);
  const features: FeatureCollection<Polygon>["features"] = [];
  DUSKS.forEach((height, step) => {
    for (const round of [-1, 0, 1]) {
      // West edge going north, then east edge coming back south.
      const [west, east]: [number, number][][] = [[], []];
      const close = () => {
        if (west.length > 1) features.push({ type: "Feature", properties: { step }, geometry: { type: "Polygon", coordinates: [[...west, ...[...east].reverse(), west[0]]] } });
        west.length = east.length = 0;
      };
      for (let lat = SOUTH; lat <= NORTH; lat += 2) {
        const away = reach(lat, sun.lat, height);
        const from = away === null ? Infinity : Math.max(WEST, sun.lon + away + round * 360);
        const to = away === null ? -Infinity : Math.min(EAST, sun.lon + 360 - away + round * 360);
        if (from >= to) close();
        else {
          west.push([from, lat]);
          east.push([to, lat]);
        }
      }
      close();
    }
  });
  return { type: "FeatureCollection", features };
}
