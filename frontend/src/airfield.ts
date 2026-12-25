/** Airports up close, from OpenStreetMap: aprons, taxiways, runways, gates and buildings. */

import type { LayerSpecification } from "maplibre-gl";

/** A width in real metres, for any zoom. Right for the middle of India, 8% off at its ends. */
export function metres(m: number, thinnest = 0): unknown {
  const px = (zoom: number) => (m * 512 * 2 ** zoom) / (40_075_017 * Math.cos((22 * Math.PI) / 180));
  // The zoom where the real width passes the thinnest line we draw
  const from = thinnest ? 22 - Math.log2(px(22) / thinnest) : 8;
  return ["interpolate", ["exponential", 2], ["zoom"], from, px(from), 22, px(22)];
}

const FROM = { source: "omt", "source-layer": "aeroway" } as const;
const area = (name: string) => ["all", ["==", ["get", "class"], name], ["==", ["geometry-type"], "Polygon"]];
const line = (name: string) => ["all", ["==", ["get", "class"], name], ["==", ["geometry-type"], "LineString"]];
const FONT = ["Noto Sans Bold"];

export const airfield = [
  // One even grass under the whole airport, or gaps in the map data show as pale boxes
  { id: "field", type: "fill", ...FROM, minzoom: 10, filter: area("aerodrome"), paint: { "fill-color": "#dfe8d0" } },
  { id: "apron", type: "fill", ...FROM, minzoom: 10, filter: area("apron"), paint: { "fill-color": "#cfd4da" } },
  { id: "taxi-area", type: "fill", ...FROM, minzoom: 11, filter: area("taxiway"), paint: { "fill-color": "#aeb5c0" } },
  {
    id: "taxiway", type: "line", ...FROM, minzoom: 11, filter: line("taxiway"),
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#aeb5c0", "line-width": metres(23) },
  },
  {
    id: "runway", type: "line", ...FROM, minzoom: 7, filter: line("runway"),
    // Far out a true width would vanish, so it never gets thinner than a pen line.
    paint: { "line-color": "#3f4756", "line-width": ["interpolate", ["exponential", 2], ["zoom"], 7, 1, 11.5, 2, 13, 6, 22, 3190] },
  },
  { id: "runway-area", type: "fill", ...FROM, minzoom: 12, filter: area("runway"), paint: { "fill-color": "#3f4756" } },
  {
    id: "taxi-line", type: "line", ...FROM, minzoom: 14.5, filter: line("taxiway"),
    layout: { "line-join": "round" },
    paint: { "line-color": "#f0b429", "line-width": metres(0.6, 1), "line-opacity": 0.9 },
  },
  {
    id: "runway-edge", type: "line", ...FROM, minzoom: 13, filter: line("runway"),
    paint: { "line-color": "#ffffff", "line-width": 1, "line-gap-width": metres(42), "line-opacity": 0.85 },
  },
  {
    id: "runway-line", type: "line", ...FROM, minzoom: 12.5, filter: line("runway"),
    // 30 metre dashes with 20 metre gaps, like the real paint
    paint: { "line-color": "#ffffff", "line-width": metres(1.2, 1), "line-dasharray": [12, 8] },
  },
  {
    id: "runway-paint", type: "fill", source: "paint", minzoom: 13.5,
    paint: { "fill-color": ["match", ["get", "kind"], "bare", "#3f4756", "#ffffff"], "fill-opacity": 0.92, "fill-antialias": true },
  },
  {
    id: "buildings", type: "fill-extrusion", source: "omt", "source-layer": "building", minzoom: 13,
    filter: ["!=", ["get", "hide_3d"], true],
    paint: {
      "fill-extrusion-color": "#f2ede3",
      "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 13, 0, 14, ["coalesce", ["get", "render_height"], 5]],
      "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
      "fill-extrusion-opacity": 0.92,
    },
  },
  {
    // Plain roofs after dark. The windows picture would lie on them too.
    id: "roofs", type: "fill-extrusion", source: "omt", "source-layer": "building", minzoom: 14,
    layout: { visibility: "none" }, filter: ["!=", ["get", "hide_3d"], true],
    paint: {
      "fill-extrusion-color": "#0f1424",
      "fill-extrusion-height": ["+", ["coalesce", ["get", "render_height"], 5], 0.6],
      "fill-extrusion-base": ["coalesce", ["get", "render_height"], 5],
      "fill-extrusion-vertical-gradient": false,
    },
  },
  {
    id: "runway-name", type: "symbol", ...FROM, minzoom: 12.5, maxzoom: 14.6, filter: ["all", line("runway"), ["has", "ref"]],
    layout: {
      "symbol-placement": "line-center", "text-field": ["get", "ref"], "text-font": FONT,
      "text-size": ["interpolate", ["linear"], ["zoom"], 12.5, 10, 16, 20], "text-letter-spacing": 0.12,
      "text-rotation-alignment": "map", "text-pitch-alignment": "map",
    },
    paint: { "text-color": "#ffffff", "text-halo-color": "#3f4756", "text-halo-width": 3 },
  },
  {
    id: "taxi-name", type: "symbol", ...FROM, minzoom: 14.5,
    // Short names only: letters such as A or P5 are what is painted on the signs.
    filter: ["all", line("taxiway"), ["has", "ref"], ["<=", ["length", ["to-string", ["get", "ref"]]], 3]],
    layout: {
      "symbol-placement": "line", "symbol-spacing": 320, "text-field": ["get", "ref"], "text-font": FONT, "text-size": 11.5,
      "text-rotation-alignment": "viewport", "text-padding": 24,
    },
    paint: { "text-color": "#ffd34d", "text-halo-color": "#1b1f29", "text-halo-width": 3 },
  },
  {
    id: "gates", type: "symbol", ...FROM, minzoom: 15,
    filter: ["all", ["==", ["get", "class"], "gate"], ["has", "ref"]],
    layout: { "text-field": ["get", "ref"], "text-font": FONT, "text-size": 11, "text-padding": 6 },
    paint: { "text-color": "#1b2a4e", "text-halo-color": "#ffffff", "text-halo-width": 2 },
  },
] as unknown as LayerSpecification[];

type RGBA = string;
/** Colours by day and by night, and by day from a few metres up, where pale colours look like snow. */
export const AIRFIELD_MARKS: [layer: string, property: string, day: RGBA, night: RGBA, low?: RGBA][] = [
  ["field", "fill-color", "#dfe8d0", "#1c2746", "#90a673"],
  ["apron", "fill-color", "#cfd4da", "#2b3558", "#b4b9c0"], ["taxi-area", "fill-color", "#aeb5c0", "#3a466e", "#868c96"],
  ["taxiway", "line-color", "#aeb5c0", "#3a466e", "#868c96"], ["runway", "line-color", "#3f4756", "#a9bdeb"],
  ["buildings", "fill-extrusion-color", "#f2ede3", "#4a5788"],
  ["gates", "text-color", "#1b2a4e", "#eaf0ff"], ["gates", "text-halo-color", "#ffffff", "#1a1f45"],
];
/** Painted ground that sharp pictures already show. Names and lines stay. */
export const AIRFIELD_FILLS: [layer: string, property: string][] = [
  ["field", "fill-opacity"], ["apron", "fill-opacity"], ["taxi-area", "fill-opacity"], ["taxiway", "line-opacity"], ["runway", "line-opacity"],
  ["runway-area", "fill-opacity"], ["runway-edge", "line-opacity"], ["runway-line", "line-opacity"], ["runway-paint", "fill-opacity"],
];
