/** The 3D map: terrain, aircraft, halos, trails and cameras. */

import type { Color, Layer } from "@deck.gl/core";
import { LineLayer, PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { SimpleMeshLayer } from "@deck.gl/mesh-layers";
import maplibregl from "maplibre-gl";
import { style } from "./basemap";
import type { Source } from "./feed";
import { errorRadius, freshness, type Mover, move, turnBetween } from "./motion";
import { dartMesh, planeMesh } from "./plane";
import type { RoutesData } from "./routes";
import { darkness, sunHeight } from "./sun";
import { heightColour, isDark, type LightMode, paintMap, type Palette, palette, type RGB, settle } from "./theme";

export type View = "tilt" | "top" | "follow" | "cockpit";

/** Length of an airliner on screen, in pixels, when its true size would be smaller. */
const planePx = (zoom: number) => Math.min(34, Math.max(13, 13 + (zoom - 4) * 5));
const PLANE_M = 40;
const HOME: maplibregl.LngLatBoundsLike = [[68.5, 7.5], [95, 34]];
/** India and its neighbours. Further out there is no data, only large map tiles to download. */
const LIMITS: maplibregl.LngLatBoundsLike = [[48, -10], [118, 48]];
/** Below this zoom aircraft are drawn as flat arrows. Models would melt into one another. */
const DART_ZOOM = 6.2;

interface Shown {
  mover: Mover;
  at: [number, number, number];
  heading: number;
  alpha: number;
  halo: number;
  picked: boolean;
  colour: RGB;
}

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
  private chaseKm = 5;
  private camHeading = 0;
  private camAt = 0;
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
    });
    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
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
      const hit = this.overlay.pickObject({
        x: e.point.x,
        y: e.point.y,
        radius: reach,
        layerIds: ["planes", "darts"],
      });
      this.onPick((hit?.object as Shown | undefined)?.mover.report.hex ?? null);
    });
    this.map.on("zoom", () => this.setTerrain());
    this.map.on("move", () => {
      this.dirty = true;
    });
    this.map.getCanvas().addEventListener("wheel", (e) => {
      if (this.view !== "follow") return;
      this.chaseKm = Math.min(80, Math.max(0.4, this.chaseKm * Math.exp(e.deltaY * 0.0015)));
    }, { passive: true });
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
    if (night === this.night) return;
    this.night = night;
    this.colours = palette(night);
    paintMap(this.map, night);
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
    return this.view === "follow" || this.view === "cockpit";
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
    if ((view === "follow" || view === "cockpit") && !target) return;
    const was = this.riding;
    this.view = view;
    const hands = [
      this.map.dragPan, this.map.dragRotate, this.map.scrollZoom, this.map.touchZoomRotate,
      this.map.touchPitch, this.map.doubleClickZoom, this.map.keyboard,
    ];
    if (this.riding) {
      this.map.stop();
      for (const h of hands) h.disable();
      // Let the camera sit at the aircraft's height instead of on the ground.
      this.map.setCenterClampedToGround(false);
      this.camHeading = target!.heading(this.feed.now());
      this.chaseKm = 5;
      this.setTerrain();
    } else {
      if (was) {
        for (const h of hands) h.enable();
        this.map.setCenterClampedToGround(true);
      }
      const p = target?.place(this.feed.now());
      const change = {
        pitch: view === "top" ? 0 : 50,
        bearing: 0,
        padding: { top: 0, bottom: 0, left: 0, right: 0 },
        ...(was && p ? { center: [p.lon, p.lat] as [number, number], zoom: 8 } : {}),
      };
      this.map.easeTo({ ...change, duration: this.calm || was ? 0 : 900 });
      this.setTerrain();
    }
    this.dirty = true;
    this.onView(view);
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
    return this.view !== "cockpit" && metres > this.planeLength() * 0.6;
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

    const expire = this.feed.meta?.expire_s ?? 300;
    const shown: Shown[] = [];
    this.trails = [];
    for (const mover of this.feed.aircraft.values()) {
      const p = mover.place(now);
      const r = mover.report;
      const age = now - r.t;
      const picked = r.hex === this.picked;
      shown.push({
        mover,
        at: [p.lon, p.lat, p.alt * this.stretch],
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
    this.overlay.setProps({ layers: this.layers(shown) });
  }

  private layers(shown: Shown[]): Layer[] {
    const stretch = this.stretch;
    const size = this.planeLength();
    const far = !this.riding && this.map.getZoom() < DART_ZOOM;
    const { ink, picked: pink } = this.colours;
    const dark = this.night;
    // Keep place names readable on top of the aircraft.
    const under = { beforeId: "towns" };
    const inCockpit = this.view === "cockpit";
    const airborne = shown.filter((d) => !d.mover.report.ground && !(inCockpit && d.picked));
    const visible = inCockpit ? shown.filter((d) => !d.picked) : shown;
    const mine = (m: Mover) => m.report.hex === this.picked;
    const colour = (c: RGB, a: number): Color => [c[0], c[1], c[2], a];
    // Live trails step back while a whole day of paths is on the map.
    const quiet = this.routes ? 0.35 : 1;
    const planes = {
      ...under,
      data: visible,
      pickable: true,
      getPosition: (d: Shown) => d.at,
      getOrientation: (d: Shown): [number, number, number] => [0, -d.heading, 0],
      getColor: (d: Shown) => colour(d.colour, 255 * d.alpha),
    };

    return [
      ...this.routeLayers(),
      // From far away the lines to the ground are only clutter. Keep the selected one.
      new LineLayer<Shown>({
        id: "stalks",
        ...under,
        data: far ? airborne.filter((d) => d.picked) : airborne,
        getSourcePosition: (d) => [d.at[0], d.at[1], 0],
        getTargetPosition: (d) => d.at,
        getColor: (d) => (d.picked ? colour(pink, 200) : colour(ink, 70 * d.alpha)),
        getWidth: (d) => (d.picked ? 1.5 : 1),
      }),
      new PathLayer<{ mover: Mover; path: [number, number, number][] }>({
        id: "trails",
        ...under,
        data: this.trails,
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
        data: airborne,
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
        getFillColor: (d) => colour(pink, d.picked ? 45 : 16),
        getLineColor: (d) => colour(pink, d.picked ? 230 : 90),
        parameters: { depthWriteEnabled: false },
      }),
      new SimpleMeshLayer<Shown>({
        ...planes,
        id: "darts",
        visible: far,
        mesh: dartMesh as never,
        sizeScale: size * 0.95,
        material: { ambient: 0.85, diffuse: 0.35, shininess: 1, specularColor: [0, 0, 0] },
      }),
      new SimpleMeshLayer<Shown>({
        ...planes,
        id: "planes",
        visible: !far,
        mesh: planeMesh as never,
        sizeScale: this.view === "follow" ? size * 1.8 : size,
        material: { ambient: 0.7 + 0.2 * dark, diffuse: 0.5, shininess: 20, specularColor: [40, 40, 50] },
      }),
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
    const none = { top: 0, bottom: 0, left: 0, right: 0 };
    if (innerWidth > 760) return none;
    const box = (id: string) => document.getElementById(id)?.getBoundingClientRect();
    const tops = ["strip", "tour", "tools"].map(box).filter((b) => b?.height).map((b) => b!.top);
    const top = box("block")?.bottom ?? 0;
    const bottom = innerHeight - Math.min(innerHeight, ...tops);
    // On a very short screen there is no free part. Then the middle is as good as anywhere.
    return innerHeight - top - bottom > 90 ? { ...none, top, bottom } : none;
  }

  /** Place the camera behind the aircraft, or at its nose. */
  private ride(m: Mover, now: number, ms: number): void {
    const p = m.place(now);
    const dt = Math.min(0.5, (ms - this.camAt) / 1000);
    this.camAt = ms;
    this.camHeading += turnBetween(this.camHeading, m.heading(now)) * (1 - Math.exp(-dt / 0.8));
    const h = this.camHeading;
    const at = (bearing: number, metres: number, alt: number) => {
      const [lat, lon] = move(p.lat, p.lon, bearing, metres);
      return { ll: new maplibregl.LngLat(lon, lat), alt };
    };
    // Keep the camera above the terrain when the aircraft is low.
    const floor = (this.map.queryTerrainElevation([p.lon, p.lat]) ?? 0) + 60;
    let from: { ll: maplibregl.LngLat; alt: number };
    let to: { ll: maplibregl.LngLat; alt: number };
    if (this.view === "cockpit") {
      from = at(h, 0, Math.max(p.alt, floor));
      to = at(h, 12_000, from.alt - 2_600);
    } else {
      const back = this.chaseKm * 1000;
      to = at(h, 0, p.alt);
      from = at(h + 180, back * 0.9, Math.max(p.alt + back * 0.42, floor));
    }
    this.map.jumpTo({
      ...this.map.calculateCameraOptionsFromTo(from.ll, from.alt, to.ll, to.alt),
      padding: this.clear(),
    });
  }
}
