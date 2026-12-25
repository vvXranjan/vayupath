/** What the sky looks like at a real moment: its colours, the bright stars and the moon. */

import { sunHeight } from "./sun";

export type RGB3 = readonly [number, number, number];
export interface SkyColours {
  /** Straight up, and half-way up. */
  zenith: RGB3;
  middle: RGB3;
  /** Along the horizon, away from the sun and towards it. */
  away: RGB3;
  toward: RGB3;
  /** Tops and undersides of clouds. */
  lit: RGB3;
  shade: RGB3;
}

const RAD = Math.PI / 180;
const hex = (s: string): RGB3 => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as unknown as RGB3;
/** Painted by eye after photos from cockpits. First number: height of the sun in degrees. */
const STEPS: [number, ...string[]][] = [
  [-18, "#03050f", "#060b1c", "#0c1226", "#0e162c", "#1a2340", "#080c1a"],
  [-12, "#050a1f", "#0a1738", "#101c3c", "#1d3058", "#22305a", "#0b1122"],
  [-6, "#0b1f52", "#1d4c93", "#27416f", "#d9a77c", "#40598f", "#141f42"],
  [-3, "#143470", "#3a70b8", "#56608f", "#ffa45a", "#7a78a8", "#28325e"],
  [0, "#24508f", "#5f93cf", "#a58fb4", "#ffb35e", "#ffc7a2", "#6b6190"],
  [5, "#2e66b0", "#74a8dc", "#c7c6d4", "#ffdca6", "#ffe8d0", "#8c90b2"],
  [15, "#2b68b8", "#6fa9df", "#cadcea", "#ece8da", "#ffffff", "#a6b6cc"],
  [60, "#2763ba", "#68a5e0", "#c9deee", "#d3e4f0", "#ffffff", "#b2c1d4"],
];

export function skyColours(sun: number): SkyColours {
  const h = Math.min(60, Math.max(-18, sun));
  const i = Math.max(1, STEPS.findIndex(([at]) => at >= h));
  const [a, b] = [STEPS[i - 1], STEPS[i]];
  const k = (h - a[0]) / (b[0] - a[0]);
  const [zenith, middle, away, toward, lit, shade] = [1, 2, 3, 4, 5, 6].map((c) => {
    const [p, q] = [hex(a[c] as string), hex(b[c] as string)];
    return p.map((v, n) => v + (q[n] - v) * k) as unknown as RGB3;
  });
  return { zenith, middle, away, toward, lit, shade };
}

