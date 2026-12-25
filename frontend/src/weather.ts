/**
 * Clouds and rain on the map.
 *
 * Clouds: Meteosat's heat picture, taken on the hour, through our own server. Cold means high,
 * so high clouds show well, and low cloud and fog hardly at all.
 * Rain: RainViewer's radar picture, renewed every 10 minutes, straight from their servers.
 */

import type maplibregl from "maplibre-gl";
import { mercator, type Sheet } from "./outside";

const RAIN = "https://api.rainviewer.com/public/weather-maps.json";
const HOST = "https://tilecache.rainviewer.com";
const AGAIN_MS = 5 * 60_000;
const SOON_MS = 6000;
/** Older than this is no longer "now". */
const RAIN_OLD_S = 45 * 60;
const UNDER = "sea-names";

export interface Sky {
  /** When each picture was taken, in seconds since 1970. Null when there is none. */
  clouds: number | null;
  rain: number | null;
  loading: boolean;
}

/** Turns brightness into cloud: the ground vanishes, high cloud is white. */
export function cloudAlpha(brightness: number): number {
  const k = Math.min(1, Math.max(0, (brightness - 105) / 110));
  return Math.round(235 * k * k * (3 - 2 * k));
}

/** Height of the cloud tops in metres, from how thick the cloud looks. A guess: cold tops are high. */
export const cloudHeight = (alpha: number): number => 2500 + 8500 * Math.min(1, Math.max(0, alpha / 235));

export class Weather {
  on = false;
  /** The cloud picture for the view from a seat. It is loaded even when the map does not show weather. */
  sheet: Sheet | null = null;
  private aloft = false;
  sky: Sky = { clouds: null, rain: null, loading: false };
  onChange: () => void = () => {};
  private timer = 0;
  private rainPath = "";
  private readonly canvas = document.createElement("canvas");

  constructor(
    private readonly map: maplibregl.Map,
    private readonly base = import.meta.env.VITE_API_BASE ?? "",
  ) {}

  toggle(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    clearTimeout(this.timer);
    if (on || this.aloft) void this.update();
    for (const id of ["clouds", "rain", "rain-gaps"]) {
      if (this.map.getLayer(id)) this.map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    }
    this.onChange();
  }

  /** From now on the view from a seat needs clouds, or no longer does. */
  fly(aloft: boolean): void {
    if (aloft === this.aloft) return;
    this.aloft = aloft;
    clearTimeout(this.timer);
    if (aloft || this.on) void this.update();
  }

  /** Height of the cloud tops around a place, or null when the sky there is clear. */
  topAt(lon: number, lat: number): number | null {
    if (!this.sheet) return null;
    const { box: [x0, y0, x1, y1], picture } = this.sheet;
    const [mx, my] = mercator(lon, lat);
    const [x, y] = [Math.round(((mx - x0) / (x1 - x0)) * picture.width), Math.round(((my - y0) / (y1 - y0)) * picture.height)];
    const R = 14; // About 70 km
    if (x < R || y < R || x > picture.width - R || y > picture.height - R) return null;
    const dots = picture.getContext("2d", { willReadFrequently: true })!.getImageData(x - R, y - R, 2 * R, 2 * R).data;
    let [sum, n] = [0, 0];
    for (let i = 3; i < dots.length; i += 4) if (dots[i] > 20) [sum, n] = [sum + dots[i], n + 1];
    return n > 8 ? cloudHeight(sum / n) : null;
  }

  /**
   * The pictures are coarse: one dot of cloud is 5 km wide. Close to the ground they would only
   * be a white fog over everything, so on the map they fade out as you zoom in.
   */
  scene(where: "map" | "ride" | "low", dark: boolean): void {
    this.where = where;
    this.dark = dark;
    for (const id of ["clouds", "rain", "rain-gaps"]) if (this.map.getLayer(id)) this.map.setPaintProperty(id, "raster-opacity", this.strength(id));
  }
  private where: "map" | "ride" | "low" = "map";
  private dark = false;

  private strength(id: string): never {
    const full = id === "clouds" ? (this.dark ? 0.5 : 0.85) : id === "rain" ? 0.8 : 0.14;
    if (this.where === "low" || (this.where === "ride" && id === "rain-gaps")) return 0 as never;
    // The seat draws clouds in the air. See outside.ts.
    if (this.where === "ride" && id === "clouds") return 0 as never;
    if (this.where === "ride") return (full * 0.9) as never;
    return ["interpolate", ["linear"], ["zoom"], 8.5, full, 11, id === "rain" ? 0.35 : 0] as never;
  }

