/** One chart, printed for day and for night. In between, it is dusk. */

import type maplibregl from "maplibre-gl";
import { AIRFIELD_FILLS, AIRFIELD_MARKS } from "./airfield";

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
  ["sea-names", "text-color", "#4a7189", "#7f98cb"],
  ["towns", "text-color", "#5b647a", "#b6c1de"],
  ["towns", "text-halo-color", "#edf1e6", "#1a1f45"],
  ["cities", "text-color", "#1b2a4e", "#eaf0ff"],
  ["cities", "text-halo-color", "#edf1e6", "#1a1f45"],
  ["airports", "text-color", "#8f1358", "#ff9ccb"],
  ["airports", "text-halo-color", "#edf1e6", "#1a1f45"],
  ["tower-name", "text-color", "#8f1358", "#ff9ccb"],
  ["tower-name", "text-halo-color", "#edf1e6", "#1a1f45"],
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
  ["river", "line-opacity", 1], ["road", "line-opacity", 1],
];

/** Drawn ground for a view from a few metres up. There, one dot of a picture is 10 metres wide. */
const LOW: [layer: string, property: string, colour: string][] = [
  ["land", "background-color", "#9aad7d"], ["wood", "fill-color", "#86a069"], ["water", "fill-color", "#86aabf"],
  ["river", "line-color", "#86aabf"], ["road", "line-color", "#8f8f8a"],
  ["town", "fill-color", "#b3aa96"], ["farm", "fill-color", "#a8ac6c"], ["street", "line-color", "#9d9a92"],
];

/** The same after dark: nearly black, so that the lamps can be seen. */
const LOW_NIGHT: [layer: string, property: string, colour: string][] = [
  ["land", "background-color", "#0a0f1e"], ["wood", "fill-color", "#08111a"], ["water", "fill-color", "#04070f"], ["river", "line-color", "#04070f"],
  ["road", "line-color", "#2a2620"], ["field", "fill-color", "#0a121a"], ["apron", "fill-color", "#3b3128"], ["taxi-area", "fill-color", "#141a28"],
  ["taxiway", "line-color", "#141a28"], ["runway", "line-color", "#10141f"], ["runway-area", "fill-color", "#10141f"], ["town", "fill-color", "#10131f"], ["farm", "fill-color", "#0a1119"],
];

/** What the ground is for: a seat, the Follow camera, the open map, or close to the runway. */
export type Photo = false | "seat" | "follow" | "map" | "low";
const SHARP: Record<Exclude<Photo, false | "low">, string> = { seat: "photo", follow: "photo-near", map: "photo-map" };

