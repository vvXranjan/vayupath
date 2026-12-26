/** The 3D map: terrain, aircraft, halos, trails and cameras. */

import { AmbientLight, type Color, DirectionalLight, type Layer, LightingEffect, MapView as DeckView } from "@deck.gl/core";
import { IconLayer, LineLayer, PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { SimpleMeshLayer } from "@deck.gl/mesh-layers";
import maplibregl from "maplibre-gl";
import { add, type Axes, arrow, axes, lean, pose, scale, size, toBody, toWorld, turn, unit, type Vec } from "./attitude";
import { AIRPORTS } from "./airports";
import { NASA, NASA_DIRECT, PICTURES, pictureLayer, pictures, style, TERRAIN } from "./basemap";
import { type Dials, REACH } from "./dials";
import type { Source } from "./feed";
import { Ahead, around, fill } from "./ahead";
import { Inside, type Seat } from "./inside";
import { deckMesh, type Kind, KINDS, kindOf, lengthOf, loadModel } from "./models";
import { errorRadius, freshness, type Mover, turnBetween } from "./motion";
import { drawSheet, type Sheet, tintOf } from "./icons";
import { night as shadow } from "./night";
import { planeMesh } from "./plane";
import { glowPicture, offsetOf, planeLights } from "./planelights";
import { Pace } from "./pace";
import { arrowTo, moonAt, skyColours, STARS } from "./heavens";
import { type Colour, glideColours, glideLamps, type Light, runwayLights, taxiLights } from "./lights";
import { type AirportReport, layer, Reports } from "./reports";
import { CityLights, layerHeight, mercator, mistOf, type Outside, OutsideLayer, worldAt } from "./outside";
import { type End, ends, type Line, paint } from "./runways";
import { about as aboutTower, EYES, MODEL_M, tallOf, type Tower, TOWERS } from "./towers";
import { stretchFor } from "./view-math";
import { Weather } from "./weather";
import type { RoutesData } from "./routes";
import { arc, type Trip, tripNow } from "./trip";
import { darkness, sunArrow, sunHeight } from "./sun";
import { heightColour, isDark, type LightMode, paintMap, type Palette, palette, type Photo, type RGB, settle } from "./theme";

/**
 * "runway" is a camera standing beside a runway. Only the landing camera uses it.
 * "tower" is the view from a control tower. It needs no aircraft.
 */
export type View = "tilt" | "top" | "follow" | "window" | "cockpit" | "runway" | "tower";
const RIDES: readonly View[] = ["follow", "window", "cockpit", "runway", "tower"];

/** Length of an airliner on screen, in pixels, when its true size would be smaller. */
const planePx = (zoom: number) => Math.min(34, Math.max(13, 13 + (zoom - 4) * 5));
const PLANE_M = 40;
const HOME: maplibregl.LngLatBoundsLike = [[68.5, 7.5], [95, 34]];
/** India and its neighbours. Further out there is no data, only large map tiles to download. */
const LIMITS: maplibregl.LngLatBoundsLike = [[48, -10], [118, 48]];
/** Below this zoom aircraft are drawn as flat shapes. Models would melt into one another. */
const DART_ZOOM = 7.4;
/** Height of the flat aircraft on screen, in pixels, and how the kinds compare. */
const iconPx = (zoom: number) => Math.min(40, Math.max(21, 21 + (zoom - 4) * 5));
const ICON: Record<Kind, number> = { narrow: 1, wide: 1.28, prop: 0.9, bizjet: 0.8, heli: 0.9 };
/** From this zoom on, the aircraft nearest to the middle get their detailed model. */
const MODEL_ZOOM = 10;
const MODELS_AT_ONCE = 30;
/** Angle of view, top to bottom, in degrees. The first is what MapLibre and deck.gl both use. */
const FOV = 36.87;
const SEAT_FOV: Record<Seat, number> = { window: 47, cockpit: 56 };
/** The cockpit map is drawn larger than the screen, so its corners stay filled when we bank. */
const SPARE = 1.5;
const RAD = Math.PI / 180;
/** How high the middle of each model stands above the ground, on its wheels. */
const STAND: Record<Kind, number> = { narrow: 4.15, wide: 6.05, prop: 2.35, bizjet: 2.0, heli: 1.66 };
/** Below this height the ground is drawn, not photographed. Two values, so it cannot flicker. */
const LOW = [500, 750] as const;
/** Seconds for the camera to travel to the aircraft. */
const TRIP_S = 2.4;
/** From a seat, the camera looks at a point this far away. */
const FAR = 10_000;

/** Not part of deck.gl's promises, so it is optional everywhere. Checked with version 9.4. */
interface Synced {
  _deck?: { layerManager?: { updateLayers(): void } };
}

/** Where the camera is, in metres east, north and up of the aircraft, and where it looks. */
interface Shot {
  off: Vec;
  look: Vec;
}

interface Shown {
  mover: Mover;
  at: [number, number, number];
  heading: number;
  alpha: number;
  halo: number;
  picked: boolean;
  colour: RGB;
  kind: Kind;
  climb: number;
  bank: number;
  /** Length to draw, in metres. */
  length: number;
}

const NO_PADDING = { top: 0, bottom: 0, left: 0, right: 0 };

/** Keep India clear of the title block on wide screens, and of the buttons on phones. */
function homePadding(): maplibregl.PaddingOptions {
  return innerWidth > 1000
    ? { top: 40, bottom: 40, left: 200, right: 20 }
    : { top: 150, bottom: 130, left: 10, right: 10 };
}

/** Walls and roofs of a town after dark: some windows lit, most not. Always the same pattern. */
function windowsPicture(): ImageData {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#121727";
  c.fillRect(0, 0, size, size);
  let seed = 7;
  const chance = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
  for (let y = 5; y < size; y += 16) {
    for (let x = 5; x < size; x += 12) {
      const lit = chance();
      c.fillStyle = lit < 0.2 ? "#ffd490" : lit < 0.27 ? "#dfe9ff" : lit < 0.42 ? "#6b5636" : "#1a2136";
      c.fillRect(x, y, 5, 7);
    }
  }
  return c.getImageData(0, 0, size, size);
}

export class MapView {
  readonly map: maplibregl.Map;
  view: View = "tilt";
  picked: string | null = null;
  onPick: (hex: string | null) => void = () => {};
  onView: (view: View) => void = () => {};
  /** Height factor that aircraft are drawn with right now. */
  stretch = 10;
  frames = 0;
  light: LightMode = "auto";
  /** Seconds added to the time for the sun, moon and stars only. For tests and pictures. */
  skyShift = 0;
  private get skyTime(): number {
    return this.feed.now() + this.skyShift;
  }
  /** 0 is day, 1 is night. */
  night = -1;
  onNight: (night: number) => void = () => {};
  private colours: Palette = palette(0);
  private routes: RoutesData | null = null;
  private routesVersion = 0;
  private terrainStretch = 0;
  private terrainOn = false;
  private terrainDrawn = 0;
  private readonly overlay: MapboxOverlay;
  private trails: { mover: Mover; path: [number, number, number][] }[] = [];
  private lastDraw = 0;
  private dirty = true;
  private ready = false;
  /** True while the ground is shown as satellite pictures. */
  photo: Photo = false;
  /** Satellite pictures on the open map, chosen by hand. */
  satellite = false;
  /** Set once we have a key for detailed pictures and they work. */
  sharp = false;
  onPictures: () => void = () => {};
  readonly inside: Inside;
  readonly weather: Weather;
  /** When set, only these aircraft are drawn at full strength. */
  only: Set<string> | null = null;
  /** Leave the others out completely, instead of drawing them faintly. */
  hideOthers = false;
  /** The aircraft under the mouse, and where the mouse is. */
  onHover: (hex: string | null, x: number, y: number) => void = () => {};
  private sheet: Sheet | null = null;
  private sheetFor = "";
  private readonly trips = new WeakMap<object, Trip | null>();
  /** Where the camera beside the runway stands. */
  private post: { lat: number; lon: number } | null = null;
  /** The tower we stand in, and where we look: degrees from north, and above level. */
  tower: Tower | null = null;
  private watch = { yaw: 0, tip: -4, fov: 50 };
  private ends: End[] = [];
  private lamps: Light[] = [];
  private lampsUp = 0;
  /** The camera around a followed aircraft: metres away, degrees from its tail, degrees above. */
  private chase = { metres: 150, side: 28, above: 14 };
  private camHeading = 0;
  private camBank = 0;
  private camAt = 0;
  private shot: Shot = { off: [0, 0, 1], look: [0, 0, -1] };
  private trip: { from: Shot; fov: number; at: number } | null = null;
  private fov = FOV;
  private readonly shapes = new Map<Kind, Record<string, object>>();
  private sunAt: Vec = [0, 0, 1];
  private sunChecked = -1e9;
  private lights: LightingEffect | null = null;
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  constructor(
    container: string,
    public feed: Source,
  ) {
    this.map = new maplibregl.Map({
      container,
      style,
      bounds: HOME,
      fitBoundsOptions: { padding: homePadding() },
      maxBounds: LIMITS,
      pitch: 40,
      maxPitch: 85,
      minZoom: 3.2,
      attributionControl: false,
      // Smooth edges, needed where a wing line is only a pixel wide. Sharp screens do without.
      canvasContextAttributes: { antialias: devicePixelRatio < 2 },
      // Zooming out and in again finds everything still there. And pieces of map that were on
      // their way when a zoom began still arrive, so there is something to show in between.
      maxTileCacheZoomLevels: 9,
      cancelPendingTileRequestsWhileZooming: false,
    });
    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    // The cockpit view tilts and enlarges the map. The credits must stay where they are.
    const credits = this.map.getContainer().querySelector<HTMLElement>(".maplibregl-control-container")!;
    credits.classList.add("maplibregl-map");
    credits.setAttribute("role", "region");
    credits.setAttribute("aria-label", "Map credits");
    document.body.append(credits);
    this.weather = new Weather(this.map);
    this.inside = new Inside(() => (this.dirty = true));
    this.map.getContainer().after(this.inside.canvas);
    this.overlay = new MapboxOverlay({
      interleaved: true,
      layers: [],
      getCursor: ({ isDragging, isHovering }) =>
        isDragging ? "grabbing" : isHovering ? "pointer" : "grab",
    });
    // Not "load": that waits for every tile, so slow terrain would hold back the aircraft.
    this.map.once("style.load", () => {
      this.map.addLayer(this.outside, "towns");
      this.map.addControl(this.overlay as unknown as maplibregl.IControl);
      this.ready = true;
      this.map.addImage("windows", windowsPicture(), { pixelRatio: 2 });
      this.towerNames();
      this.setLight();
      this.setTerrain();
      // Flat map and aircraft first. Mountains rise once the first view has settled.
      const raise = () => {
        clearTimeout(late);
        this.terrainOn = true;
        this.setTerrain();
        // On smaller screens the open credits cover the footer. One tap on the "i" opens them again.
        if (matchMedia("(max-width: 1400px)").matches) {
          const credits = document.querySelector(".maplibregl-ctrl-attrib");
          credits?.classList.remove("maplibregl-compact-show");
          credits?.removeAttribute("open");
        }
      };
      const late = setTimeout(raise, 6000);
      this.map.once("idle", raise);
    });
    // Picking here, not in deck.gl's onClick, which misses taps and clicks without a hover first.
    const reach = matchMedia("(pointer: coarse)").matches ? 22 : 12;
    this.map.on("click", (e) => {
      if (this.seated) return;
      const hit = this.overlay.pickObject({
        x: e.point.x,
        y: e.point.y,
        radius: reach,
        layerIds: ["planes", "darts", "near-body", "near-accent"],
      });
      const hex = (hit?.object as Shown | undefined)?.mover.report.hex ?? null;
      // While following, a click on the empty sky is most likely a missed drag.
      if (hex || !this.riding) this.onPick(hex);
    });
    // Fingers have no hover, so only for a mouse. At most one look at a time.
    let looking = false;
    const leave = () => this.onHover(null, 0, 0);
    if (matchMedia("(hover: hover)").matches) {
      this.map.on("mousemove", (e) => {
        if (looking || this.seated || e.originalEvent.buttons) return;
        looking = true;
        requestAnimationFrame(() => {
          looking = false;
          const hit = this.overlay.pickObject({ x: e.point.x, y: e.point.y, radius: 8, layerIds: ["planes", "darts", "near-body", "near-accent"] });
          this.onHover((hit?.object as Shown | undefined)?.mover.report.hex ?? null, e.point.x, e.point.y);
        });
      });
      this.map.on("mouseout", leave);
      this.map.on("movestart", leave);
    }
    this.map.on("idle", () => this.paintRunways());
    // While riding the map is never idle, so look now and then.
    setInterval(() => this.riding && this.low && this.paintRunways(), 3000);
    // The rooms and the usual aircraft, once everything else is quiet. Then a seat opens at once.
    this.map.once("idle", () => setTimeout(() => {
      const net = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
      if (!net?.saveData) for (const name of ["narrow", "cabin", "cockpit", "wide", "prop"] as const) loadModel(name).catch(() => {});
    }, 2500));
    this.map.on("zoom", () => this.setTerrain());
    // Finished pictures of the ground keep the line widths and brightness of the zoom they were
    // painted at. Side by side, old and new ones look like patches. So paint once more at the end.
    let paintedAt = 0;
    this.map.on("zoomend", () => {
      const zoom = this.map.getZoom();
      if (this.riding || Math.abs(zoom - paintedAt) < 0.25) return;
      paintedAt = zoom;
      this.repaintGround();
    });
    this.map.on("move", () => {
      this.dirty = true;
    });
    this.handle();
    // After the graphics card resets, as when a laptop changes GPU, start clean.
    this.map.getCanvas().addEventListener("webglcontextlost", () => {
      this.ready = false;
    });
    this.map.getCanvas().addEventListener("webglcontextrestored", () => location.reload());
    requestAnimationFrame(this.frame);
  }

  /** Match the chart to the sun over the middle of the view, or to the viewer's choice. */
  setLight(mode: LightMode = this.light, again = false): void {
    this.light = mode;
    if (!this.ready) return;
    this.weather.fly(this.riding);
    const c = this.map.getCenter();
    const want =
      mode === "day" ? 0 : mode === "night" ? 1 : darkness(sunHeight(c.lat, c.lng, this.skyTime));
    const night = settle(want);
    const photo: Photo = this.riding && this.low && !this.sharp ? "low"
      : this.seated ? "seat" : this.riding ? "follow" : this.satellite && "map";
    const early = !!this.trip && performance.now() - this.trip.at < TRIP_S * 550;
    if (night === this.night && photo === this.photo && early === this.early && !again) return;
    this.early = early;
    this.night = night;
    this.photo = photo;
    // Satellite pictures are dark even by day, so marks on them use their light version.
    this.colours = palette(photo && photo !== "low" ? 1 : night);
    this.sunChecked = -1e9;
    const at = this.riding ? skyColours(mode === "day" ? 45 : mode === "night" ? -25 : sunHeight(c.lat, c.lng, this.skyTime)) : null;
    const paint = (v: readonly number[]) => `rgb(${v.map((x) => Math.round(x * 255)).join(",")})`;
    paintMap(this.map, night, photo, this.sharp, early, at ? { sky: paint(at.middle), haze: paint(at.away) } : undefined);
    this.shade();
    // With hills on, the map keeps finished pictures of the ground and only throws them away when
    // a change begins, not when its half second of fading is over. From a camera that stands
    // still, the ground would stay in the old colours.
    for (const ms of [100, 400, 800]) setTimeout(() => {
      this.repaintGround();
    }, ms);
    this.weather.scene(photo === "low" ? "low" : this.riding ? "ride" : "map", isDark(night));
    document.body.classList.toggle("photo", !!photo && photo !== "low");
    this.dirty = true;
    this.onNight(night);
  }

  private repaintGround(): void {
    (this.map as unknown as { terrain?: { tileManager?: { freeRtt?(): void } } }).terrain?.tileManager?.freeRtt?.();
    this.map.triggerRepaint();
  }

  /** The real edge of the night. Not on a map that is already dark, and not from a seat. */
  private shade(): void {
    const on = !this.riding && !isDark(this.night) && this.light !== "night";
    const source = this.map.getSource("night") as maplibregl.GeoJSONSource | undefined;
    if (!source || !this.map.getLayer("night")) return;
    this.map.setLayoutProperty("night", "visibility", on ? "visible" : "none");
    if (!on || Math.abs(this.feed.now() - this.shadeAt) < 60) return;
    this.shadeAt = this.feed.now();
    source.setData(shadow(this.shadeAt));
  }
  private shadeAt = 0;

  /** Where this aircraft is probably going. Worked out once for each report. */
  tripOf(m: Mover): Trip | null {
    let t = this.trips.get(m.report);
    if (t === undefined) this.trips.set(m.report, (t = tripNow(m.report, m.report)));
    return t;
  }

  setRoutes(routes: RoutesData | null): void {
    this.routes = routes;
    this.routesVersion++;
    this.dirty = true;
  }

  home(): void {
    if (this.riding) this.setView("tilt");
    this.map.fitBounds(HOME, {
      padding: homePadding(), pitch: 40, bearing: 0, duration: this.calm ? 0 : 1800,
    });
  }

  /** Show an aircraft from above, close enough that its ring fills a good part of the screen. */
  showRing(hex: string): void {
    const m = this.feed.aircraft.get(hex);
    if (!m) return;
    if (this.riding) this.setView("tilt");
    const p = m.place(this.feed.now());
    const metres = Math.max(150, this.ringOf(m, this.feed.now()));
    const lat = (p.lat * Math.PI) / 180;
    const zoom = Math.log2((40_075_017 * Math.cos(lat) * 80) / (512 * metres));
    this.map.jumpTo({ center: [p.lon, p.lat], zoom: Math.min(13.5, Math.max(8, zoom)), pitch: 30, bearing: 0, padding: this.clear() });
  }

  /** A PNG of the map exactly as it is on screen. Read in the same frame, before it is cleared. */
  picture(): Promise<HTMLCanvasElement> {
    return new Promise((done) => {
      this.map.once("render", () => {
        const from = this.map.getCanvas();
        const copy = document.createElement("canvas");
        copy.width = from.width;
        copy.height = from.height;
        copy.getContext("2d")!.drawImage(from, 0, 0);
        done(copy);
      });
      this.map.triggerRepaint();
    });
  }

  /** Metres between this aircraft's wheels and the land under it, as drawn. */
  heightAbove(m: Mover): number {
    const p = m.place(this.feed.now());
    const { kind, length } = this.about(m);
    return Math.max(0, p.alt - this.groundUnder(p) - (STAND[kind] * length) / KINDS[kind].length);
  }

  /** Climb a control tower and look at the runway. */
  climb(t: Tower): void {
    if (this.riding && this.view !== "tower") this.setView("tilt");
    this.tower = t;
    this.low = true;
    this.flat = null;
    this.watch = { yaw: 0, tip: -5, fov: 50 };
    this.aimed = false;
    this.setView("tower");
  }
  private aimed = false;

  /** Stand in the tower. The airport is laid out flat, as for an aircraft on its wheels. */
  private stand(now: number): void {
    const t = this.tower!;
    if (this.flat === null) {
      const up = this.groundUnder(t);
      // Wait for the land to arrive, or every aircraft would be as much too high.
      if (up || !this.terrainOn) {
        this.flat = up / (this.terrainDrawn || 1);
        this.setTerrain();
      }
    }
    if (!this.aimed && this.ends.length) {
      // Towards the middle of the nearest runway
      const east = 111_320 * Math.cos(t.lat * RAD);
      const middles = this.ends.map((e) => [(e.from[0] + (e.along[0] * e.long) / 2 - t.lon) * east, (e.from[1] + (e.along[1] * e.long) / 2 - t.lat) * 111_320]);
      const [x, y] = middles.reduce((a, b) => (Math.hypot(...b) < Math.hypot(...a) ? b : a));
      if (Math.hypot(x, y) < 6000) {
        this.watch.yaw = (Math.atan2(x, y) / RAD + 360) % 360;
        this.aimed = true;
      }
    }
    const eye = tallOf(t) * EYES + (this.flat === null ? this.groundUnder(t) : 0);
    const { yaw, tip, fov } = this.watch;
    const look = arrow(yaw, tip);
    const reach = Math.min(FAR, eye * 26);
    this.setFrame(fov, 1, 0);
    this.shot = { off: [0, 0, 1], look };
    const to = new maplibregl.LngLat(t.lon + (look[0] * reach) / (111_320 * Math.cos(t.lat * RAD)), t.lat + (look[1] * reach) / 111_320);
    this.map.jumpTo({ ...this.map.calculateCameraOptionsFromTo(new maplibregl.LngLat(t.lon, t.lat), eye, to, eye + look[2] * reach), padding: NO_PADDING });
    this.shine(t, now);
  }

  /** Metres from the camera to the aircraft we ride with. */
  get cameraDistance(): number {
    return this.tower ? Infinity : size(this.shot.off);
  }

  /** Move the map only as far as needed to see all of these. */
  showAll(movers: Mover[]): void {
    if (!movers.length || this.riding) return;
    const box = new maplibregl.LngLatBounds();
    for (const m of movers) {
      const p = m.place(this.feed.now());
      box.extend([p.lon, p.lat]);
    }
    const wide = innerWidth > 760;
    this.map.fitBounds(box, {
      padding: wide ? { top: 60, bottom: 80, left: innerWidth > 1000 ? 330 : 40, right: 340 } : this.clear(),
      maxZoom: 9, pitch: this.map.getPitch(), bearing: this.map.getBearing(), duration: this.calm ? 0 : 1400,
    });
  }

  ringMetres(hex: string): number {
    const m = this.feed.aircraft.get(hex);
    return m ? this.ringOf(m, this.feed.now()) : 0;
  }

  /** True once the map and aircraft have really been on screen. */
  get drawn(): boolean {
    return this.frames > 3 && this.ready;
  }

  private ringOf(m: Mover, now: number): number {
    const r = m.report;
    if (r.ground || this.feed.rate !== 1) return 0;
    return errorRadius(now - r.t, r.speed, this.feed.rings, r.situation, r.path).metres;
  }

  dataChanged(): void {
    this.dirty = true;
  }

  private early = false;
  /** Riding close to the ground. */
  private low = false;
  /**
   * On its wheels: the airport is laid out flat. The height data is too rough for a view from
   * five metres up, where every bump of it would be a wall. This is the height we took away.
   */
  private flat: number | null = null;

  private land(m: Mover, p: { lat: number; lon: number; alt: number }): void {
    if (m.report.ground !== (this.flat !== null)) {
      this.flat = m.report.ground ? this.groundUnder(p) / (this.terrainDrawn || 1) : null;
      this.setTerrain();
    }
    const height = m.report.ground ? 0 : p.alt - this.groundUnder(p);
    const low = height < LOW[this.low ? 1 : 0];
    if (low !== this.low) {
      this.low = low;
      this.setLight();
    } else if (this.early) this.setLight();
  }

  /** Loads the ground here, and where the aircraft will be soon. */
  private lookAhead(m: Mover): void {
    const net = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
    if (net?.saveData || !this.map.getSource("photo") || m.report.ground) return;
    const p = m.place(this.feed.now());
    const h = m.heading(this.feed.now()) * RAD;
    const from = pictures(this.key).photo as { tiles: string[] };
    const spot = (s: number) => {
      const d = (m.report.speed ?? 0) * s;
      return [p.lat + (d * Math.cos(h)) / 111_320, p.lon + (d * Math.sin(h)) / (111_320 * Math.cos(p.lat * RAD))] as const;
    };
    const hills = [...around(...spot(0), [8, 9, 10]), ...around(...spot(120), [9, 10])].map((t) => fill(TERRAIN.tiles[0], t));
    this.ahead.want([
      ...hills,
      ...around(...spot(0), [9, 10, 11, 12]), ...around(...spot(60), [10, 11, 12]), ...around(...spot(150), [10, 11]),
    ].map((t) => (typeof t === "string" ? t : fill(from.tiles[0], t))));
  }
  private readonly ahead = new Ahead();
  private aheadAt = 0;
  private key: string | null = null;

  /** Names of the towers, from close by. */
  private towerNames(): void {
    this.map.addSource("towers", {
      type: "geojson",
      data: { type: "FeatureCollection", features: TOWERS.map((t) => ({ type: "Feature" as const, properties: { name: t.height ? `Control tower, ${t.height} m` : "Control tower" }, geometry: { type: "Point" as const, coordinates: [t.lon, t.lat] } })) },
    });
    this.map.addLayer({
      id: "tower-name", type: "symbol", source: "towers", minzoom: 12.5,
      layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 11.5, "text-offset": [0, 1.2], "text-anchor": "top" },
      paint: { "text-color": "#8f1358", "text-halo-color": "#edf1e6", "text-halo-width": 1.6 },
    });
  }
  towerText(): string {
    return this.tower ? aboutTower(this.tower) : "";
  }

  /** Lay stripes and numbers on the runways now on the map. */
  private paintRunways(): void {
    if (this.map.getZoom() < 12.5 || (this.riding && !this.low)) return;
    const data = paint(this.runwayLines());
    const print = JSON.stringify(data.features.filter((_, i) => i % 30 === 0).map((f) => f.geometry.coordinates[0][0].map((v) => v.toFixed(5))));
    if (!data.features.length || print === this.painted) return;
    this.painted = print;
    this.ends = ends(this.runwayLines());
    this.lamps = runwayLights(this.ends);
    this.taxi = taxiLights(this.taxiLines());
    (this.map.getSource("paint") as maplibregl.GeoJSONSource | undefined)?.setData(data);
  }
  private painted = "";
  private taxi: Light[] = [];
  private taxiLines(): { points: number[][] }[] {
    return this.map.querySourceFeatures("omt", { sourceLayer: "aeroway", filter: ["==", ["get", "class"], "taxiway"] })
      .flatMap((f) => (f.geometry.type === "LineString" ? [{ points: f.geometry.coordinates }] : []));
  }

  /** The runways in the pieces of map we have now. */
  private runwayLines(): Line[] {
    return this.map.querySourceFeatures("omt", { sourceLayer: "aeroway", filter: ["==", ["get", "class"], "runway"] })
      .flatMap((f) => (f.geometry.type === "LineString" && f.properties.ref ? [{ ref: String(f.properties.ref), points: f.geometry.coordinates }] : []));
  }

  /**
   * The start of the runway this aircraft is lined up with, or null. Also decides where the
   * camera beside the runway stands: near the spot where wheels usually touch.
   */
  findRunway(m: Mover, near: { lat: number; lon: number }): { lat: number; lon: number; name: string } | null {
    const track = m.report.track;
    if (this.spot?.hex === m.report.hex) return this.spot.at;
    if (track === undefined || !this.ready) return null;
    const p = m.place(this.feed.now());
    const east = 111_320 * Math.cos(near.lat * RAD);
    const metres = (a: number[], lon: number, lat: number): [number, number] => [(a[0] - lon) * east, (a[1] - lat) * 111_320];
    let best: { hex: string; at: { lat: number; lon: number; name: string }; side: number } | null = null;
    for (const e of ends(this.runwayLines())) {
      if (Math.hypot(...metres(e.from, near.lon, near.lat)) > 7000) continue;
      const [ax, ay] = [e.along[0] * east, e.along[1] * 111_320];
      if (Math.abs(turnBetween((Math.atan2(ax, ay) / RAD + 360) % 360, track)) > 15) continue;
      const [x, y] = metres(e.from, p.lon, p.lat);
      const [ahead, side] = [x * ax + y * ay, Math.abs(x * ay - y * ax)];
      if (ahead < -1500 || ahead > 16_000 || side > 150 + ahead * 0.06) continue;
      if (best && side >= best.side) continue;
      const stand = [0, 1].map((i) => e.from[i] + e.along[i] * 430 + e.right[i] * 95);
      this.post = { lon: stand[0], lat: stand[1] };
      best = { hex: m.report.hex, at: { lon: e.from[0], lat: e.from[1], name: e.name }, side };
    }
    this.spot = best;
    return best?.at ?? null;
  }
  private spot: { hex: string; at: { lat: number; lon: number; name: string } } | null = null;

  private setTerrain(): void {
    if (!this.ready) return;
    const want = this.riding ? (this.flat === null ? 1 : 0) : stretchFor(this.map.getZoom());
    this.terrainStretch = want;
    if (!this.terrainOn || want === this.terrainDrawn) return;
    const old = this.terrainDrawn;
    this.terrainDrawn = want;
    this.dirty = true;
    // A new terrain throws away every finished picture of the ground, and painting them all again
    // is what one sees as a break. The factor alone can change while the pictures stay.
    const terrain = this.map.terrain as unknown as { exaggeration?: number } | null;
    if (old && want && terrain && "exaggeration" in terrain) {
      terrain.exaggeration = want;
      this.map.triggerRepaint();
      return;
    }
    this.map.setTerrain({ source: "ground", exaggeration: want });
    // MapLibre keeps 30 painted pieces of ground. A cockpit view needs about 40, and with too
    // little room it paints them all again for every frame. Private, so it may be missing.
    const pool = (this.map.painter as unknown as { renderToTexture?: { pool?: { _size: number } } }).renderToTexture?.pool;
    if (pool?._size) pool._size = 72;
    this.dirty = true;
  }

  get riding(): boolean {
    return RIDES.includes(this.view);
  }

  /** The seat we are in, if any. */
  get seated(): Seat | null {
    return this.view === "window" || this.view === "cockpit" ? this.view : null;
  }

  setSatellite(on: boolean): void {
    this.satellite = on;
    this.setLight();
  }

  /** Swap the satellite pictures for Esri's, which show single aircraft on the ground. */
  sharpenPictures(key: string | null): void {
    if (!this.ready) return void this.map.once("style.load", () => setTimeout(() => this.sharpenPictures(key)));
    const from = pictures(key);
    this.key = key;
    for (const id of PICTURES.slice(1)) {
      if (this.map.getLayer(id)) this.map.removeLayer(id);
      if (this.map.getSource(id)) this.map.removeSource(id);
      this.map.addSource(id, from[id]);
      this.map.addLayer(pictureLayer(id), "lights");
    }
    this.sharp = !!key;
    this.setLight(this.light, true);
    this.onPictures();
    if (!key) return;
    // A wrong or used-up key must not leave the map without pictures. Only failures in a row
    // count: a few lost pictures in a long day are normal.
    let failed = 0;
    const fine = (e: { sourceId?: string; tile?: unknown }) => {
      if (e.tile && e.sourceId?.startsWith("photo") && e.sourceId !== "photo-far") failed = 0;
    };
    const count = (e: { sourceId?: string }) => {
      if (!e.sourceId?.startsWith("photo") || e.sourceId === "photo-far" || ++failed < 8) return;
      this.map.off("error", count as never);
      this.map.off("sourcedata", fine as never);
      console.warn("Detailed pictures failed 8 times. Back to the open ones.");
      setTimeout(() => this.sharpenPictures(null));
    };
    this.map.on("error", count as never);
    this.map.on("sourcedata", fine as never);
  }

  /** Straight down on an airport, with its runways filling the screen. */
  overAirport(lat: number, lon: number): void {
    if (this.riding) this.setView("tilt");
    this.view = "top";
    this.onView("top");
    const ms = this.calm ? 0 : 2600;
    const visit = ++this.visit;
    this.map.flyTo({ center: [lon, lat], zoom: 13, pitch: 0, bearing: 0, duration: ms, padding: this.clear() });
    // The list of airports only knows roughly where each one is. The drawing knows exactly.
    const fit = () => {
      if (visit !== this.visit || this.map.isMoving()) return;
      const box = new maplibregl.LngLatBounds();
      for (const f of this.map.querySourceFeatures("omt", { sourceLayer: "aeroway", filter: ["==", ["get", "class"], "runway"] })) {
        const lines = f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.type === "Polygon" ? f.geometry.coordinates : [];
        for (const [x, y] of lines.flat()) {
          if (Math.hypot((x - lon) * Math.cos(lat * RAD), y - lat) < 0.045) box.extend([x, y]);
        }
      }
      if (box.isEmpty()) return;
      const pad = innerWidth > 760 ? { top: 40, bottom: 60, left: innerWidth > 1300 ? 300 : 30, right: 330 } : { ...this.clear() };
      this.map.fitBounds(box, { padding: pad, maxZoom: 15.5, pitch: 0, bearing: 0, duration: this.calm ? 0 : 900 });
    };
    this.map.once("moveend", () => (this.map.areTilesLoaded() ? fit() : this.map.once("idle", fit)));
  }
  private visit = 0;

  /** Move to the window on the other side of the aircraft. */
  otherSide(): void {
    this.inside.swap();
    this.dirty = true;
  }

  select(hex: string | null): void {
    this.picked = hex;
    this.spot = null;
    this.post = null;
    this.aheadAt = 0;
    if (!hex && this.riding && this.view !== "tower") this.setView("tilt");
    this.dirty = true;
  }

  /** Show another source of aircraft: live or replay. */
  use(feed: Source): void {
    this.onPick(null);
    this.feed = feed;
    this.dirty = true;
  }

  goTo(lat: number, lon: number, zoom: number, ms = 1200): void {
    if (this.riding) this.setView("tilt");
    this.map.easeTo({ center: [lon, lat], zoom, duration: this.calm ? 0 : ms });
  }

  flyTo(hex: string): void {
    const m = this.feed.aircraft.get(hex);
    if (!m || this.riding) return;
    const p = m.place(this.feed.now());
    this.map.easeTo({
      center: [p.lon, p.lat],
      zoom: Math.max(7, this.map.getZoom()),
      padding: this.clear(),
      duration: this.calm ? 0 : 1200,
    });
  }

  setView(view: View): void {
    const target = this.picked ? this.feed.aircraft.get(this.picked) : undefined;
    if (RIDES.includes(view) && view !== "tower" && !target) return;
    if (view === "tower" && !this.tower) return;
    const left = this.view === "tower" && view !== "tower" ? this.tower : null;
    if (view !== "tower") this.tower = null;
    if (view === "runway" && !this.post) return;
    const was = this.view;
    const rode = this.riding;
    const before = rode ? this.shot : target ? this.shotNow(target) : null;
    this.view = view;
    const hands = [
      this.map.dragPan, this.map.dragRotate, this.map.scrollZoom, this.map.touchZoomRotate,
      this.map.touchPitch, this.map.doubleClickZoom, this.map.keyboard,
    ];
    if (this.riding) {
      const { kind, length } = target ? this.about(target) : { kind: "narrow" as Kind, length: 40 };
      if (!rode) {
        this.map.stop();
        for (const h of hands) h.disable();
        // Let the camera sit at the aircraft's height instead of on the ground.
        this.map.setCenterClampedToGround(false);
        this.map.setMaxPitch(179);
        this.sharpen();
        this.camHeading = target?.heading(this.feed.now()) ?? 0;
        this.camBank = 0;
        this.camAt = 0;
      }
      if (view === "follow" && was !== "follow") {
        // Close enough for the wings to fill most of the narrow side of the screen.
        const narrow = Math.min(1, innerWidth / innerHeight) * Math.tan((FOV / 2) * RAD);
        this.chase = { metres: (length * 0.72) / narrow, side: 28, above: 14 };
      }
      if (this.seated) this.inside.sit(this.seated, kind);
      else this.inside.hide();
      // To and from the runway it is a cut, as in a film. A flight between the two would be a blur.
      this.trip = this.calm || !before || view === "runway" || was === "runway" || view === "tower" || left ? null : { from: before, fov: this.fov, at: performance.now() };
      this.setTerrain();
    } else {
      const p = left ? { lat: left.lat, lon: left.lon, alt: 1500 } : target?.place(this.feed.now());
      if (rode) {
        this.trip = null;
        this.low = false;
        this.flat = null;
        this.inside.hide();
        this.setFrame(FOV, 1, 0);
        this.sharpen();
        // Look at the ground below from where we are, then climb away.
        if (p) {
          const d = Math.max(3000, size(this.shot.off) * 2, p.alt * 1.5);
          const zoom = Math.log2((1.5 * innerHeight * 40_075_017 * Math.cos(p.lat * RAD)) / (512 * d));
          this.map.jumpTo({ center: [p.lon, p.lat], zoom: Math.min(14, zoom), pitch: 60, bearing: this.map.getBearing(), elevation: 0, padding: NO_PADDING });
        }
        for (const h of hands) h.enable();
        this.map.setMaxPitch(85);
        this.map.setCenterClampedToGround(true);
      }
      const change = {
        pitch: view === "top" ? 0 : 50,
        bearing: 0,
        padding: NO_PADDING,
        ...(rode && p ? { center: [p.lon, p.lat] as [number, number], zoom: 8 } : {}),
      };
      this.map.easeTo({ ...change, duration: this.calm ? 0 : rode ? 1500 : 900 });
      this.setTerrain();
    }
    // Up close to the long lens, taxiway signs would be as large as a house.
    if (this.map.getLayer("taxi-name")) this.map.setLayoutProperty("taxi-name", "visibility", view === "runway" ? "none" : "visible");
    this.setLight();
    this.dirty = true;
    this.onView(view);
  }

  /** Drag, scroll, pinch and arrow keys while we ride along. */
  private handle(): void {
    const box = this.map.getContainer();
    const down = new Map<number, [number, number]>();
    const spread = () => {
      const [a, b] = [...down.values()];
      return b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
    };
    const nearer = (times: number) => {
      if (this.view === "tower") this.watch.fov = Math.min(70, Math.max(4, this.watch.fov * times));
      else if (this.seated) this.inside.leanIn(times);
      else {
        const least = this.picked && this.feed.aircraft.has(this.picked) ? this.about(this.feed.aircraft.get(this.picked)!).length * 0.9 : 30;
        this.chase.metres = Math.min(80_000, Math.max(least, this.chase.metres * times));
      }
      this.dirty = true;
    };
    const look = (right: number, up: number) => {
      if (this.view === "tower") {
        this.watch.yaw = (this.watch.yaw + right + 360) % 360;
        this.watch.tip = Math.min(50, Math.max(-60, this.watch.tip + up));
      } else if (this.seated) this.inside.look(right, up);
      else {
        this.chase.side -= right * 2.4;
        this.chase.above = Math.min(85, Math.max(-25, this.chase.above - up * 2.4));
      }
      this.dirty = true;
    };
    for (const el of [box, this.inside.canvas]) {
      el.addEventListener("pointerdown", (e) => {
        if (!this.riding || e.button > 0) return;
        down.set(e.pointerId, [e.clientX, e.clientY]);
      });
      el.addEventListener("wheel", (e) => {
        if (!this.riding) return;
        e.preventDefault();
        nearer(Math.exp(Math.max(-120, Math.min(120, e.deltaY)) * 0.0022));
      }, { passive: false });
    }
    addEventListener("pointermove", (e) => {
      const last = down.get(e.pointerId);
      if (!last) return;
      const before = spread();
      down.set(e.pointerId, [e.clientX, e.clientY]);
      if (!this.riding) return down.clear();
      if (down.size === 2) {
        const after = spread();
        if (before > 0 && after > 0) nearer(before / after);
        return;
      }
      // The scene sticks to the finger.
      const degrees = this.fov / innerHeight;
      look(-(e.clientX - last[0]) * degrees, (e.clientY - last[1]) * degrees);
    });
    for (const end of ["pointerup", "pointercancel"] as const) addEventListener(end, (e) => down.delete(e.pointerId));
    addEventListener("keydown", (e) => {
      if (!this.riding || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      const step: Record<string, () => void> = {
        ArrowLeft: () => look(-5, 0), ArrowRight: () => look(5, 0), ArrowUp: () => look(0, 4), ArrowDown: () => look(0, -4),
        "+": () => nearer(0.85), "=": () => nearer(0.85), "-": () => nearer(1.18),
      };
      if (!step[e.key]) return;
      e.preventDefault();
      step[e.key]();
    });
  }

  private about(m: Mover): { kind: Kind; length: number } {
    return { kind: kindOf(m.report.type), length: lengthOf(m.report.type) };
  }

  setCoverage(cells: [number, number, number, number][] | null): void {
    if (this.map.getLayer("gaps")) this.map.removeLayer("gaps");
    if (this.map.getSource("gaps")) this.map.removeSource("gaps");
    if (!cells) return;
    this.map.addSource("gaps", {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: cells.map(([la, lo, , rate]) => ({
          type: "Feature" as const,
          properties: { rate },
          geometry: {
            type: "Polygon" as const,
            coordinates: [[[lo, la], [lo + 1, la], [lo + 1, la + 1], [lo, la + 1], [lo, la]]],
          },
        })),
      },
    });
    this.map.addLayer(
      {
        id: "gaps",
        type: "fill",
        source: "gaps",
        paint: {
          "fill-color": ["case", ["==", ["get", "rate"], 0], "#39435e", "#2f7f8f"],
          "fill-opacity": [
            "case", ["==", ["get", "rate"], 0], 0.5,
            ["interpolate", ["linear"], ["get", "rate"], 0, 0.08, 10, 0.5],
          ],
          "fill-antialias": false,
        },
      },
      "sea-names",
    );
  }

  /**
   * Seen from far away, aircraft move a small part of a pixel each frame. Redrawing
   * only when something would visibly move keeps a laptop cool.
   */
  private wait(): number {
    if (this.riding) return 0;
    const pxPerSecond = (250 * Math.max(1, this.feed.rate)) / this.metresPerPixel();
    return Math.min(250, 250 / pxPerSecond);
  }

  private planeLength(): number {
    return Math.max(PLANE_M, planePx(this.map.getZoom()) * this.metresPerPixel());
  }

  /** False when the halo is so small on screen that the aircraft hides it. */
  haloVisible(metres: number): boolean {
    return !this.seated && metres > this.planeLength() * 0.6;
  }

  get targetStretch(): number {
    return this.riding ? 1 : this.terrainStretch || 10;
  }

  private metresPerPixel(): number {
    const lat = this.map.getCenter().lat * (Math.PI / 180);
    return (40_075_017 * Math.cos(lat)) / (512 * 2 ** this.map.getZoom());
  }

  private readonly frame = (ms: number): void => {
    requestAnimationFrame(this.frame);
    if (!this.ready || document.hidden) return;
    this.keepPace(ms);
    if (Math.abs(this.stretch - this.terrainStretch) > 0.01) {
      this.stretch += (this.terrainStretch - this.stretch) * (this.calm || this.riding ? 1 : 0.2);
      this.dirty = true;
    } else {
      this.stretch = this.terrainStretch;
    }
    if (!this.dirty && ms - this.lastDraw < this.wait()) return;
    this.lastDraw = ms;
    this.dirty = false;
    this.frames++;
    this.draw(ms);
  };

  private draw(ms: number): void {
    this.feed.step();
    const now = this.feed.now();
    const target = this.picked ? this.feed.aircraft.get(this.picked) : undefined;
    if (target && ms - this.aheadAt > 15_000) {
      this.aheadAt = ms;
      this.lookAhead(target);
    }
    if (this.view === "tower") this.stand(now);
    else if (this.riding && target) {
      this.land(target, target.place(now));
      this.ride(target, now, ms);
    }
    const ground = this.riding && target ? this.groundUnder(target.place(now)) : 0;
    const close = this.riding || this.map.getZoom() > 10;
    /** Height to draw at. Parked aircraft report none, so they go on the land under them. */
    const height = (p: { lat: number; lon: number; alt: number }, m: Mover, picked: boolean): number => {
      const { kind, length } = this.about(m);
      const stand = (STAND[kind] * length) / KINDS[kind].length;
      if (m.report.ground) return (close ? this.groundUnder(p) : 0) + stand;
      if (!this.riding) return p.alt * this.stretch;
      const alt = p.alt - (this.flat ?? 0);
      return picked ? Math.max(alt, ground + stand) : alt;
    };

    const expire = this.feed.meta?.expire_s ?? 300;
    const shown: Shown[] = [];
    this.trails = [];
    for (const mover of this.feed.aircraft.values()) {
      const p = mover.place(now);
      const r = mover.report;
      const age = now - r.t;
      const picked = r.hex === this.picked;
      if (this.hideOthers && this.only && !picked && !this.only.has(r.hex)) continue;
      const { climb, bank } = pose(r, now);
      const { kind, length } = this.about(mover);
      shown.push({
        kind, length, climb,
        bank: picked && this.riding ? this.camBank : bank,
        mover,
        at: [p.lon, p.lat, height(p, mover, picked)],
        heading: mover.heading(now),
        alpha: freshness(age, expire) * (this.only && !picked && !this.only.has(r.hex) ? 0.16 : 1),
        halo: this.ringOf(mover, now),
        picked,
        colour: picked
          ? this.colours.picked
          : r.ground
            ? this.colours.parked
            : r.notes
              ? this.colours.odd
              : heightColour(this.colours, r.alt),
      });
      if (mover.trail.length > 1) this.trails.push({ mover, path: mover.trail });
    }
    this.overlay.setProps({
      layers: this.layers(shown),
      // deck.gl assumes the usual angle of view, so it must be told when we change it.
      views: new DeckView({ id: "mapbox", fovy: this.map.getVerticalFieldOfView() } as never) as never,
      effects: this.riding && this.lights ? [this.lights] : [],
    });
    // deck.gl would use the new layers one frame late. Close to an aircraft, that makes it shake.
    if (this.riding) (this.overlay as unknown as Synced)._deck?.layerManager?.updateLayers();
    if (this.seated && target) this.drawSeat(this.seated, target, now, ms);
  }

  /** Height of the land under this place, in metres. */
  private groundUnder(p: { lat: number; lon: number }): number {
    // The map's own queryTerrainElevation fails when no land is in view, as when looking up at
    // an aircraft. Asking for a fixed level of detail always works, once that piece has arrived.
    const terrain = this.map.terrain as unknown as { getElevationForLngLatZoom?(at: maplibregl.LngLat, zoom: number): number } | null;
    if (!terrain?.getElevationForLngLatZoom || !this.terrainDrawn) return 0;
    const spot = `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;
    const height = terrain.getElevationForLngLatZoom(new maplibregl.LngLat(p.lon, p.lat), 10) / this.terrainDrawn;
    if (height) {
      if (this.heights.size > 500) this.heights.clear();
      this.heights.set(spot, height);
    }
    // Pieces out of view may be thrown away. The land has not moved since.
    return (height || (this.heights.get(spot) ?? 0)) * this.terrainDrawn;
  }
  private readonly heights = new Map<string, number>();

  /** The detailed shapes, once they have arrived. Until then the simple one is drawn. */
  private shape(kind: Kind): Record<string, object> | undefined {
    const got = this.shapes.get(kind);
    if (got) return got;
    if (!this.asked.has(kind)) {
      this.asked.add(kind);
      loadModel(kind).then((m) => {
        this.shapes.set(kind, Object.fromEntries(Object.entries(m).map(([k, v]) => [k, deckMesh(v)])));
        this.dirty = true;
      }, () => setTimeout(() => this.asked.delete(kind), 5000));
    }
    return undefined;
  }
  private readonly asked = new Set<Kind>();

  /** The aircraft that deserve a detailed model: the selected one, and the nearest when close. */
  private detailed(shown: Shown[]): Set<Shown> {
    if (this.riding && !this.tower) return new Set(shown.filter((d) => d.picked && this.shape(d.kind)));
    if (!this.tower && this.map.getZoom() < MODEL_ZOOM) return new Set();
    const c = this.tower ? { lng: this.tower.lon, lat: this.tower.lat } : this.map.getCenter();
    const far = (d: Shown) => Math.hypot((d.at[0] - c.lng) * Math.cos(c.lat * RAD), d.at[1] - c.lat);
    return new Set(shown.filter((d) => far(d) < 0.8).sort((a, b) => far(a) - far(b)).slice(0, MODELS_AT_ONCE).filter((d) => this.shape(d.kind)));
  }

  private modelLayers(shown: Shown[], grow: (d: Shown) => number): Layer[] {
    const seated = !!this.seated && !this.trip;
    const list = shown.filter((d) => !(seated && d.picked));
    const kinds = Object.keys(KINDS) as Kind[];
    return kinds.flatMap((kind) => {
      const parts = this.shapes.get(kind);
      const data = list.filter((d) => d.kind === kind);
      if (!parts || !data.length) return [];
      const layer = (part: string, colour: (d: Shown) => Color, only = data) => new SimpleMeshLayer<Shown>({
        id: `near-${part}-${kind}`,
        beforeId: "towns",
        data: only,
        pickable: part !== "disc",
        mesh: parts[part] as never,
        getPosition: (d: Shown) => d.at,
        getOrientation: (d: Shown) => [d.bank, -d.heading, d.climb],
        getScale: (d: Shown) => {
          const k = grow(d) / KINDS[kind].length;
          return [k, k, k];
        },
        getColor: colour,
        material: { ambient: 0.55, diffuse: 0.62, shininess: 40, specularColor: [70, 72, 78] },
        ...(part === "disc" ? { parameters: { depthWriteEnabled: false } as never } : {}),
      } as never);
      // Old reports fade, but up close a half-clear aircraft shows its insides. The panel tells its age.
      const fade = (d: Shown) => (d.picked ? 255 : 255 * Math.max(0.6, d.alpha));
      // White body, and the colour that means something on the tail and engines.
      return [
        layer("body", (d) => [255, 255, 255, fade(d)]),
        layer("accent", (d) => [d.colour[0], d.colour[1], d.colour[2], fade(d)]),
        ...(parts.gear ? [layer("gear", (d) => [255, 255, 255, fade(d)], data.filter((d) => d.mover.report.ground || (d.picked && this.low)))] : []),
        ...(parts.disc ? [layer("disc", () => [255, 255, 255, 60])] : []),
      ];
    });
  }

  private layers(all: Shown[]): Layer[] {
    const stretch = this.stretch;
    const size = this.planeLength();
    const inSeat = !!this.seated;
    // Beside the runway the lens is so long that lines and rings would fill the picture.
    const film = this.view === "runway" || this.view === "tower";
    const me = all.find((d) => d.picked);
    // On a ride the nearest aircraft is often 20 km off. Drawn at true size it would be a dot.
    const grow = (d: Shown): number => {
      if (this.tower) {
        // Far aircraft stay large enough to be found, as a controller would with a screen.
        const [dx, dy] = [(d.at[0] - this.tower.lon) * 111_320 * Math.cos(this.tower.lat * RAD), (d.at[1] - this.tower.lat) * 111_320];
        return Math.max(d.length, Math.hypot(dx, dy) * 0.013 * (this.watch.fov / 50));
      }
      if (!this.riding || !me) return Math.max(d.length, size);
      if (d.picked || film) return d.length;
      const [dx, dy] = [(d.at[0] - me.at[0]) * 111_320 * Math.cos(me.at[1] * RAD), (d.at[1] - me.at[1]) * 111_320];
      return Math.max(d.length, Math.hypot(dx, dy, d.at[2] - me.at[2]) * 0.017);
    };
    const near = this.detailed(all);
    const shown = all;
    const far = !this.riding && this.map.getZoom() < DART_ZOOM;
    const { ink, picked: pink } = this.colours;
    const dark = this.night;
    // Keep place names readable on top of the aircraft.
    const under = { beforeId: "towns" };
    const airborne = shown.filter((d) => !d.mover.report.ground && !(inSeat && d.picked));
    const visible = shown.filter((d) => !near.has(d) && !(inSeat && d.picked));
    const mine = (m: Mover) => m.report.hex === this.picked;
    const colour = (c: RGB, a: number): Color => [c[0], c[1], c[2], a];
    // Live trails step back while a whole day of paths is on the map.
    const quiet = this.routes ? 0.35 : 1;
    const planes = {
      ...under,
      data: visible,
      pickable: true,
      getPosition: (d: Shown) => d.at,
      getOrientation: (d: Shown): [number, number, number] => [d.bank, -d.heading, d.climb],
      getScale: (d: Shown): [number, number, number] => {
        const k = grow(d);
        return [k, k, k];
      },
      getColor: (d: Shown) => colour(d.colour, 255 * d.alpha),
    };

    return [
      ...this.routeLayers(),
      ...this.wayLayers(me),
      // From far away the lines to the ground are only clutter. Keep the selected one.
      new LineLayer<Shown>({
        id: "stalks",
        ...under,
        data: film ? [] : far || this.riding ? airborne.filter((d) => d.picked) : airborne,
        getSourcePosition: (d) => [d.at[0], d.at[1], 0],
        getTargetPosition: (d) => d.at,
        getColor: (d) => (d.picked ? colour(pink, 200) : colour(ink, 70 * d.alpha)),
        getWidth: (d) => (d.picked ? 1.5 : 1),
      }),
      new PathLayer<{ mover: Mover; path: [number, number, number][] }>({
        id: "trails",
        ...under,
        // From a seat, lines in the sky would only be in the way.
        data: inSeat || film ? [] : this.trails,
        getPath: (d) => d.path.map(([x, y, z]) => [x, y, z * stretch]),
        getColor: (d) =>
          mine(d.mover)
            ? colour(pink, 255)
            : colour(heightColour(this.colours, d.mover.report.alt), (far ? 80 : 110) * quiet * (this.only && !this.only.has(d.mover.report.hex) ? 0.12 : 1)),
        getWidth: (d) => (mine(d.mover) ? 3 : far ? 1 : 1.5),
        widthUnits: "pixels",
        billboard: true,
      }),
      // From the last report to our guess. Lighter than the trail, because it is a guess.
      new LineLayer<Shown>({
        id: "guess",
        ...under,
        data: inSeat || film ? [] : airborne,
        getSourcePosition: (d) => {
          const r = d.mover.report;
          return [r.lon, r.lat, (r.alt ?? 0) * stretch];
        },
        getTargetPosition: (d) => d.at,
        getColor: (d) => (d.picked ? colour(pink, 120) : colour(d.colour, 60 * quiet)),
        getWidth: (d) => (d.picked ? 2 : 1),
      }),
      new ScatterplotLayer<Shown>({
        id: "halos",
        ...under,
        data: film ? [] : airborne,
        getPosition: (d) => d.at,
        getRadius: (d) => d.halo,
        radiusUnits: "meters",
        stroked: true,
        lineWidthUnits: "pixels",
        getLineWidth: (d) => (d.picked ? 2 : 1),
        getFillColor: (d) => colour(pink, d.picked ? (this.riding ? 16 : 45) : 16),
        getLineColor: (d) => colour(pink, d.picked ? 230 : 90),
        parameters: { depthWriteEnabled: false },
      }),
      new IconLayer<Shown>({
        ...under,
        id: "darts",
        visible: far,
        // The selected one last, so that it lies on top.
        data: [...visible].sort((a, b) => Number(a.picked) - Number(b.picked)),
        pickable: true,
        iconAtlas: this.icons().atlas as never,
        iconMapping: this.icons().mapping,
        getIcon: (d) => `${d.kind}-${d.picked ? "picked" : d.mover.report.ground ? "parked" : d.mover.report.notes ? "odd" : tintOf(d.mover.report.alt)}`,
        getPosition: (d) => d.at,
        // Flat on the map, nose along the way it flies.
        billboard: false,
        getAngle: (d) => -d.heading,
        getSize: (d) => iconPx(this.map.getZoom()) * ICON[d.kind] * (d.picked ? 1.45 : 1),
        getColor: (d) => [255, 255, 255, 255 * d.alpha],
        alphaCutoff: 0.02,
        parameters: { depthWriteEnabled: false, depthCompare: "always" } as never,
        updateTriggers: { getSize: this.map.getZoom() },
      }),
      new SimpleMeshLayer<Shown>({
        ...planes,
        id: "planes",
        visible: !far,
        mesh: planeMesh as never,
        material: { ambient: 0.7 + 0.2 * dark, diffuse: 0.5, shininess: 20, specularColor: [40, 40, 50] },
      }),
      ...this.modelLayers([...near], grow),
      ...this.towerLayers(),
      ...this.lampLayers(me),
      ...this.planeLamps(shown, near, grow),
    ];
  }

  /** Control towers that are near enough to be more than a dot. */
  private towerLayers(): Layer[] {
    const parts = this.towerParts;
    if (!parts) {
      if (!this.towerAsked && (this.riding || this.map.getZoom() > 11)) {
        this.towerAsked = true;
        loadModel("tower").then((m) => {
          this.towerParts = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, deckMesh(v)]));
          this.dirty = true;
        }, () => setTimeout(() => (this.towerAsked = false), 5000));
      }
      return [];
    }
    if (!this.riding && this.map.getZoom() < 11.5) return [];
    const c = this.map.getCenter();
    const data = TOWERS.filter((t) => t !== this.tower && Math.hypot((t.lon - c.lng) * Math.cos(c.lat * RAD), t.lat - c.lat) < 0.6);
    const night = isDark(this.night);
    return Object.entries(parts).map(([part, mesh]) => new SimpleMeshLayer<Tower>({
      id: `tower-${part}`, beforeId: "towns", data, mesh: mesh as never,
      getPosition: (t: Tower) => [t.lon, t.lat, this.groundUnder(t)],
      getScale: (t: Tower) => {
        const k = tallOf(t) / MODEL_M;
        // A short tower is still wide enough for the people in it.
        return [Math.max(0.7, k), Math.max(0.7, k), k];
      },
      // After dark the cab is dim, as controllers need to see out, and the building is lit.
      getColor: part === "glass" ? (night ? [120, 170, 190] : [255, 255, 255]) : [255, 255, 255],
      material: part === "glass" && night ? { ambient: 1, diffuse: 0.1, shininess: 1, specularColor: [0, 0, 0] } : { ambient: 0.55, diffuse: 0.6, shininess: 20, specularColor: [50, 50, 55] },
      updateTriggers: { getPosition: [this.flat, this.terrainDrawn], getColor: night },
    } as never));
  }
  private towerParts: Record<string, object> | null = null;
  private towerAsked = false;

  /** Runway lights after dark, and the glide path lamps at any time. */
  private lampLayers(me: Shown | undefined): Layer[] {
    const zoomed = this.map.getZoom() > 12.5;
    if (!this.lamps.length || !(this.riding ? this.low : zoomed)) return [];
    const night = isDark(this.night);
    const rgb: Record<Colour, RGB> = { white: [255, 244, 222], green: [70, 255, 130], red: [255, 60, 48], blue: [60, 120, 255] };
    // One height for the whole airport. It is flat enough, and asking for each lamp would be slow.
    const c = this.map.getCenter();
    const [lon, lat] = me ? me.at : [c.lng, c.lat];
    const off = (e: End) => Math.hypot((e.from[0] - lon) * Math.cos(lat * RAD), e.from[1] - lat);
    const first = this.ends.length ? this.ends.reduce((a, b) => (off(b) < off(a) ? b : a)) : null;
    if (first) this.lampsUp = this.groundUnder({ lon: first.from[0], lat: first.from[1] }) + 1;
    // From far away hundreds of lamps share a few dots of the screen, and would add up to a white bar.
    const eye = me ? Math.hypot(off(first ?? this.ends[0]) * 111_320, me.at[2]) : 2500;
    const k = Math.round(12 * Math.min(1, Math.max(0.17, 1300 / eye))) / 12;
    // In mist each lamp is dimmed by its own distance. Worked out again every 100 metres.
    const thick = mistOf(this.sight).thick;
    const eyeAt = me?.at ?? [lon, lat, 0];
    const through = (d: Light) => (thick ? Math.exp(-0.5 * thick * Math.hypot((d.at[0] - eyeAt[0]) * 111_320 * Math.cos(lat * RAD), (d.at[1] - eyeAt[1]) * 111_320)) : 1);
    const mistKey = thick ? `${thick.toFixed(5)},${Math.round((eyeAt[0] * 111_320) / 100)},${Math.round((eyeAt[1] * 111_320) / 100)}` : "";
    const dots = (id: string, data: Light[], metres: number, least: number, most: number, alpha: number) => new ScatterplotLayer<Light>({
      id, beforeId: "towns", data, getPosition: (d: Light) => [d.at[0], d.at[1], this.lampsUp], billboard: true, stroked: false,
      getRadius: (d: Light) => (d.strong ? metres * 1.5 : metres), radiusUnits: "meters", radiusMinPixels: least, radiusMaxPixels: most,
      getFillColor: (d: Light) => [...rgb[d.colour], alpha * through(d)] as Color, updateTriggers: { getPosition: this.lampsUp, getFillColor: `${alpha},${mistKey}` },
      // Half of each dot would be under the ground, so the ground must not hide it.
      parameters: { depthWriteEnabled: false, depthCompare: "always", ...(night ? { blendColorOperation: "add", blendColorSrcFactor: "src-alpha", blendColorDstFactor: "one" } : {}) } as never,
    } as never);
    // By day only the bright ones can be seen: the way in and the start of the runway.
    const dayLamps = this.riding && k > 0.3 ? [dots("lamps-day", this.lamps.filter((l) => l.strong), 0.5, 0.7, 3, 230)] : [];
    const out: Layer[] = night ? [dots("lamp-glow", this.lamps, 1.9, 0.7, 9, 34 * k * k), dots("lamps-runway", this.lamps, 0.36, 0.5, 2.6, 235 * k ** 1.7)] : dayLamps;
    if (night) out.push(dots("taxi-glow", this.taxi, 1.1, 0.5, 6, 30 * k * k), dots("taxi-lamps", this.taxi, 0.25, 0.42, 2.2, 190 * k ** 1.4));
    if (me) {
      const glide = this.ends.flatMap((e) => {
        const spots = glideLamps(e);
        const [dx, dy] = [(me.at[0] - spots[0][0]) * 111_320 * Math.cos(me.at[1] * RAD), (me.at[1] - spots[0][1]) * 111_320];
        // They shine only towards arriving pilots.
        const back = -(dx * e.along[0] * 111_320 * Math.cos(me.at[1] * RAD) + dy * e.along[1] * 111_320);
        const far = Math.hypot(dx, dy);
        if (far > 14_000 || back < far * 0.94) return [];
        return glideColours(Math.atan2(me.at[2] - this.lampsUp, far) / RAD).map((colour, i): Light => ({ at: spots[i], colour, strong: true }));
      });
      if (glide.length) out.push(dots("glide-glow", glide, 2.6, 1.8, 9, night ? 60 : 70), dots("glide", glide, 0.7, 0.9, 3.4, 255));
    }
    return out;
  }

  /** Lights on the aircraft themselves: ours and those near it on a ride, or the detailed ones on the map. */
  private planeLamps(shown: Shown[], near: Set<Shown>, grow: (d: Shown) => number): Layer[] {
    const dark = isDark(this.night);
    if (!this.riding && (!near.size || !dark)) return [];
    const t = this.map.transform;
    const eye = t.getCameraLngLat();
    const eyeUp = t.getCameraAltitude();
    const ms = performance.now();
    const tall = this.map.getContainer().clientHeight;
    const perPixel = (2 * Math.tan((this.map.getVerticalFieldOfView() * RAD) / 2)) / tall;
    const thick = mistOf(this.sight).thick;
    interface Glow { at: [number, number, number]; colour: Color; px: number }
    const glows: Glow[] = [];
    for (const d of shown) {
      if (this.riding ? d.picked && this.seated && !this.trip : !near.has(d)) continue;
      if (Math.hypot(d.at[0] - eye.lng, d.at[1] - eye.lat) > 0.5) continue;
      const east = 111_320 * Math.cos(d.at[1] * RAD);
      const to: Vec = [(eye.lng - d.at[0]) * east, (eye.lat - d.at[1]) * 111_320, eyeUp - d.at[2]];
      const far = Math.max(1, size(to));
      const body = axes(d.heading, d.climb, d.bank);
      const r = d.mover.report;
      const k = grow(d) / KINDS[d.kind].length;
      const ratio = KINDS[d.kind].length / KINDS.narrow.length;
      const above = this.heightAbove(d.mover);
      const clear = d.alpha * Math.exp(-0.5 * thick * far);
      const lights = planeLights(d.kind, { ground: r.ground, speed: r.speed, above }, toBody(body, unit(to)), ms + (d.picked ? 0 : offsetOf(r.hex)), d.picked, this.calm);
      for (const l of lights) {
        // By day the small lamps of others are too weak to see.
        if (!dark && !d.picked && l.name !== "landing" && l.name !== "strobe") continue;
        // A little towards the eye, so that the wing does not cut the glow in half.
        const v = add(toWorld(body, scale(l.place, k)), scale(unit(to), Math.min(far * 0.3, 0.9 * k * ratio)));
        const wide = (l.wide * Math.max(0.5, Math.sqrt(ratio)) * k * (dark ? 1 : 0.6)) / (far * perPixel);
        const px = Math.min(tall * 0.16, Math.max(l.name === "landing" ? 14 : l.name === "strobe" ? 13 : 9, wide));
        glows.push({
          at: [d.at[0] + v[0] / east, d.at[1] + v[1] / 111_320, d.at[2] + v[2]],
          colour: [...l.colour, 255 * l.bright * clear * (dark ? 1 : 0.85)] as Color, px,
        });
      }
    }
    this.glow ??= glowPicture();
    return [new IconLayer<Glow>({
      id: "plane-lamps", beforeId: "towns", data: glows, billboard: true, alphaCutoff: 0.002,
      iconAtlas: this.glow as never, iconMapping: { glow: { x: 0, y: 0, width: 64, height: 64, mask: true } }, getIcon: () => "glow",
      getPosition: (d: Glow) => d.at, getColor: (d: Glow) => d.colour, getSize: (d: Glow) => d.px, sizeUnits: "pixels",
      // Mixed, not added: added to the pink of a wing tip, green would turn white.
      parameters: { depthWriteEnabled: false } as never,
    } as never)];
  }
  private glow: HTMLCanvasElement | null = null;

  private icons(): Sheet {
    const key = String(isDark(this.photo && this.photo !== "low" ? 1 : this.night));
    if (!this.sheet || this.sheetFor !== key) {
      this.sheet = drawSheet(this.colours, key === "true");
      this.sheetFor = key;
    }
    return this.sheet;
  }

  /** The probable way of the selected aircraft: from where it left, and on to where it goes. */
  private wayLayers(me: Shown | undefined): Layer[] {
    const trip = me && !this.riding && !me.mover.report.ground ? this.tripOf(me.mover) : null;
    if (!me || !trip) return [];
    const here = { lon: me.at[0], lat: me.at[1] };
    const up = me.at[2];
    const line = (id: string, stop: Trip["to"], alpha: number) => {
      const points = arc(here, { lat: stop[2], lon: stop[3] });
      // Down to the ground at the far end, as a flight is.
      const path = points.map(([x, y], i): [number, number, number] => [x, y, up * (1 - (i / (points.length - 1)) ** 4)]);
      return new PathLayer<{ path: [number, number, number][] }>({
        id, beforeId: "towns", data: [{ path }], getPath: (d: { path: [number, number, number][] }) => d.path, getWidth: 2, widthUnits: "pixels", billboard: true,
        getColor: [...this.colours.picked, alpha] as Color, parameters: { depthWriteEnabled: false, depthCompare: "always" } as never,
      } as never);
    };
    return [line("way-back", trip.from, 60), line("way-on", trip.to, 150)];
  }

  /** Thousands of thin, see-through lines. Where many overlap, an air route appears. */
  private routeLayers(): Layer[] {
    const r = this.routes;
    if (!r) return [];
    const glow = isDark(this.night);
    const data = this.routeBuffers(r);
    // deck.gl bends opacity by a power of 2.2, so undo that to say what we mean.
    const line = (id: string, width: number, alpha: number, add = false) =>
      new PathLayer({
        id,
        beforeId: "towns",
        data: data as never,
        _pathType: "open",
        // Stretch heights exactly as the aircraft are stretched.
        modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, this.stretch, 0, 0, 0, 0, 1],
        widthUnits: "pixels",
        getWidth: width,
        opacity: alpha ** 2.2,
        parameters: {
          depthWriteEnabled: false,
          depthCompare: "always",
          ...(add
            ? { blendColorOperation: "add", blendColorSrcFactor: "src-alpha", blendColorDstFactor: "one" }
            : {}),
        } as never,
      } as never);
    // At night a faint wide line is added on top, so busy routes light up and quiet ones do not.
    return glow
      ? [line("routes", 1, 0.24), line("routes-glow", 3, 0.011, true)]
      : [line("routes", 1, 0.42)];
  }

  private routeCache: { key: string; data: object } = { key: "", data: {} };
  /** Same object until something changes. A new one would send every point to the card again. */
  private routeBuffers(r: RoutesData): object {
    const key = `${this.routesVersion}/${this.night}`;
    if (this.routeCache.key === key) return this.routeCache.data;
    const colours = new Uint8Array((r.points.length / 3) * 4);
    for (let i = 0, o = 0; i < r.points.length; i += 3) {
      const [red, green, blue] = heightColour(this.colours, r.points[i + 2]);
      colours[o++] = red;
      colours[o++] = green;
      colours[o++] = blue;
      colours[o++] = 255;
    }
    const data = {
      length: r.paths,
      startIndices: r.starts,
      attributes: {
        getPath: { value: r.points, size: 3 },
        getColor: { value: colours, size: 4, normalized: true },
      },
    };
    this.routeCache = { key, data };
    return data;
  }

  /** Keep the aircraft in the part of the map that no panel covers. Matters on small screens. */
  private clear(): maplibregl.PaddingOptions {
    const none = NO_PADDING;
    if (innerWidth > 760) return none;
    const box = (id: string) => document.getElementById(id)?.getBoundingClientRect();
    const tops = ["strip", "tour", "tools"].map(box).filter((b) => b?.height).map((b) => b!.top);
    const top = box("block")?.bottom ?? 0;
    const bottom = innerHeight - Math.min(innerHeight, ...tops);
    // On a very short screen there is no free part. Then the middle is as good as anywhere.
    return innerHeight - top - bottom > 90 ? { ...none, top, bottom } : none;
  }

  /** Where the map camera is now, seen from this aircraft. The start of a trip. */
  private shotNow(m: Mover): Shot {
    const p = m.place(this.feed.now());
    const t = this.map.transform;
    const at = t.getCameraLngLat();
    const look = arrow(this.map.getBearing(), this.map.getPitch() - 90);
    return {
      off: [
        (at.lng - p.lon) * 111_320 * Math.cos(p.lat * RAD), (at.lat - p.lat) * 111_320,
        t.getCameraAltitude() - p.alt,
      ],
      look,
    };
  }

  /** Dots per pixel for the map and the seat, from full detail down to what this device can draw. */
  private sharpen(): void {
    const spare = Number(this.map.getContainer().dataset.spare ?? 1);
    const full = Math.min(devicePixelRatio, 2);
    // Same work for the graphics card when the map is spread over a larger sheet.
    this.map.setPixelRatio(this.riding ? Math.max(0.6, (full * this.detail) / Math.sqrt(spare)) : devicePixelRatio);
    this.inside.ratio = Math.max(0.75, full * this.detail);
  }

  private paceAt = 0;
  private detail = 1;
  private readonly pace = new Pace();
  private keepPace(ms: number): void {
    const took = ms - this.paceAt;
    this.paceAt = ms;
    // Skip the trip, when much is loading, and single long pauses.
    if (!this.riding || this.trip || took > 250 || took <= 0) return;
    const detail = this.pace.frame(took);
    if (detail === this.detail) return;
    this.detail = detail;
    this.sharpen();
  }

  /** Angle of view, spare edge and tilt of the map. The credits and panels are not touched. */
  private setFrame(fov: number, spare: number, tilt: number): void {
    const el = this.map.getContainer();
    if (el.dataset.spare !== String(spare)) {
      el.dataset.spare = String(spare);
      el.style.inset = `${-50 * (spare - 1)}%`;
      this.sharpen();
      this.map.resize();
    }
    const wide = (Math.atan(Math.tan((fov / 2) * RAD) * spare) * 2) / RAD;
    if (Math.abs(this.map.getVerticalFieldOfView() - wide) > 1e-6) this.map.setVerticalFieldOfView(wide);
    this.fov = fov;
    // In a steep turn the spare edge may not be enough. Then enlarge a little.
    const t = Math.abs(tilt) * RAD;
    const longest = Math.max(innerWidth / innerHeight, innerHeight / innerWidth);
    const cover = Math.max(1, (Math.cos(t) + longest * Math.sin(t)) / spare);
    el.style.transform = Math.abs(tilt) < 0.02 && cover === 1 ? "" : `rotate(${(-tilt).toFixed(3)}deg) scale(${cover.toFixed(4)})`;
  }

  /** Place the camera beside the aircraft, or in one of its seats. */
  private ride(m: Mover, now: number, ms: number): void {
    const p = m.place(now);
    const dt = this.camAt ? Math.min(0.5, (ms - this.camAt) / 1000) : 10;
    this.camAt = ms;
    const { climb, bank } = pose(m.report, now);
    this.camHeading += turnBetween(this.camHeading, m.heading(now)) * (1 - Math.exp(-dt / 0.8));
    this.camBank += (bank - this.camBank) * (1 - Math.exp(-dt / 1.6));
    const me = axes(this.camHeading, climb, this.camBank);
    const land = this.groundUnder(p);
    const { kind, length } = this.about(m);
    const stand = (STAND[kind] * length) / KINDS[kind].length;
    const alt = Math.max(m.report.ground ? 0 : p.alt - (this.flat ?? 0), land + stand);

    let goal: Shot;
    let tilt = 0;
    const seat = this.seated;
    if (seat) {
      const { forward, up } = this.inside.gaze;
      const look = toWorld(me, forward);
      // Eyes are a little above the middle of the body, and the pilot sits in the nose.
      goal = { off: toWorld(me, [0, seat === "cockpit" ? length * 0.44 : 0, 0.7]), look };
      tilt = lean(look, toWorld(me, up));
    } else if (this.view === "runway" && this.post) {
      const at = this.post;
      const away: Vec = [
        (at.lon - p.lon) * 111_320 * Math.cos(p.lat * RAD), (at.lat - p.lat) * 111_320, this.groundUnder(at) + 5 - alt,
      ];
      goal = { off: away, look: scale(unit(away), -1) };
    } else {
      const { metres, side, above } = this.chase;
      const away = arrow(this.camHeading + 180 + side, above);
      goal = { off: scale(away, metres), look: scale(away, -1) };
    }

    // On the way there: closer in even steps, turning as we go.
    let k = 1;
    // Beside the runway the lens zooms, so that the aircraft always fills a good part of the screen.
    const post = this.view === "runway" && !!this.post;
    let fov = seat ? SEAT_FOV[seat] : post ? Math.min(50, Math.max(6.5, (2 * Math.atan((length * 1.5) / size(goal.off))) / RAD)) : FOV;
    if (this.trip) {
      const t = (performance.now() - this.trip.at) / 1000 / TRIP_S;
      if (t >= 1) this.trip = null;
      else {
        k = t * t * t * (t * (t * 6 - 15) + 10);
        const { from } = this.trip;
        const [d0, d1] = [Math.max(2, size(from.off)), Math.max(2, size(goal.off))];
        const way0 = size(from.off) < 1 ? scale(from.look, -1) : unit(from.off);
        const way1 = size(goal.off) < 1 ? scale(goal.look, -1) : unit(goal.off);
        goal = { off: scale(turn(way0, way1, k), d0 * (d1 / d0) ** k), look: turn(from.look, goal.look, k) };
        fov = this.trip.fov + (fov - this.trip.fov) * k;
      }
    }
    // Aim a little under the aircraft, so that the horizon stays in the picture.
    if (post) goal = { off: goal.off, look: unit([goal.look[0], goal.look[1], goal.look[2] - Math.hypot(goal.look[0], goal.look[1]) * Math.tan(fov * 0.24 * RAD)]) };
    this.arrived = k;
    const off: Vec = [goal.off[0], goal.off[1], post ? goal.off[2] : Math.max(goal.off[2], land + (seat ? 3 : 8) - alt)];
    this.shot = { off, look: goal.look };
    this.setFrame(fov, seat === "cockpit" ? SPARE : 1, tilt * k);

    const east = 111_320 * Math.cos(p.lat * RAD);
    const place = (v: Vec) => ({ ll: new maplibregl.LngLat(p.lon + v[0] / east, p.lat + v[1] / 111_320), alt: alt + v[2] });
    // The map leaves out anything much closer than the point it looks at.
    // So near the ground, look at a near point. Otherwise we would look underneath the runway.
    const above = alt + off[2] - land;
    const reach = Math.max(size(off), seat ? Math.min(FAR, above * 26) * k ** 6 : 1);
    const from = place(off);
    const to = place([off[0] + goal.look[0] * reach, off[1] + goal.look[1] * reach, off[2] + goal.look[2] * reach]);
    this.map.jumpTo({
      ...this.map.calculateCameraOptionsFromTo(from.ll, from.alt, to.ll, to.alt),
      padding: seat ? NO_PADDING : this.clear(),
    });
    this.shine(p, now);
  }
  /** How far the camera is on its way to the seat. 1 is there. */
  private arrived = 1;

  /** Light the aircraft from where the sun really is. */
  private shine(p: { lat: number; lon: number }, now: number): void {
    if (Math.abs(now - this.sunChecked) < 30 && this.lights) return;
    this.sunChecked = now;
    // Day or night chosen by hand: a high sun, or none.
    this.sunAt = this.light === "auto" ? sunArrow(p.lat, p.lon, this.skyTime) : this.light === "day" ? unit([0.5, -0.45, 0.75]) : unit([0.5, -0.45, -0.4]);
    this.heaven = {
      colours: skyColours(Math.asin(this.sunAt[2]) / RAD),
      moon: arrowTo(moonAt(this.skyTime).ra, moonAt(this.skyTime).dec, p.lat, p.lon, this.skyTime),
      stars: new Float32Array(STARS.flatMap(([, ra, dec, mag]) => [...arrowTo(ra, dec, p.lat, p.lon, this.skyTime), mag])),
      cloudTop: this.weather.topAt(p.lon, p.lat) ?? 6000,
    };
    const day = 1 - this.night;
    this.lights = new LightingEffect({
      sky: new AmbientLight({ color: [235, 240, 255], intensity: 0.62 + 0.28 * day }),
      sun: new DirectionalLight({
        color: [255, 246, 232], intensity: 0.2 + 1.15 * day,
        direction: this.sunAt[2] > 0.02 ? [-this.sunAt[0], -this.sunAt[1], -this.sunAt[2]] : [-0.3, 0.3, -1],
      }),
    });
  }

  private heaven: Pick<Outside, "colours" | "moon" | "stars" | "cloudTop"> | null = null;
  readonly city = new CityLights(() => this.nasa.lights, () => (this.dirty = true));
  private nasa = NASA;
  readonly outside: OutsideLayer = new OutsideLayer(() => this.around());

  /** Our server does not keep NASA's pictures, so get them from NASA. */
  askNasa(): void {
    this.nasa = NASA_DIRECT;
    const go = () => {
      // Changing the address of a source while its pieces are on screen makes MapLibre stumble.
      for (const [id, address] of [["lights", NASA_DIRECT.lights], ["photo-far", NASA_DIRECT.earth]] as const) {
        const layers = this.map.getStyle().layers;
        const i = layers.findIndex((l) => l.id === id);
        if (i < 0) continue;
        const source = this.map.getStyle().sources[id] as maplibregl.RasterSourceSpecification;
        this.map.removeLayer(id);
        this.map.removeSource(id);
        this.map.addSource(id, { ...source, tiles: [address] });
        this.map.addLayer(layers[i], layers[i + 1]?.id);
      }
      this.setLight(this.light, true);
    };
    if (this.ready) go();
    else this.map.once("style.load", () => setTimeout(go));
  }

  readonly reports = new Reports();
  /** The airport whose report the view from here uses. */
  below: { report: AirportReport; km: number } | null = null;
  /** Show the haze and cloud that airport reports. */
  realHaze = true;
  private belowAt = -1e9;
  private sight: number | null = null;

  /** What there is to see from here. Null on the open map, which has its own plain sky. */
  private around(): Outside | null {
    if (!this.riding || !this.heaven) return null;
    const t = this.map.transform;
    const at = t.getCameraLngLat();
    const look = arrow(this.map.getBearing(), this.map.getPitch() - 90);
    if (this.night > 0.3) this.city.near(at.lng, at.lat);
    const flat = this.flat ?? 0;
    const east = worldAt(at.lat) / 360;
    const alt = t.getCameraAltitude() + flat;
    const land = this.groundUnder({ lat: at.lat, lon: at.lng }) + flat;
    const now = this.feed.now();
    if (Math.abs(now - this.belowAt) > 2) {
      this.belowAt = now;
      // High up, or far from an airport, its report says nothing about the view.
      this.below = this.feed.rate === 1 && alt - land < 5000 ? this.reports.near(at.lat, at.lng, now, 55) : null;
    }
    const sky = this.realHaze && this.below && layer(this.below.report);
    // Further from the airport its mist slowly turns into the usual haze.
    const seen = this.realHaze ? (this.below?.report.visibility ?? null) : null;
    const sight = seen === null || seen >= 10_000 ? null : seen + (10_000 - seen) * Math.min(1, Math.max(0, (this.below!.km - 25) / 30));
    this.sight = sight;
    let spare: [number, number, number] = [0, 0, 0];
    let near = 40_000;
    for (const a of AIRPORTS) {
      const [e, n] = [(a.lon - at.lng) * east, (a.lat - at.lat) * 111_320];
      const far = Math.hypot(e, n);
      if (far < near) [near, spare] = [far, [e, n, 2300]];
    }
    return {
      ...this.heaven, cover: sky ? sky.cover : 0, sight,
      cloudTop: sky ? land + sky.metres : layerHeight(this.heaven.cloudTop, alt), at: mercator(at.lng, at.lat), world: worldAt(at.lat), alt, land, look,
      fov: this.map.getVerticalFieldOfView(), aspect: t.width / t.height, shift: [(t.centerOffset.x * 2) / t.width, (-t.centerOffset.y * 2) / t.height],
      sun: this.sunAt, night: this.night, lights: this.city.sheet, clouds: this.weather.sheet, spare, dots: this.map.getPixelRatio(),
    };
  }

  private drawSeat(seat: Seat, m: Mover, now: number, ms: number): void {
    const { climb } = pose(m.report, now);
    const me: Axes = axes(this.camHeading, climb, this.camBank);
    const k = this.arrived;
    this.inside.draw({
      low: this.lowSun(), axes: me, sun: this.sunAt, day: 1 - this.night, fov: SEAT_FOV[seat], ms,
      opacity: k >= 1 ? 1 : Math.max(0, (k - 0.93) / 0.07),
      colour: this.colours.picked,
      dials: () => this.dials(m, now, climb),
    });
  }

  /** Colour and strength of sunlight that comes in flat through the windows. */
  private lowSun(): Vec {
    const h = Math.asin(this.sunAt[2]) / RAD;
    const strong = Math.max(0, Math.min(1, (h + 1.5) / 3)) * Math.max(0, Math.min(1, (22 - h) / 16));
    const red = Math.max(0, Math.min(1, (12 - h) / 12));
    return [1.25 * strong, (0.95 - 0.42 * red) * strong, (0.75 - 0.6 * red) * strong];
  }

  private dials(m: Mover, now: number, climb: number): Dials {
    const r = m.report;
    const p = m.place(now);
    const h = this.camHeading * RAD;
    const near: [number, number, number][] = [];
    for (const o of this.feed.aircraft.values()) {
      if (o === m || o.report.ground || o.report.alt === undefined) continue;
      const q = o.place(now);
      const [e, n] = [(q.lon - p.lon) * 111_320 * Math.cos(p.lat * RAD), (q.lat - p.lat) * 111_320];
      if (Math.hypot(e, n) < REACH) near.push([e * Math.cos(h) - n * Math.sin(h), e * Math.sin(h) + n * Math.cos(h), q.alt - p.alt]);
    }
    return {
      callsign: r.callsign ?? r.hex, type: [r.type, r.reg].filter(Boolean).join(", ") || "Type not reported",
      way: this.tripOf(m), shape: KINDS[kindOf(r.type)].name, speed: r.speed, alt: r.alt === undefined ? undefined : p.alt,
      vrate: r.vrate, heading: r.track, setAlt: r.set_alt, setHeading: r.set_heading, climb, bank: this.camBank, age: now - r.t, ring: this.ringOf(m, now), near,
    };
  }
}