  private async update(): Promise<void> {
    this.sky.loading = this.sky.clouds === null && this.sky.rain === null;
    this.onChange();
    const [cloudsLoading] = await Promise.all([this.clouds().catch(() => false), this.on ? this.rain().catch(() => this.oldRain()) : null]);
    if (!this.on && !this.aloft) return;
    this.sky.loading = cloudsLoading && this.sky.clouds === null;
    this.onChange();
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.update(), cloudsLoading ? SOON_MS : AGAIN_MS);
  }

  private async get<T>(url: string): Promise<T> {
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  /** True while our server is still fetching the picture. */
  private async clouds(): Promise<boolean> {
    const now = await this.get<{ taken_at: number | null; loading: boolean; box: [number, number, number, number] }>(`${this.base}/api/clouds`);
    if (now.taken_at === null) {
      this.sky.clouds = null;
      this.sheet = null;
      if (this.map.getLayer("clouds")) this.map.setLayoutProperty("clouds", "visibility", "none");
      return now.loading;
    }
    if (now.taken_at === this.sky.clouds && (!this.on || this.map.getLayer("clouds"))) return now.loading;
    const r = await fetch(`${this.base}/api/clouds/${now.taken_at}.jpg`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const picture = await createImageBitmap(await r.blob());
    const c = this.canvas;
    [c.width, c.height] = [picture.width, picture.height];
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(picture, 0, 0);
    picture.close();
    const dots = g.getImageData(0, 0, c.width, c.height);
    const fade = c.width / 9;
    const table = Uint8ClampedArray.from({ length: 256 }, (_, i) => cloudAlpha(i));
    for (let i = 0; i < dots.data.length; i += 4) {
      // The picture ends in a straight line, which no cloud does. So it fades out near its edge.
      const [x, y] = [(i / 4) % c.width, Math.floor(i / 4 / c.width)];
      const edge = Math.min(1, x / fade, (c.width - 1 - x) / fade, y / fade, (c.height - 1 - y) / fade);
      dots.data[i + 3] = table[dots.data[i]] * edge;
      dots.data[i] = dots.data[i + 1] = dots.data[i + 2] = 255;
    }
    g.putImageData(dots, 0, 0);
    this.sky.clouds = now.taken_at;
    const part = (m: number) => m / 40_075_016.68;
    this.sheet = { picture: c, version: now.taken_at, box: [0.5 + part(now.box[0]), 0.5 - part(now.box[3]), 0.5 + part(now.box[2]), 0.5 - part(now.box[1])] };
    if (!this.on) return now.loading;
    const [w, s, e, n] = now.box;
    const lon = (x: number) => (x / 20_037_508.34) * 180;
    const lat = (y: number) => (Math.atan(Math.sinh((y / 20_037_508.34) * Math.PI)) * 180) / Math.PI;
    this.drop("clouds");
    this.map.addSource("clouds", {
      type: "canvas", canvas: c, animate: false,
      coordinates: [[lon(w), lat(n)], [lon(e), lat(n)], [lon(e), lat(s)], [lon(w), lat(s)]],
    } as never);
    this.map.addLayer({ id: "clouds", type: "raster", source: "clouds", paint: { "raster-opacity": this.strength("clouds"), "raster-fade-duration": 0 } }, this.map.getLayer("rain-gaps") ? "rain-gaps" : UNDER);
    return now.loading;
  }

  private async rain(): Promise<void> {
    const all = await this.get<{ radar?: { past?: { time: number; path: string }[] } }>(RAIN);
    const last = all.radar?.past?.at(-1);
    // The path goes into an address, so it must look the way we expect.
    if (!last || !/^\/v2\/radar\/[\w-]+$/.test(last.path) || Date.now() / 1000 - last.time > RAIN_OLD_S) return this.oldRain();
    this.sky.rain = last.time;
    if (!this.on || last.path === this.rainPath) return;
    this.rainPath = last.path;
    const attribution = '<a href="https://www.rainviewer.com/">Rain: RainViewer</a>';
    if (!this.map.getSource("rain-gaps")) {
      this.map.addSource("rain-gaps", { type: "raster", tiles: [`${HOST}/v2/coverage/0/256/{z}/{x}/{y}/0/0_0.png`], tileSize: 256, maxzoom: 6 });
      this.map.addLayer({ id: "rain-gaps", type: "raster", source: "rain-gaps", paint: { "raster-opacity": this.strength("rain-gaps") } }, UNDER);
    }
    this.drop("rain");
    this.map.addSource("rain", { type: "raster", tiles: [`${HOST}${last.path}/512/{z}/{x}/{y}/2/1_1.png`], tileSize: 512, maxzoom: 6, attribution });
    this.map.addLayer({ id: "rain", type: "raster", source: "rain", paint: { "raster-opacity": this.strength("rain") } }, UNDER);
  }

  /** Rain that is no longer fresh must not pass for now. */
  private oldRain(): void {
    if (this.sky.rain !== null && Date.now() / 1000 - this.sky.rain < RAIN_OLD_S) return;
    this.sky.rain = null;
    this.rainPath = "";
    this.drop("rain");
    this.drop("rain-gaps");
  }

  private drop(id: string): void {
    if (this.map.getLayer(id)) this.map.removeLayer(id);
    if (this.map.getSource(id)) this.map.removeSource(id);
  }
}
