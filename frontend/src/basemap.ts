/** The chart under the aircraft. Borders are left out on purpose: see README. */

import type { LayerSpecification, SourceSpecification, StyleSpecification } from "maplibre-gl";
import { airfield } from "./airfield";

export const TERRAIN = {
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

/**
 * NASA's pictures come through our own server, which keeps them. NASA itself forbids browsers to
 * keep them, so each zoom fetched them all again, up to three seconds each.
 */
const HERE = typeof location === "undefined" ? "" : (import.meta.env.VITE_API_BASE || location.origin);
export const NASA = { lights: `${HERE}/api/pictures/lights/{z}/{x}/{y}`, earth: `${HERE}/api/pictures/earth/{z}/{x}/{y}` };
/** For a server that does not keep them. */
export const NASA_DIRECT = {
  lights: "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png",
  earth: "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg",
};

/** Satellite pictures, from the rough one that is always there to the sharpest. */
export const PICTURES = ["photo-far", "photo", "photo-map", "photo-near"] as const;

export const pictureLayer = (id: string): LayerSpecification => ({
  id, type: "raster", source: id, layout: { visibility: "none" },
  paint: { "raster-fade-duration": 250 },
});

const EOX = {
  tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg"],
  maxzoom: 14,
  attribution:
    '<a href="https://cloudless.eox.at">EOxCloudless</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024), <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a>',
};
const esri = (key: string) => ({
  tiles: [`https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(key)}`],
  maxzoom: 18,
  attribution: '<a href="https://www.esri.com">Powered by Esri</a>. Esri, Vantor, Earthstar Geographics, and the GIS User Community',
});

/**
 * Where the satellite pictures come from. The same pictures are listed three times, because
 * each view needs a different sharpness: a smaller tileSize makes the map pick finer ones.
 */
export function pictures(key: string | null): Record<string, SourceSpecification> {
  const from = { type: "raster" as const, ...(key ? esri(key) : EOX) };
  return {
    // Small, quick and never cloudy. It fills in while the sharp ones are on their way.
    "photo-far": {
      type: "raster",
      tiles: [NASA.earth],
      tileSize: 256, maxzoom: 7,
      attribution: '<a href="https://visibleearth.nasa.gov/collection/1484/blue-marble">Blue Marble: NASA</a>',
    },
    photo: { ...from, tileSize: 256 },
    "photo-map": { ...from, tileSize: 128 },
    // Follow needs about 16 of these. From a cockpit it would be over 200.
    "photo-near": { ...from, tileSize: 64 },
  };
}

export const style = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    // The files are 512 dots wide. Calling them 256 cuts the ground into smaller pieces, and
    // since every piece is painted with the same number of dots, the ground gets sharper.
    // A height every 75 metres is plenty for hills, and there is far less to load.
    ground: { ...TERRAIN, tileSize: 256, maxzoom: 10 },
    shade: TERRAIN,
    lights: {
      type: "raster",
      tiles: [NASA.lights],
      tileSize: 256,
      maxzoom: 8,
      attribution: '<a href="https://www.earthdata.nasa.gov/data/projects/black-marble">Night lights: NASA</a>',
    },
    ...pictures(null),
    // The shadow of the night, worked out in night.ts
    night: { type: "geojson", data: { type: "FeatureCollection", features: [] }, tolerance: 0, maxzoom: 6 },
    // Runway stripes and numbers, worked out in runways.ts
    paint: { type: "geojson", data: { type: "FeatureCollection", features: [] }, maxzoom: 18, tolerance: 0 },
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
    // Shown by theme.ts from a seat, while following, and when Satellite is on
    ...PICTURES.map(pictureLayer),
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
    // Only for views from close to the ground, where one plain colour looks like a billiard table
    {
      id: "farm", type: "fill", source: "omt", "source-layer": "landcover", minzoom: 9, layout: { visibility: "none" },
      filter: ["in", ["get", "class"], ["literal", ["farmland", "sand", "rock"]]], paint: { "fill-color": "#a8ac6c", "fill-opacity": 0.55 },
    },
    {
      id: "town", type: "fill", source: "omt", "source-layer": "landuse", minzoom: 9, layout: { visibility: "none" },
      filter: ["in", ["get", "class"], ["literal", ["residential", "commercial", "industrial", "retail", "suburb", "quarter", "neighbourhood"]]],
      paint: { "fill-color": "#b3aa96", "fill-opacity": 0.6 },
    },
    {
      id: "street", type: "line", source: "omt", "source-layer": "transportation", minzoom: 11, layout: { visibility: "none" },
      filter: ["in", ["get", "class"], ["literal", ["secondary", "tertiary", "minor", "service"]]],
      paint: { "line-color": "#9d9a92", "line-width": ["interpolate", ["exponential", 2], ["zoom"], 12, 0.4, 16, 5] },
    },
    {
      id: "road", type: "line", source: "omt", "source-layer": "transportation", minzoom: 7,
      filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary"]]],
      paint: {
        "line-color": "#b9b59f",
        "line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.5, 14, 3],
      },
    },
    // Street lamps. Dashes of no length with round ends are dots, about 40 metres apart.
    {
      id: "lamps-glow", type: "line", source: "omt", "source-layer": "transportation", minzoom: 9, layout: { visibility: "none" },
      filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary", "secondary"]]],
      paint: { "line-color": "#ff9d3c", "line-width": ["interpolate", ["exponential", 2], ["zoom"], 10, 2, 16, 34], "line-blur": ["interpolate", ["exponential", 2], ["zoom"], 10, 2, 16, 30], "line-opacity": 0.2 },
    },
    {
      id: "lamps", type: "line", source: "omt", "source-layer": "transportation", minzoom: 9, layout: { visibility: "none", "line-cap": "round" },
      filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary", "secondary", "tertiary", "minor"]]],
      paint: {
        "line-color": ["match", ["get", "class"], ["motorway", "trunk", "primary"], "#ffc27a", "#ffd9a0"],
        "line-width": ["interpolate", ["exponential", 2], ["zoom"], 10, 1, 13, 1.5, 16, 4], "line-dasharray": [0, 9],
        "line-opacity": ["match", ["get", "class"], ["motorway", "trunk", "primary"], 0.95, 0.5],
      },
    },
    ...airfield,
    {
      // Four steps laid over each other, so each only needs to be faint.
      id: "night", type: "fill", source: "night",
      paint: { "fill-color": "#101a4a", "fill-opacity": ["interpolate", ["linear"], ["zoom"], 7, 0.07, 11, 0], "fill-antialias": false },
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