/** Paint the map for this much darkness, as a chart or over satellite pictures. */
export function paintMap(map: maplibregl.Map, night: number, ground: Photo = false, detailed = false, early = false, air?: { sky: string; haze: string }): void {
  const low = ground === "low";
  const photo = low ? false : ground;
  const set = (layer: string, property: string, value: unknown) => {
    if (map.getLayer(layer)) map.setPaintProperty(layer, property as never, value as never);
  };
  const show = (layer: string, on: boolean) => {
    if (map.getLayer(layer)) map.setLayoutProperty(layer, "visibility", on ? "visible" : "none");
  };
  const dark = isDark(night);
  for (const [layer, property, day, dusk, late] of GROUND) set(layer, property, css(through(day, dusk, late, night)));
  // Until the pictures arrive, or if they never do, plain dark land keeps the names readable.
  if (photo) set("land", "background-color", css(mix(rgb("#46543f"), rgb("#141a30"), night)));
  for (const [layer, property, day, late] of MARKS) set(layer, property, photo || dark ? late : day);
  for (const [layer, property, day, late, near] of AIRFIELD_MARKS) set(layer, property, dark ? late : (low && near) || day);
  // Seen from above, runways that turn light at night stand out. Up close they are dark as ever.
  if (dark) set("runway", "line-color", ["interpolate", ["linear"], ["zoom"], 11, "#a9bdeb", 12.5, "#0c1127"]);
  set("runway-area", "fill-color", dark ? "#0c1127" : "#3f4756");
  set("runway-paint", "fill-color", ["match", ["get", "kind"], "bare", dark ? "#0c1127" : "#3f4756", "#ffffff"]);
  if (low) for (const [layer, property, colour] of dark ? LOW_NIGHT : LOW) set(layer, property, colour);
  for (const layer of ["town", "farm", "street"]) show(layer, low);
  // After dark: lamps along the streets, and windows with light in them
  for (const layer of ["lamps", "lamps-glow", "roofs"]) show(layer, dark && (low || (layer !== "roofs" && (ground === "seat" || ground === "follow"))));
  set("buildings", "fill-extrusion-pattern", low && dark ? "windows" : undefined);
  // Only sharp pictures show an airport well enough to do without the drawing.
  for (const [layer, property] of AIRFIELD_FILLS) set(layer, property, photo && detailed && !dark ? 0 : photo ? 0.9 : 1);
  // Over pictures the city is already there, so its blocks only rise once you are close.
  set("buildings", "fill-extrusion-opacity", photo
    ? ["interpolate", ["linear"], ["zoom"], 14, 0, 15, detailed ? 0.4 : 0.85] : 0.92);
  // From the ground a taxiway is seen end on, and its signs would stand in a queue.
  if (map.getLayer("taxi-name")) {
    map.setLayoutProperty("taxi-name", "symbol-spacing", low ? 1400 : 320);
    // Near signs are drawn larger, so they start smaller here.
    map.setLayoutProperty("taxi-name", "text-size", low ? 7.5 : 11.5);
    map.setLayoutProperty("taxi-name", "visibility", low && dark ? "none" : "visible");
  }
  // White paint does not shine by itself: at night the lamps show where the runway is.
  for (const layer of ["runway-edge", "runway-line"]) set(layer, "line-color", low && dark ? "#3d4358" : "#ffffff");
  // The lamps in the middle of a taxiway are green.
  set("taxi-line", "line-color", low && dark ? "#1f7a4d" : "#f0b429");
  if (low && dark) set("runway-paint", "fill-color", ["match", ["get", "kind"], "bare", "#10141f", "#4a5168"]);
  for (const [layer, property, normal] of COVERED) set(layer, property, photo ? 0 : normal);
  // Up close the height data shows buildings as odd bumps, so the shading fades out.
  const relief = photo ? 0.18 : 0.45;
  // While riding along it can hardly be seen, and it would double the hill data to load.
  show("shade", !ground || ground === "map");
  set("shade", "hillshade-exaggeration", ["interpolate", ["linear"], ["zoom"], 11.5, relief, 13.5, 0]);
  for (const layer of ["photo-far", "photo", "photo-map", "photo-near"]) {
    // The middle layer is the general one, so a finer one always has something under it.
    // On the way to an aircraft, sharp pictures would be asked for everywhere we pass.
    const on = !!photo && (layer === "photo-far"
      || (!early && (layer === SHARP[photo] || (layer === "photo" && photo === "follow"))));
    show(layer, on);
    if (!on) continue;
    set(layer, "raster-brightness-min", 0.1 * (1 - night));
    set(layer, "raster-brightness-max", 1 - 0.8 * night);
    set(layer, "raster-saturation", 0.1 - 0.48 * night);
    set(layer, "raster-contrast", 0.05);
  }
  // City lights are only downloaded once it is dark enough to see them.
  // Close to the ground they would be a white fog: one dot of them is 500 metres wide.
  const on = night > 0.25 && !low;
  show("lights", on);
  if (on) {
    // From a seat the lamps are drawn one by one in outside.ts. The picture is their glow.
    const strength = ((night - 0.25) / 0.75) * (ground === "seat" || ground === "follow" ? 0.5 : 0.95);
    set("lights", "raster-opacity", [
      "interpolate", ["linear"], ["zoom"], 7, strength, 11, strength * (photo ? 0.75 : 0.3),
    ]);
  }
  const sky = air?.sky ?? css(through(ground ? "#3f7fbe" : "#8fb6cf", "#4d5290", "#070b1c", night));
  const haze = air?.haze ?? css(through(ground ? "#cfe0ea" : "#dbe8ec", "#e8a58c", "#1d2750", night));
  // The map leaves a hairline gap between land and sky. This shows through it.
  map.getContainer().style.background = haze;
  map.setSky({
    "sky-color": sky, "horizon-color": haze, "fog-color": haze,
    "sky-horizon-blend": ground ? 0.75 : 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": ground ? 0.55 : 0.8,
  });
}
