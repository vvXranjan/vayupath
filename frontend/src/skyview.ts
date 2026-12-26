/**
 * Point a phone at the sky and see the names of the aircraft there. Uses the phone's compass and
 * tilt, and its camera if allowed. Without sensors, drag to look around.
 */

import { cross, dot, size, unit, type Vec } from "./attitude";
import { arrowTo, moonAt } from "./heavens";
import type { Mover } from "./motion";
import { compass } from "./overhead";
import { sunArrow } from "./sun";

const RAD = Math.PI / 180;
/** Height of the picture in degrees. Most phone cameras are close to this. */
const FOV = 62;
const FAR_M = 120_000;

export interface Gaze {
  forward: Vec;
  up: Vec;
}

/**
 * Which way the back of the phone points, in the world (east, north, up). Angles as the browser
 * gives them, and how far the screen itself is turned.
 */
export function gazeOf(alpha: number, beta: number, gamma: number, screen = 0): Gaze {
  const [a, b, g, s] = [alpha * RAD, beta * RAD, gamma * RAD, screen * RAD];
  const [ca, sa, cb, sb, cg, sg] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(g), Math.sin(g)];
  // The phone's own axes in the world: right edge, top edge, and out of the glass
  const x: Vec = [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg, -cb * sg];
  const y: Vec = [-sa * cb, ca * cb, sb];
  const z: Vec = [ca * sg + sa * sb * cg, sa * sg - ca * sb * cg, cb * cg];
  const up: Vec = [0, 1, 2].map((i) => x[i] * Math.sin(s) + y[i] * Math.cos(s)) as unknown as Vec;
  return { forward: [-z[0], -z[1], -z[2]], up };
}

/** Turn a gaze around the vertical, to correct a compass that is off. */
export function turned({ forward, up }: Gaze, degrees: number): Gaze {
  const [c, s] = [Math.cos(degrees * RAD), Math.sin(degrees * RAD)];
  const t = (v: Vec): Vec => [v[0] * c + v[1] * s, -v[0] * s + v[1] * c, v[2]];
  return { forward: t(forward), up: t(up) };
}

/** Where a direction is on the screen, or null when it is behind us. */
export function onScreen(way: Vec, g: Gaze, w: number, h: number, fov = FOV): [number, number] | null {
  const z = dot(way, g.forward);
  if (z < 0.05) return null;
  const right = unit(cross(g.forward, g.up));
  const f = h / 2 / Math.tan((fov / 2) * RAD);
  return [w / 2 + (dot(way, right) / z) * f, h / 2 - (dot(way, g.up) / z) * f];
}

export interface Spot {
  hex: string;
  name: string;
  way: Vec;
  metres: number;
  height: number;
}

export function spots(here: { lat: number; lon: number }, movers: Iterable<Mover>, now: number): Spot[] {
  const out: Spot[] = [];
  const east = 111_320 * Math.cos(here.lat * RAD);
  for (const m of movers) {
    if (m.report.ground || m.report.alt === undefined) continue;
    const p = m.place(now);
    const at: Vec = [(p.lon - here.lon) * east, (p.lat - here.lat) * 111_320, p.alt];
    const metres = size(at);
    if (!(metres < FAR_M) || metres < 1 || at[2] <= 0) continue;
    out.push({ hex: m.report.hex, name: m.report.callsign ?? m.report.hex, way: unit(at), metres, height: p.alt });
  }
  return out.sort((a, b) => a.metres - b.metres).slice(0, 40);
}

type CompassEvent = DeviceOrientationEvent & { webkitCompassHeading?: number };

export class SkyView {
  open = false;
  private readonly box = document.getElementById("sky")!;
  private readonly canvas = document.getElementById("sky-canvas") as HTMLCanvasElement;
  private readonly video = document.getElementById("sky-video") as HTMLVideoElement;
  private readonly note = document.getElementById("sky-note")!;
  private gaze: Gaze = { forward: [0, 0.97, 0.26], up: [0, -0.26, 0.97] };
  /** Used without sensors: compass direction and height of the middle of the screen. */
  private hand = { yaw: 0, tip: 18 };
  private sensors = false;
  private fix = 0;
  /** What to add to an iPhone's angle to make it a compass direction. */
  private north: number | null = null;
  private stream: MediaStream | null = null;
  private frame = 0;
  private drawn: { hex: string; x: number; y: number }[] = [];