/** Right ascension in hours, declination in degrees, magnitude (smaller is brighter). */
export const STARS: [name: string, ra: number, dec: number, mag: number][] = [
  ["Sirius", 6.752, -16.72, -1.46], ["Canopus", 6.399, -52.7, -0.74], ["Arcturus", 14.261, 19.18, -0.05], ["Rigil Kentaurus", 14.66, -60.83, -0.27],
  ["Vega", 18.616, 38.78, 0.03], ["Capella", 5.278, 46.0, 0.08], ["Rigel", 5.242, -8.2, 0.13], ["Procyon", 7.655, 5.22, 0.34],
  ["Achernar", 1.629, -57.24, 0.46], ["Betelgeuse", 5.919, 7.41, 0.5], ["Hadar", 14.064, -60.37, 0.61], ["Altair", 19.846, 8.87, 0.76],
  ["Acrux", 12.443, -63.1, 0.76], ["Aldebaran", 4.599, 16.51, 0.86], ["Antares", 16.49, -26.43, 0.96], ["Spica", 13.42, -11.16, 0.97],
  ["Pollux", 7.755, 28.03, 1.14], ["Fomalhaut", 22.961, -29.62, 1.16], ["Deneb", 20.69, 45.28, 1.25], ["Mimosa", 12.795, -59.69, 1.25],
  ["Regulus", 10.14, 11.97, 1.39], ["Adhara", 6.977, -28.97, 1.5], ["Castor", 7.577, 31.89, 1.58], ["Shaula", 17.56, -37.1, 1.62],
  ["Gacrux", 12.519, -57.11, 1.64], ["Bellatrix", 5.419, 6.35, 1.64], ["Elnath", 5.438, 28.61, 1.65], ["Alnilam", 5.604, -1.2, 1.69],
  ["Alnair", 22.137, -46.96, 1.74], ["Alnitak", 5.679, -1.94, 1.77], ["Alioth", 12.9, 55.96, 1.77], ["Dubhe", 11.062, 61.75, 1.79],
  ["Mirfak", 3.405, 49.86, 1.79], ["Wezen", 7.14, -26.39, 1.84], ["Kaus Australis", 18.403, -34.38, 1.85], ["Avior", 8.375, -59.51, 1.86],
  ["Alkaid", 13.792, 49.31, 1.86], ["Menkalinan", 5.992, 44.95, 1.9], ["Alhena", 6.629, 16.4, 1.93], ["Polaris", 2.53, 89.26, 1.98],
  ["Alphard", 9.46, -8.66, 1.98], ["Hamal", 2.12, 23.46, 2.0], ["Mizar", 13.399, 54.93, 2.04], ["Nunki", 18.921, -26.3, 2.05],
  ["Mirach", 1.162, 35.62, 2.05], ["Alpheratz", 0.14, 29.09, 2.06], ["Saiph", 5.796, -9.67, 2.09], ["Algol", 3.136, 40.96, 2.1],
  ["Denebola", 11.818, 14.57, 2.11], ["Mintaka", 5.533, -0.3, 2.23], ["Schedar", 0.675, 56.54, 2.24], ["Caph", 0.153, 59.15, 2.28],
  ["Merak", 11.031, 56.38, 2.37], ["Phecda", 11.897, 53.69, 2.44], ["Gamma Cassiopeiae", 0.945, 60.72, 2.47], ["Ruchbah", 1.43, 60.24, 2.68],
  ["Alcyone", 3.791, 24.11, 2.87], ["Megrez", 12.257, 57.03, 3.3],
];

const days = (unix: number) => unix / 86400 + 2440587.5 - 2451545;

/** Which way something in the sky is, seen from this place: east, north, up. */
export function arrowTo(ra: number, dec: number, lat: number, lon: number, unix: number): RGB3 {
  const turned = (280.46061837 + 360.98564736629 * days(unix) + lon - ra * 15) * RAD;
  const [p, d] = [lat * RAD, dec * RAD];
  return [
    -Math.cos(d) * Math.sin(turned),
    Math.sin(d) * Math.cos(p) - Math.cos(d) * Math.sin(p) * Math.cos(turned),
    Math.sin(d) * Math.sin(p) + Math.cos(d) * Math.cos(p) * Math.cos(turned),
  ];
}

/** Where the moon is among the stars. Good to about half a degree, its own width. */
export function moonAt(unix: number): { ra: number; dec: number } {
  const t = days(unix);
  const L = 218.316 + 13.176396 * t;
  const M = (134.963 + 13.064993 * t) * RAD;
  const F = (93.272 + 13.22935 * t) * RAD;
  const D = (297.85 + 12.190749 * t) * RAD;
  const lon = (L + 6.289 * Math.sin(M) + 1.274 * Math.sin(2 * D - M) + 0.658 * Math.sin(2 * D)) * RAD;
  const lat = 5.128 * Math.sin(F) * RAD;
  const e = 23.44 * RAD;
  const y = Math.sin(lon) * Math.cos(e) - Math.tan(lat) * Math.sin(e);
  return {
    ra: ((Math.atan2(y, Math.cos(lon)) / RAD + 360) % 360) / 15,
    dec: Math.asin(Math.sin(lat) * Math.cos(e) + Math.cos(lat) * Math.sin(e) * Math.sin(lon)) / RAD,
  };
}

export type Part = "Night" | "Dawn" | "Morning" | "Afternoon" | "Evening" | "Dusk";
/** The word for this time of day here, from the real sun and not from the clock. */
export function partOfDay(lat: number, lon: number, unix: number): Part {
  const now = sunHeight(lat, lon, unix);
  const rising = sunHeight(lat, lon, unix + 300) > now;
  if (now < -12) return "Night";
  if (now < -0.8) return rising ? "Dawn" : "Dusk";
  if (rising) return "Morning";
  return now > 18 ? "Afternoon" : "Evening";
}
