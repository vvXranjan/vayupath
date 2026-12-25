/** One chart, printed for day and for night. In between, it is dusk. */

import type maplibregl from "maplibre-gl";

export type RGB = readonly [number, number, number];
export type LightMode = "auto" | "day" | "night";

/** Land, sea and relief pass through dusk colours. A straight blend of day and night is grey. */
const GROUND: [layer: string, property: string, day: string, dusk: string, night: string][] = [
  ["land", "background-color", "#edf1e6", "#5c5682", "#1a2142"],
  ["wood", "fill-color", "#d5e2c8", "#575480", "#1c2746"],
  ["ice", "fill-color", "#fbfdfd", "#a592b4", "#39466b"],
  ["shade", "hillshade-shadow-color", "#7b6b4c", "#272350", "#060a18"],
  ["shade", "hillshade-highlight-color", "#ffffff", "#e3a79c", "#5a6795"],
  ["shade", "hillshade-accent-color", "#a8976f", "#5d4672", "#0d1330"],
  ["water", "fill-color", "#bcd5e1", "#36407a", "#0b1126"],
  ["river", "line-color", "#a3c5d6", "#454f8c", "#202e58"],
  ["road", "line-color", "#b9b59f", "#79709a", "#414b72"],
];
/** Names and runways switch at once, like the aircraft. Half-way they would be unreadable. */
const MARKS: [layer: string, property: string, day: string, night: string][] = [
  ["runway", "line-color", "#1b2a4e", "#a9bdeb"],
  ["sea-names", "text-color", "#4a7189", "#7f98cb"],
  ["towns", "text-color", "#5b647a", "#b6c1de"],
  ["towns", "text-halo-color", "#edf1e6", "#1a1f45"],
  ["cities", "text-color", "#1b2a4e", "#eaf0ff"],
  ["cities", "text-halo-color", "#edf1e6", "#1a1f45"],
  ["airports", "text-color", "#8f1358", "#ff9ccb"],
  ["airports", "text-halo-color", "#edf1e6", "#1a1f45"],
];
/**
 * On land of middling brightness neither dark nor light marks can be read. So the light never
 * rests there: it steps over the gap, and the marks change colour at the same moment.
 */
const GAP = [0.25, 0.5] as const;
const SWITCH = 0.375;
export function settle(dark: number): number {
  const rounded = Math.round(dark * 40) / 40;
  return rounded <= GAP[0] || rounded >= GAP[1] ? rounded : isDark(rounded) ? GAP[1] : GAP[0];
}
/** Darker than this, everything drawn on the map uses its light version. */
export const isDark = (night: number): boolean => night >= SWITCH;

export function mix(a: RGB, b: RGB, k: number): RGB {
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

const rgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as RGB;
const css = (c: RGB) => `rgb(${c.join(",")})`;

/** Colours of things that fly. */
export interface Palette {
  ink: RGB;
  picked: RGB;
  odd: RGB;
  parked: RGB;
  low: RGB;
  mid: RGB;
  high: RGB;
}
const DAY: Palette = {
  ink: [27, 42, 78], picked: [176, 24, 106], odd: [178, 92, 0], parked: [104, 112, 130],
  low: [10, 100, 80], mid: [28, 92, 158], high: [44, 32, 104],
};
const NIGHT: Palette = {
  ink: [200, 214, 250], picked: [255, 92, 170], odd: [255, 176, 64], parked: [124, 136, 170],
  low: [44, 176, 140], mid: [92, 172, 255], high: [186, 172, 255],
};

export function palette(night: number): Palette {
  return isDark(night) ? NIGHT : DAY;
}

/** Day at 0, dusk at a half, night at 1. */
export function through(day: string, dusk: string, night: string, k: number): RGB {
  return k < 0.5 ? mix(rgb(day), rgb(dusk), k * 2) : mix(rgb(dusk), rgb(night), k * 2 - 1);
}

/** Height in metres to a colour. Low is green, cruising height is deep blue, or lavender at night. */
export function heightColour(p: Palette, alt: number | undefined): RGB {
  if (alt === undefined) return p.ink;
  const k = Math.min(1, Math.max(0, alt / 12_000));
  return k < 0.5 ? mix(p.low, p.mid, k * 2) : mix(p.mid, p.high, k * 2 - 1);
}

/** Chart layers that the satellite picture already shows. */
const COVERED: [layer: string, property: string, normal: number][] = [
  ["wood", "fill-opacity", 0.6], ["ice", "fill-opacity", 1], ["water", "fill-opacity", 1],
  ["river", "line-opacity", 1], ["road", "line-opacity", 1], ["runway", "line-opacity", 0.65],
];

/** Paint the map for this much darkness, as a chart or over satellite pictures. */
export function paintMap(map: maplibregl.Map, night: number, photo = false): void {
  const set = (layer: string, property: string, value: unknown) => {
    if (map.getLayer(layer)) map.setPaintProperty(layer, property as never, value as never);
  };
  for (const [layer, property, day, dusk, dark] of GROUND) set(layer, property, css(through(day, dusk, dark, night)));
  // Until the pictures arrive, or if they never do, plain dark land keeps the names readable.
  if (photo) set("land", "background-color", css(mix(rgb("#46543f"), rgb("#141a30"), night)));
  for (const [layer, property, day, dark] of MARKS) set(layer, property, photo || isDark(night) ? dark : day);
  for (const [layer, property, normal] of COVERED) set(layer, property, photo ? 0 : normal);
  set("shade", "hillshade-exaggeration", photo ? 0.18 : 0.45);
  map.setLayoutProperty("photo", "visibility", photo ? "visible" : "none");
  if (photo) {
    set("photo", "raster-brightness-max", 1 - 0.8 * night);
    set("photo", "raster-saturation", 0.12 - 0.5 * night);
    set("photo", "raster-contrast", 0.08);
  }
  // City lights are only downloaded once it is dark enough to see them.
  const on = night > 0.25;
  map.setLayoutProperty("lights", "visibility", on ? "visible" : "none");
  if (on) {
    const strength = ((night - 0.25) / 0.75) * 0.95;
    set("lights", "raster-opacity", [
      "interpolate", ["linear"], ["zoom"], 7, strength, 11, strength * (photo ? 0.75 : 0.3),
    ]);
  }
  const sky = css(through(photo ? "#3f7fbe" : "#8fb6cf", "#4d5290", "#070b1c", night));
  const haze = css(through(photo ? "#cfe0ea" : "#dbe8ec", "#e8a58c", "#1d2750", night));
  // The map leaves a hairline gap between land and sky. This shows through it.
  map.getContainer().style.background = haze;
  map.setSky({
    "sky-color": sky, "horizon-color": haze, "fog-color": haze,
    "sky-horizon-blend": photo ? 0.75 : 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": photo ? 0.55 : 0.8,
  });
}