  constructor(
    private readonly data: () => { here: { lat: number; lon: number }; movers: Iterable<Mover>; now: number },
    private readonly pick: (hex: string) => void,
  ) {
    document.getElementById("sky-close")!.addEventListener("click", () => this.stop());
    document.getElementById("sky-camera")!.addEventListener("click", () => void this.camera());
    addEventListener("keydown", (e) => {
      if (!this.open) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        return this.stop();
      }
      const step = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] }[e.key];
      if (step) {
        e.preventDefault();
        this.nudge(step[0], step[1]);
      }
    }, true);
    let from: { x: number; y: number; moved: number } | null = null;
    this.canvas.addEventListener("pointerdown", (e) => {
      from = { x: e.clientX, y: e.clientY, moved: 0 };
      this.canvas.setPointerCapture?.(e.pointerId);
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (!from) return;
      const k = FOV / innerHeight;
      const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
      from = { x: e.clientX, y: e.clientY, moved: from.moved + Math.abs(dx) + Math.abs(dy) };
      this.nudge(-dx * k, dy * k);
    });
    this.canvas.addEventListener("pointerup", (e) => {
      if (from && from.moved < 8) this.tap(e.clientX, e.clientY);
      from = null;
    });
    this.canvas.addEventListener("pointercancel", () => (from = null));
  }

  /** Must be called from a click: iPhones and newer Chrome ask for leave to use the sensors only then. */
  async start(): Promise<void> {
    if (this.open) return;
    this.open = true;
    this.box.hidden = false;
    this.sensors = false;
    this.north = null;
    this.fix = 0;
    document.getElementById("sky-close")!.focus();
    this.say();
    this.loop();
    const ask = (window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined)?.requestPermission;
    try {
      if (ask && (await ask()) !== "granted") return this.refused();
    } catch {
      return this.refused();
    }
    // Closed again while the question was on the screen
    if (!this.open) return;
    addEventListener("deviceorientationabsolute", this.moved as EventListener);
    addEventListener("deviceorientation", this.moved as EventListener);
  }

  /** No leave to use the sensors. Newer desktop browsers answer this by themselves. */
  private refused(): void {
    if (this.open) this.say("The motion sensors are not allowed here. Drag to look around, or use the arrow keys.");
  }

  stop(): void {
    if (!this.open) return;
    this.open = false;
    this.box.hidden = true;
    cancelAnimationFrame(this.frame);
    removeEventListener("deviceorientationabsolute", this.moved as EventListener);
    removeEventListener("deviceorientation", this.moved as EventListener);
    this.cameraOff();
    document.getElementById("list-sky")?.focus();
  }

  private readonly moved = (e: CompassEvent): void => {
    let { alpha } = e;
    const { beta, gamma } = e;
    if (alpha === null || beta === null || gamma === null || ![alpha, beta, gamma].every(Number.isFinite)) return;
    if (Number.isFinite(e.webkitCompassHeading)) {
      // Its compass is only clear while the phone lies rather flat. The gyroscope carries it on.
      if (this.north === null || Math.abs(beta) < 50) this.north = 360 - e.webkitCompassHeading! - alpha;
      alpha += this.north;
    } else if (e.type === "deviceorientation" && !e.absolute) return;
    const goal = gazeOf(alpha, beta, gamma, screen.orientation?.angle ?? 0);
    const soft = this.sensors ? 0.25 : 1;
    const mix = (a: Vec, b: Vec): Vec => unit([0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * soft) as unknown as Vec);
    this.gaze = { forward: mix(this.gaze.forward, goal.forward), up: mix(this.gaze.up, goal.up) };
    if (!this.sensors) {
      this.sensors = true;
      this.say();
    }
  };

  private nudge(right: number, up: number): void {
    if (this.sensors) this.fix = (this.fix + right) % 360;
    else {
      this.hand.yaw = (this.hand.yaw + right + 360) % 360;
      this.hand.tip = Math.min(89, Math.max(-30, this.hand.tip + up));
    }
  }

  private look(): Gaze {
    if (this.sensors) return turned(this.gaze, this.fix);
    const [y, t] = [this.hand.yaw * RAD, this.hand.tip * RAD];
    return {
      forward: [Math.sin(y) * Math.cos(t), Math.cos(y) * Math.cos(t), Math.sin(t)],
      up: [-Math.sin(y) * Math.sin(t), -Math.cos(y) * Math.sin(t), Math.cos(t)],
    };
  }

  private async camera(): Promise<void> {
    if (this.stream) return this.cameraOff();
    try {
      const got = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      if (!this.open) return got.getTracks().forEach((t) => t.stop());
      this.stream = got;
      this.video.srcObject = got;
      this.video.hidden = false;
      await this.video.play();
    } catch {
      this.cameraOff();
      this.say("The camera is not available. The names work without it.");
    }
    document.getElementById("sky-camera")!.textContent = this.stream ? "Camera off" : "Camera on";
  }

  private cameraOff(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.video.hidden = true;
    document.getElementById("sky-camera")!.textContent = "Camera on";
  }

  private say(text?: string): void {
    this.note.textContent = text ?? (this.sensors
      ? "Compasses can be 10 to 20 degrees off. Drag sideways until the sun, the moon or an aircraft fits."
      : "Drag to look around, or use the arrow keys. On a phone, turn it to the sky.");
  }

  private tap(x: number, y: number): void {
    const hit = this.drawn.map((d) => ({ d, far: Math.hypot(d.x - x, d.y - y) })).sort((a, b) => a.far - b.far)[0];
    if (!hit || hit.far > 44) return;
    this.stop();
    this.pick(hit.d.hex);
  }

  private readonly loop = (): void => {
    if (!this.open) return;
    this.frame = requestAnimationFrame(this.loop);
    const [w, h, k] = [innerWidth, innerHeight, Math.min(devicePixelRatio, 2)];
    if (this.canvas.width !== Math.round(w * k) || this.canvas.height !== Math.round(h * k)) {
      [this.canvas.width, this.canvas.height] = [Math.round(w * k), Math.round(h * k)];
    }
    const c = this.canvas.getContext("2d")!;
    c.setTransform(k, 0, 0, k, 0, 0);
    this.draw(c, w, h);
  };

  private draw(c: CanvasRenderingContext2D, w: number, h: number): void {
    const { here, movers, now } = this.data();
    const g = this.look();
    c.clearRect(0, 0, w, h);
    if (!this.stream) {
      const sky = c.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#0b1536");
      sky.addColorStop(1, "#22356b");
      c.fillStyle = sky;
      c.fillRect(0, 0, w, h);
    }
    c.font = "14px B612, sans-serif";
    c.textAlign = "center";
    c.lineWidth = 1.5;
    c.strokeStyle = "rgb(255 255 255 / 0.55)";
    // The horizon, with the directions on it
    c.beginPath();
    let on = false;
    for (let d = 0; d <= 360; d += 3) {
      const p = onScreen([Math.sin(d * RAD), Math.cos(d * RAD), 0], g, w, h);
      if (!p) on = false;
      else if (on) c.lineTo(...p);
      else {
        c.moveTo(...p);
        on = true;
      }
    }
    c.stroke();
    const words = (text: string, x: number, y: number, colour: string) => {
      c.lineWidth = 4;
      c.strokeStyle = "rgb(5 10 30 / 0.8)";
      c.strokeText(text, x, y);
      c.fillStyle = colour;
      c.fillText(text, x, y);
    };
    for (let d = 0; d < 360; d += 45) {
      const p = onScreen([Math.sin(d * RAD), Math.cos(d * RAD), 0], g, w, h);
      if (p) words(compass(d), p[0], p[1] + 22, "#c9d6ff");
    }
    const moon = moonAt(now);
    for (const [name, way, colour] of [["Sun", sunArrow(here.lat, here.lon, now), "#ffd35c"], ["Moon", arrowTo(moon.ra, moon.dec, here.lat, here.lon, now), "#e8ecf7"]] as const) {
      const p = way[2] > 0 ? onScreen(way, g, w, h) : null;
      if (!p) continue;
      c.fillStyle = colour;
      c.beginPath();
      c.arc(p[0], p[1], 9, 0, 7);
      c.fill();
      words(name, p[0], p[1] - 16, colour);
    }
    this.drawn = [];
    const taken: [number, number][] = [];
    for (const s of spots(here, movers, now)) {
      const p = onScreen(s.way, g, w, h);
      if (!p || p[0] < -20 || p[0] > w + 20 || p[1] < -20 || p[1] > h + 20) continue;
      const near = Math.max(0.35, 1 - s.metres / 90_000);
      c.globalAlpha = near;
      c.strokeStyle = "#ff9ccb";
      c.lineWidth = 2;
      c.beginPath();
      c.arc(p[0], p[1], 6 + 10 * near, 0, 7);
      c.stroke();
      // Labels step aside for those already there. The nearest aircraft come first.
      let y = p[1] - 22 - 10 * near;
      for (let tries = 0; tries < 12 && taken.some(([a, b]) => Math.abs(a - p[0]) < 92 && Math.abs(b - y) < 34); tries++) y -= 36;
      taken.push([p[0], y]);
      words(s.name, p[0], y - 14, "#ffffff");
      words(`${Math.round(s.metres / 1000)} km, ${(s.height / 1000).toFixed(1)} km up`, p[0], y + 2, "#c9d6ff");
      c.globalAlpha = 1;
      this.drawn.push({ hex: s.hex, x: p[0], y: p[1] });
    }
    this.canvas.setAttribute("aria-label", this.drawn.length ? `${this.drawn.length} aircraft in this part of the sky` : "No aircraft in this part of the sky");
  }
}
