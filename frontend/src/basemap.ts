/** The chart under the aircraft. Borders are left out on purpose: see README. */

import type { StyleSpecification } from "maplibre-gl";

const TERRAIN = {
  type: "raster-dem" as const,
  tiles: ["https://tiles.mapterhorn.com/{z}/{x}/{y}.webp"],
  encoding: "terrarium" as const,
  tileSize: 512,
  maxzoom: 12,
  attribution: '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>',
};
const NAME = ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]];
const FONT = ["Noto Sans Regular"];
const INK = "#1b2a4e";

export const style = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    ground: TERRAIN,
    shade: TERRAIN,
    lights: {
      type: "raster",
      tiles: [
        "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png",
      ],
      tileSize: 256,
      maxzoom: 8,
      attribution: '<a href="https://www.earthdata.nasa.gov/data/projects/black-marble">Night lights: NASA</a>',
    },
    // The 2016 set, because later ones are for non-commercial use only.
    photo: {
      type: "raster",
      tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg"],
      tileSize: 256,
      maxzoom: 14,
      attribution:
        '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by <a href="https://eox.at">EOX IT Services GmbH</a> (Contains modified Copernicus Sentinel data 2016 &amp; 2017)',
    },
  },
  sky: {
    "sky-color": "#8fb6cf",
    "horizon-color": "#dbe8ec",
    "fog-color": "#dbe8ec",
    "sky-horizon-blend": 0.6,
    "horizon-fog-blend": 0.6,
    "fog-ground-blend": 0.8,
  },
  layers: [
    { id: "land", type: "background", paint: { "background-color": "#edf1e6" } },
    {
      id: "wood", type: "fill", source: "omt", "source-layer": "landcover",
      filter: ["in", ["get", "class"], ["literal", ["wood", "grass", "wetland"]]],
      paint: { "fill-color": "#d5e2c8", "fill-opacity": 0.6 },
    },
    {
      id: "ice", type: "fill", source: "omt", "source-layer": "landcover",
      filter: ["==", ["get", "class"], "ice"], paint: { "fill-color": "#fbfdfd" },
    },
    // Shown by theme.ts while we follow or sit in an aircraft
    {
      id: "photo", type: "raster", source: "photo", layout: { visibility: "none" },
      paint: { "raster-fade-duration": 400 },
    },
    // Shown after dark by theme.ts
    {
      id: "lights", type: "raster", source: "lights", layout: { visibility: "none" },
      paint: { "raster-opacity": 0, "raster-fade-duration": 600 },
    },
    {
      id: "shade", type: "hillshade", source: "shade",
      paint: {
        "hillshade-exaggeration": 0.45,
        "hillshade-shadow-color": "#7b6b4c",
        "hillshade-highlight-color": "#ffffff",
        "hillshade-accent-color": "#a8976f",
      },
    },
    {
      id: "water", type: "fill", source: "omt", "source-layer": "water",
      paint: { "fill-color": "#bcd5e1" },
    },
    {
      id: "river", type: "line", source: "omt", "source-layer": "waterway", minzoom: 6,
      paint: { "line-color": "#a3c5d6", "line-width": 1 },
    },
    {
      id: "road", type: "line", source: "omt", "source-layer": "transportation", minzoom: 7,
      filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary"]]],
      paint: {
        "line-color": "#b9b59f",
        "line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.5, 14, 3],
      },
    },
    {
      id: "runway", type: "line", source: "omt", "source-layer": "aeroway", minzoom: 10,
      filter: ["==", ["geometry-type"], "LineString"],
      paint: {
        "line-color": INK,
        "line-width": ["case", ["==", ["get", "class"], "runway"], 4, 1],
        "line-opacity": 0.65,
      },
    },
    {
      id: "sea-names", type: "symbol", source: "omt", "source-layer": "water_name",
      filter: ["in", ["get", "class"], ["literal", ["ocean", "sea", "bay"]]],
      layout: { "text-field": NAME, "text-font": FONT, "text-size": 13, "text-letter-spacing": 0.15 },
      paint: { "text-color": "#4a7189" },
    },
    {
      id: "towns", type: "symbol", source: "omt", "source-layer": "place", minzoom: 7,
      filter: ["==", ["get", "class"], "town"],
      layout: { "text-field": NAME, "text-font": FONT, "text-size": 11 },
      paint: { "text-color": "#5b647a", "text-halo-color": "#edf1e6", "text-halo-width": 1.2 },
    },
    {
      id: "cities", type: "symbol", source: "omt", "source-layer": "place",
      // Fewer names when far out, so aircraft and names do not fight for space.
      filter: ["all", ["==", ["get", "class"], "city"],
        ["<=", ["coalesce", ["get", "rank"], 99], ["step", ["zoom"], 5, 5, 8, 6, 99]]],
      layout: {
        "text-field": NAME, "text-font": FONT,
        "text-size": ["interpolate", ["linear"], ["zoom"], 4, 11, 9, 16],
        "symbol-sort-key": ["coalesce", ["get", "rank"], 99],
      },
      paint: { "text-color": INK, "text-halo-color": "#edf1e6", "text-halo-width": 1.4 },
    },
    {
      id: "airports", type: "symbol", source: "omt", "source-layer": "aerodrome_label", minzoom: 9,
      filter: ["has", "iata"],
      layout: {
        "text-field": ["concat", ["get", "iata"], "\n", NAME],
        "text-font": FONT, "text-size": 11, "text-max-width": 12,
      },
      paint: { "text-color": "#8f1358", "text-halo-color": "#edf1e6", "text-halo-width": 1.4 },
    },
  ],
} as unknown as StyleSpecification;
