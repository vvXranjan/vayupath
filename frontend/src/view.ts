/** The 3D map: terrain, aircraft, halos, trails and cameras. */

import { AmbientLight, type Color, DirectionalLight, type Layer, LightingEffect, MapView as DeckView } from "@deck.gl/core";
import { LineLayer, PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { SimpleMeshLayer } from "@deck.gl/mesh-layers";
import maplibregl from "maplibre-gl";
import { type Axes, arrow, axes, lean, pose, scale, size, toWorld, turn, unit, type Vec } from "./attitude";
import { style } from "./basemap";
import { type Dials, REACH } from "./dials";
import type { Source } from "./feed";
import { Inside, type Seat } from "./inside";
import { deckMesh, type Kind, KINDS, kindOf, lengthOf, loadModel } from "./models";
import { errorRadius, freshness, type Mover, turnBetween } from "./motion";
import { dartMesh, planeMesh } from "./plane";
import { Pace } from "./pace";
import type { RoutesData } from "./routes";
import { darkness, sunArrow, sunHeight } from "./sun";
import { heightColour, isDark, type LightMode, paintMap, type Palette, palette, type RGB, settle } from "./theme";

export type View = "tilt" | "top" | "follow" | "window" | "cockpit";
const RIDES: readonly View[] = ["follow", "window", "cockpit"];

/** Length of an airliner on screen, in pixels, when its true size would be smaller. */
const planePx = (zoom: number) => Math.min(34, Math.max(13, 13 + (zoom - 4) * 5));
const PLANE_M = 40;
const HOME: maplibregl.LngLatBoundsLike = [[68.5, 7.5], [95, 34]];
/** India and its neighbours. Further out there is no data, only large map tiles to download. */
const LIMITS: maplibregl.LngLatBoundsLike = [[48, -10], [118, 48]];
/** Below this zoom aircraft are drawn as flat arrows. Models would melt into one another. */
const DART_ZOOM = 6.2;
/** From this zoom on, the aircraft nearest to the middle get their detailed model. */
const MODEL_ZOOM = 10;
const MODELS_AT_ONCE = 30;
/** Angle of view, top to bottom, in degrees. The first is what MapLibre and deck.gl both use. */
const FOV = 36.87;
const SEAT_FOV: Record<Seat, number> = { window: 47, cockpit: 54 };
/** The cockpit map is drawn larger than the screen, so its corners stay filled when we bank. */
const SPARE = 1.5;
const RAD = Math.PI / 180;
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

/** Heights are stretched when far out, or an airliner at 11 km would look flat on the ground. */
export function stretchFor(zoom: number): number {
  return zoom < 6 ? 10 : zoom < 8 ? 5 : zoom < 10 ? 2 : 1;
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
  photo = false;
  readonly inside: Inside;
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
    });
    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    // The cockpit view tilts and enlarges the map. The credits must stay where they are.
    const credits = this.map.getContainer().querySelector<HTMLElement>(".maplibregl-control-container")!;
    credits.classList.add("maplibregl-map");
    document.body.append(credits);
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
      this.map.addControl(this.overlay as unknown as maplibregl.IControl);
      this.ready = true;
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
    this.map.on("zoom", () => this.setTerrain());
    this.map.on("move", () => {
      this.dirty = true;
    });
    this.handle();
    // After the graphics card resets, as when a laptop changes GPU, start clean.
    this.map.getCanvas().addEventListener("webglcontextrestored", () => location.reload());
    requestAnimationFrame(this.frame);
  }

  /** Match the chart to the sun over the middle of the view, or to the viewer's choice. */
  setLight(mode: LightMode = this.light): void {
    this.light = mode;
    if (!this.ready) return;
    const c = this.map.getCenter();
    const want =
      mode === "day" ? 0 : mode === "night" ? 1 : darkness(sunHeight(c.lat, c.lng, this.feed.now()));
    const night = settle(want);
    const photo = this.riding;
    if (night === this.night && photo === this.photo) return;
    this.night = night;
    this.photo = photo;
    // Satellite pictures are dark even by day, so marks on them use their light version.
    this.colours = palette(photo ? 1 : night);
    paintMap(this.map, night, photo);
    document.body.classList.toggle("photo", photo);
    this.dirty = true;
    this.onNight(night);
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

  private setTerrain(): void {
    if (!this.ready) return;
    const want = this.riding ? 1 : stretchFor(this.map.getZoom());
    this.terrainStretch = want;
    if (!this.terrainOn || want === this.terrainDrawn) return;
    this.terrainDrawn = want;
    this.map.setTerrain({ source: "ground", exaggeration: want });
    this.dirty = true;
  }

  get riding(): boolean {
    return RIDES.includes(this.view);
  }

  /** The seat we are in, if any. */
  get seated(): Seat | null {
    return this.view === "window" || this.view === "cockpit" ? this.view : null;
  }

  /** Move to the window on the other side of the aircraft. */
  otherSide(): void {
    this.inside.swap();
    this.dirty = true;
  }

  select(hex: string | null): void {
    this.picked = hex;
    if (!hex && this.riding) this.setView("tilt");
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
    if (RIDES.includes(view) && !target) return;
    const was = this.view;
    const rode = this.riding;
    const before = rode ? this.shot : target ? this.shotNow(target) : null;
    this.view = view;
    const hands = [
      this.map.dragPan, this.map.dragRotate, this.map.scrollZoom, this.map.touchZoomRotate,
      this.map.touchPitch, this.map.doubleClickZoom, this.map.keyboard,
    ];
    if (this.riding) {
      const { kind, length } = this.about(target!);
      if (!rode) {
        this.map.stop();
        for (const h of hands) h.disable();
        // Let the camera sit at the aircraft's height instead of on the ground.
        this.map.setCenterClampedToGround(false);
        this.map.setMaxPitch(179);
        this.sharpen();
        this.camHeading = target!.heading(this.feed.now());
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
      this.trip = this.calm || !before ? null : { from: before, fov: this.fov, at: performance.now() };
      this.setTerrain();
    } else {
      const p = target?.place(this.feed.now());
      if (rode) {
        this.trip = null;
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
      if (this.seated) this.inside.leanIn(times);
      else {
        const least = this.picked && this.feed.aircraft.has(this.picked) ? this.about(this.feed.aircraft.get(this.picked)!).length * 0.9 : 30;
        this.chase.metres = Math.min(80_000, Math.max(least, this.chase.metres * times));
      }
      this.dirty = true;
    };
    const look = (right: number, up: number) => {
      if (this.seated) this.inside.look(right, up);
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
    return this.terrainStretch || 10;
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
    if (this.riding && target) this.ride(target, now, ms);
    const ground = this.riding && target ? this.groundUnder(target.place(now)) : 0;

    const expire = this.feed.meta?.expire_s ?? 300;
    const shown: Shown[] = [];
    this.trails = [];
    for (const mover of this.feed.aircraft.values()) {
      const p = mover.place(now);
      const r = mover.report;
      const age = now - r.t;
      const picked = r.hex === this.picked;
      const { climb, bank } = pose(r, now);
      const { kind, length } = this.about(mover);
      shown.push({
        kind, length, climb,
        bank: picked && this.riding ? this.camBank : bank,
        mover,
        at: [p.lon, p.lat, picked && this.riding ? Math.max(p.alt, ground + 3) : p.alt * this.stretch],
        heading: mover.heading(now),
        alpha: freshness(age, expire),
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
    return this.map.queryTerrainElevation([p.lon, p.lat]) ?? 0;
  }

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
    if (this.riding) return new Set(shown.filter((d) => d.picked && this.shape(d.kind)));
    if (this.map.getZoom() < MODEL_ZOOM) return new Set();
    const c = this.map.getCenter();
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
      const layer = (part: string, colour: (d: Shown) => Color) => new SimpleMeshLayer<Shown>({
        id: `near-${part}-${kind}`,
        beforeId: "towns",
        data,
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
      const fade = (d: Shown) => 255 * d.alpha;
      // White body, and the colour that means something on the tail and engines.
      return [
        layer("body", (d) => [255, 255, 255, fade(d)]),
        layer("accent", (d) => [d.colour[0], d.colour[1], d.colour[2], fade(d)]),
        ...(parts.disc ? [layer("disc", () => [255, 255, 255, 60])] : []),
      ];
    });
  }

  private layers(all: Shown[]): Layer[] {
    const stretch = this.stretch;
    const size = this.planeLength();
    const inSeat = !!this.seated;
    const me = all.find((d) => d.picked);
    // On a ride the nearest aircraft is often 20 km off. Drawn at true size it would be a dot.
    const grow = (d: Shown): number => {
      if (!this.riding || !me) return Math.max(d.length, size);
      if (d.picked) return d.length;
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
      // From far away the lines to the ground are only clutter. Keep the selected one.
      new LineLayer<Shown>({
        id: "stalks",
        ...under,
        data: far || this.riding ? airborne.filter((d) => d.picked) : airborne,
        getSourcePosition: (d) => [d.at[0], d.at[1], 0],
        getTargetPosition: (d) => d.at,
        getColor: (d) => (d.picked ? colour(pink, 200) : colour(ink, 70 * d.alpha)),
        getWidth: (d) => (d.picked ? 1.5 : 1),
      }),
      new PathLayer<{ mover: Mover; path: [number, number, number][] }>({
        id: "trails",
        ...under,
        // From a seat, lines in the sky would only be in the way.
        data: inSeat ? [] : this.trails,
        getPath: (d) => d.path.map(([x, y, z]) => [x, y, z * stretch]),
        getColor: (d) =>
          mine(d.mover)
            ? colour(pink, 255)
            : colour(heightColour(this.colours, d.mover.report.alt), (far ? 80 : 110) * quiet),
        getWidth: (d) => (mine(d.mover) ? 3 : far ? 1 : 1.5),
        widthUnits: "pixels",
        billboard: true,
      }),
      // From the last report to our guess. Lighter than the trail, because it is a guess.
      new LineLayer<Shown>({
        id: "guess",
        ...under,
        data: inSeat ? [] : airborne,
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
        data: airborne,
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
      new SimpleMeshLayer<Shown>({
        ...planes,
        id: "darts",
        visible: far,
        mesh: dartMesh as never,
        // Arrows lie flat.
        getOrientation: (d: Shown): [number, number, number] => [0, -d.heading, 0],
        sizeScale: 0.95,
        material: { ambient: 0.85, diffuse: 0.35, shininess: 1, specularColor: [0, 0, 0] },
      }),
      new SimpleMeshLayer<Shown>({
        ...planes,
        id: "planes",
        visible: !far,
        mesh: planeMesh as never,
        material: { ambient: 0.7 + 0.2 * dark, diffuse: 0.5, shininess: 20, specularColor: [40, 40, 50] },
      }),
      ...this.modelLayers([...near], grow),
    ];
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
    const alt = Math.max(p.alt, land + 3);

    let goal: Shot;
    let tilt = 0;
    const seat = this.seated;
    if (seat) {
      const { forward, up } = this.inside.gaze;
      const look = toWorld(me, forward);
      goal = { off: [0, 0, 0], look };
      tilt = lean(look, toWorld(me, up));
    } else {
      const { metres, side, above } = this.chase;
      const away = arrow(this.camHeading + 180 + side, above);
      goal = { off: scale(away, metres), look: scale(away, -1) };
    }

    // On the way there: closer in even steps, turning as we go.
    let k = 1;
    let fov = seat ? SEAT_FOV[seat] : FOV;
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
    this.arrived = k;
    const off: Vec = [goal.off[0], goal.off[1], Math.max(goal.off[2], land + (seat ? 3 : 8) - alt)];
    this.shot = { off, look: goal.look };
    this.setFrame(fov, seat === "cockpit" ? SPARE : 1, tilt * k);

    const east = 111_320 * Math.cos(p.lat * RAD);
    const place = (v: Vec) => ({ ll: new maplibregl.LngLat(p.lon + v[0] / east, p.lat + v[1] / 111_320), alt: alt + v[2] });
    // The map leaves out anything much closer than the point it looks at.
    const reach = Math.max(size(off), seat ? FAR * k ** 6 : 1);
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
    this.sunAt = this.light === "auto" ? sunArrow(p.lat, p.lon, now) : unit([0.5, -0.45, 0.75]);
    const day = 1 - this.night;
    this.lights = new LightingEffect({
      sky: new AmbientLight({ color: [235, 240, 255], intensity: 0.62 + 0.28 * day }),
      sun: new DirectionalLight({
        color: [255, 246, 232], intensity: 0.2 + 1.15 * day,
        direction: this.sunAt[2] > 0.02 ? [-this.sunAt[0], -this.sunAt[1], -this.sunAt[2]] : [-0.3, 0.3, -1],
      }),
    });
  }

  private drawSeat(seat: Seat, m: Mover, now: number, ms: number): void {
    const { climb } = pose(m.report, now);
    const me: Axes = axes(this.camHeading, climb, this.camBank);
    const k = this.arrived;
    this.inside.draw({
      axes: me, sun: this.sunAt, day: 1 - this.night, fov: SEAT_FOV[seat], ms,
      opacity: k >= 1 ? 1 : Math.max(0, (k - 0.93) / 0.07),
      colour: this.colours.picked,
      dials: () => this.dials(m, now, climb),
    });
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
      shape: KINDS[kindOf(r.type)].name, speed: r.speed, alt: r.alt === undefined ? undefined : p.alt,
      vrate: r.vrate, heading: r.track, climb, bank: this.camBank, age: now - r.t, ring: this.ringOf(m, now), near,
    };
  }
}
