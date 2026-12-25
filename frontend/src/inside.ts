/**
 * The view from a seat. Draws the cabin or cockpit, and our own wing, on a clear sheet over
 * the map. The map cannot do this itself: it cannot draw things closer than a few metres.
 */

import { add, type Axes, cross, scale, toBody, unit, type Vec, arrow } from "./attitude";
import { type Dials, drawFacts, drawFlight, drawNear, drawSet, SCREEN } from "./dials";
import { type Kind, loadModel, type Mesh, type Model } from "./models";

export type Seat = "window" | "cockpit";

/** Middle of the passenger's window, in the model's own metres: right, ahead, up. */
const WINDOW: Record<Kind, Vec> = {
  narrow: [1.76, -1.5, 0.68], wide: [2.74, -2.6, 0.88], prop: [1.24, -3.6, 0.45],
  bizjet: [0.94, -1.7, 0.36], heli: [0.86, 0.1, 0.35],
};
/** A passenger looks a little ahead through the glass. Degrees right of the nose. */
const AHEAD = 72;
/** Wing tips, for the lights that all aircraft carry: red on the left, green on the right. */
const TIP: Record<Kind, Vec> = {
  narrow: [17.7, -3.6, 1.35], wide: [32.0, -6.2, 2.7], prop: [13.45, 1.4, 1.8], bizjet: [9.0, -2.9, 0.1], heli: [1.28, -5.7, 0.8],
};

/** Eyes of someone on the spare seat, in the middle and behind both pilots: right, ahead, up. */
const BEHIND: Vec = [0.53, -0.38, 0.13];

/** Distance between windows, between rows of seats, and where the floor is, in metres. */
const [BAY, ROW, FLOOR] = [0.533, 0.84, -1.13];
/** The model's cabin runs from the window to its middle, this far in. */
const HALF = 1.76;
/** How far each column of seats is from the viewer's window. */
const SEATS: Record<Kind, number[]> = {
  narrow: [0.4, 0.9, 1.4, 2.12, 2.62, 3.12],
  wide: [0.4, 0.9, 1.4, 2.24, 2.74, 3.24, 4.08, 4.58, 5.08],
  prop: [0.38, 0.86, 1.62, 2.1], bizjet: [0.42, 1.46], heli: [0.42, 1.3],
};

const MESH_VS = `#version 300 es
layout(location=0) in vec3 position; layout(location=1) in vec3 normal; layout(location=2) in vec3 colour;
uniform mat4 view; uniform vec3 offset; uniform vec3 flip;
out vec3 vNormal; out vec3 vColour; out vec3 vAt;
void main() {
  vec3 p = position * flip + offset;
  vNormal = normal * flip; vColour = colour; vAt = p;
  gl_Position = view * vec4(p, 1.0);
}`;
const MESH_FS = `#version 300 es
precision highp float;
in vec3 vNormal; in vec3 vColour; in vec3 vAt;
uniform vec3 eye; uniform vec3 sun; uniform vec3 up; uniform vec3 tint; uniform float day; uniform float room; uniform float alpha; uniform vec2 glow; uniform vec3 low; uniform float dim; uniform float deck;
uniform sampler2D screen; uniform float hasScreen; uniform vec4 box;
out vec4 result;
void main() {
  if (hasScreen > 0.5) {
    vec2 uv = vec2((vAt.x - box.x) / box.z, 1.0 - (vAt.z - box.y) / box.w);
    result = vec4(texture(screen, uv).rgb * mix(0.92, 1.0, day), 1.0) * alpha;
    return;
  }
  vec3 n = normalize(vNormal);
  vec3 look = normalize(eye - vAt);
  vec3 c;
  if (room > 0.5) {
    if (room > 1.5) { result = vec4(vColour * mix(1.05, 0.5, day) * mix(1.0, 0.82, 1.0 - deck), 1.0) * alpha; return; }
    // Daylight comes from the windows on the viewer's side, lamplight from above.
    // Both weaken further in. After dark only the dim lamps are left.
    float fall = 1.0 / (1.0 + 0.10 * dot(vAt - eye, vAt - eye));
    float fromSide = 0.5 + 0.5 * dot(n, normalize(vec3(glow, 0.35)));
    float fromTop = 0.5 + 0.5 * n.z;
    vec3 daylight = vec3(0.98, 1.0, 1.04) * (0.80 + 0.30 * fromSide + 0.20 * fromTop) * (0.84 + 0.16 * fall);
    vec3 lamps = vec3(0.46, 0.41, 0.42) * (0.45 + 0.55 * fromTop) * dim;
    // After dark the screens light the faces of the panel and the seats a little.
    float fromScreens = max(dot(n, normalize(vec3(0.53, 0.70, -0.38) - vAt)), 0.0) / (0.5 + 6.0 * dot(vAt - vec3(0.53, 0.70, -0.38), vAt - vec3(0.53, 0.70, -0.38)));
    lamps += deck * vec3(0.10, 0.13, 0.20) * fromScreens;
    c = vColour * mix(lamps, daylight, day);
    // A low sun paints the room orange, on the sides it can reach.
    float reach = smoothstep(0.05, 0.5, dot(normalize(vec3(glow, 0.0)), sun)) ;
    float face = max(dot(n, sun), 0.0) * (0.65 + 0.35 * smoothstep(-0.3, 0.5, n.z)) + 0.26;
    c += vColour * low * face * reach;
    float shine = pow(max(dot(reflect(-look, n), normalize(vec3(glow, 0.5))), 0.0), 24.0);
    c += shine * 0.10 * mix(0.25, 1.0, day);
  } else {
    float sky = 0.5 + 0.5 * dot(n, up);
    vec3 fill = mix(vec3(0.10, 0.12, 0.19), mix(vec3(0.36, 0.38, 0.40), vec3(0.50, 0.55, 0.61), sky), day);
    float lit = max(dot(n, sun), 0.0) * smoothstep(-0.05, 0.12, dot(sun, up));
    vec3 warm = mix(vec3(1.0, 0.55, 0.32), vec3(1.0, 0.96, 0.88), smoothstep(0.0, 0.35, dot(sun, up)));
    c = vColour * tint * (fill + warm * lit * 0.55 * day);
    float rim = pow(1.0 - max(dot(n, look), 0.0), 4.0);
    c += mix(vec3(0.05, 0.07, 0.12), vec3(0.62, 0.74, 0.86), day) * rim * 0.32;
    c += warm * pow(max(dot(reflect(-look, n), sun), 0.0), 60.0) * 0.55 * day;
  }
  result = vec4(c, 1.0) * alpha;
}`;
const LAMP_VS = `#version 300 es
uniform mat4 view; uniform vec3 at; uniform float px;
void main() { gl_Position = view * vec4(at, 1.0); gl_PointSize = px; }`;
const LAMP_FS = `#version 300 es
precision mediump float; uniform vec3 glow; out vec4 result;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float k = exp(-d * d * 22.0) + 0.22 * exp(-d * d * 4.0) * max(0.0, 1.0 - d);
  result = vec4(glow * k, k * 0.6);
}`;

interface Part {
  vao: WebGLVertexArrayObject;
  count: number;
  /** Smallest x and z, and the width and height. Used to lay a picture on a screen. */
  box: [number, number, number, number];
}
type Loaded = Record<string, Part>;

/** Column by column, as WebGL wants it. */
function camera(eye: Vec, forward: Vec, up: Vec, fov: number, aspect: number): Float32Array {
  const [near, far] = [0.02, 160];
  const r = unit(cross(forward, up));
  const u = cross(r, forward);
  const f = 1 / Math.tan((fov * Math.PI) / 360);
  const move = (a: Vec) => -(a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2]);
  const [a, b] = [(far + near) / (near - far), (2 * far * near) / (near - far)];
  const depth = -move(forward);
  return new Float32Array([
    (r[0] * f) / aspect, u[0] * f, -forward[0] * a, forward[0],
    (r[1] * f) / aspect, u[1] * f, -forward[1] * a, forward[1],
    (r[2] * f) / aspect, u[2] * f, -forward[2] * a, forward[2],
    (move(r) * f) / aspect, move(u) * f, depth * a + b, -depth,
  ]);
}

export interface Scene {
  axes: Axes;
  /** Light of a low sun: orange around sunrise and sunset, otherwise nothing. */
  low: Vec;
  /** Arrow to the sun in the world, and 1 for day or 0 for night. */
  sun: Vec;
  day: number;
  fov: number;
  opacity: number;
  colour: readonly [number, number, number];
  dials: () => Dials;
  ms: number;
}

export class Inside {
  readonly canvas = document.createElement("canvas");
  seat: Seat = "window";
  /** 1 is the right side of the aircraft, -1 the left. */
  side: 1 | -1 = 1;
  /** Where the viewer looks: degrees right of the nose, and above level. */
  yaw = 0;
  tip = 0;
  /** In the cockpit: on the spare seat behind both pilots, or in the left pilot's seat. */
  behind = true;
  /** Metres from the eye to the window. */
  gap = 0.5;
  kind: Kind = "narrow";
  /** Dots drawn per pixel. */
  ratio = Math.min(devicePixelRatio, 2);
  private gl: WebGL2RenderingContext | null = null;
  private mesh!: WebGLProgram;
  private lamp!: WebGLProgram;
  private readonly at = new Map<string, WebGLUniformLocation | null>();
  private readonly have = new Map<string, Loaded>();
  private readonly asked = new Set<string>();
  private readonly pages: { canvas: HTMLCanvasElement; texture: WebGLTexture }[] = [];
  private drawnAt = -1e9;
  private shown = false;

  constructor(private readonly ready: () => void) {
    this.canvas.id = "inside";
    this.canvas.hidden = true;
    this.canvas.setAttribute("aria-hidden", "true");
    // Everything on the card is gone after this. Start again at the next frame.
    this.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.gl = null;
      this.have.clear();
      this.asked.clear();
      this.at.clear();
      this.pages.length = 0;
    });
  }

  /** Sit down. Models download only when they are first needed. */
  sit(seat: Seat, kind: Kind): void {
    this.seat = seat;
    this.kind = kind;
    this.centre();
  }

  centre(): void {
    // On a tall screen, sit back a little so the window frame is in view.
    this.gap = innerWidth < innerHeight ? 0.72 : 0.5;
    [this.yaw, this.tip] = this.seat === "window" ? [this.side * AHEAD, -8] : [0, this.behind ? -9 : -7];
  }

  swap(): void {
    if (this.seat === "cockpit") {
      this.behind = !this.behind;
      return this.centre();
    }
    this.side = this.side === 1 ? -1 : 1;
    this.yaw = -this.yaw;
  }

  look(right: number, up: number): void {
    const [a, b] = this.seat === "window" ? [-20, 160] : [-105, 115];
    const yaw = this.yaw + right;
    this.yaw = this.seat === "window" && this.side === -1
      ? Math.min(-a, Math.max(-b, yaw)) : Math.min(b, Math.max(a, yaw));
    this.tip = Math.min(this.seat === "cockpit" ? 60 : 40, Math.max(-52, this.tip + up));
  }

  leanIn(times: number): void {
    if (this.seat === "window") this.gap = Math.min(0.72, Math.max(0.24, this.gap * times));
  }

  /** The view direction and the top of the viewer's head, on the aircraft's own axes. */
  get gaze(): { forward: Vec; up: Vec } {
    return { forward: arrow(this.yaw, this.tip), up: arrow(this.yaw, this.tip + 90) };
  }

  hide(): void {
    if (!this.shown) return;
    this.shown = false;
    this.canvas.hidden = true;
  }

  /** True once the room is on screen. The wing may still be on its way. */
  get complete(): boolean {
    return this.have.has(this.seat === "window" ? "cabin" : "cockpit") && (this.seat === "cockpit" || this.have.has(this.kind));
  }

  draw(s: Scene): void {
    const gl = this.start();
    if (!gl) return;
    const room = this.want(this.seat === "window" ? "cabin" : "cockpit");
    const plane = this.want(this.kind);
    if (!room || s.opacity <= 0.001) return this.hide();
    if (!this.shown) {
      this.shown = true;
      this.canvas.hidden = false;
    }
    const [w, h] = [Math.round(innerWidth * this.ratio), Math.round(innerHeight * this.ratio)];
    if (this.canvas.width !== w || this.canvas.height !== h) [this.canvas.width, this.canvas.height] = [w, h];
    this.canvas.style.opacity = String(s.opacity);

    const { forward, up } = this.gaze;
    const window = this.seat === "window";
    const eye: Vec = window ? [-this.gap * this.side, -this.gap / Math.tan((AHEAD * Math.PI) / 180), 0.05] : this.behind ? BEHIND : [0, 0, 0];
    const view = camera(eye, forward, up, s.fov, w / h);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.mesh);
    gl.uniformMatrix4fv(this.u("view"), false, view);
    gl.uniform3fv(this.u("eye"), eye);
    gl.uniform3fv(this.u("sun"), toBody(s.axes, s.sun));
    gl.uniform3fv(this.u("up"), toBody(s.axes, [0, 0, 1]));
    gl.uniform1f(this.u("day"), s.day);
    gl.uniform1f(this.u("hasScreen"), 0);
    gl.uniform3fv(this.u("low"), s.low);
    gl.uniform1f(this.u("dim"), window ? 0.55 : 0.2);
    gl.uniform1f(this.u("deck"), window ? 0 : 1);

    if (window && plane) {
      const [x, y, z] = WINDOW[this.kind];
      const offset: Vec = [-x * this.side, -y, -z];
      gl.uniform1f(this.u("room"), 0);
      gl.uniform3f(this.u("flip"), 1, 1, 1);
      gl.uniform3fv(this.u("offset"), offset);
      gl.enable(gl.CULL_FACE);
      const paint = (name: string, tint: Vec, alpha: number) => {
        const part = plane[name];
        if (!part) return;
        gl.uniform3fv(this.u("tint"), tint);
        gl.uniform1f(this.u("alpha"), alpha);
        gl.bindVertexArray(part.vao);
        gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, 0);
      };
      paint("body", [1, 1, 1], 1);
      paint("accent", scale(s.colour, 1 / 255), 1);
      // The blur of the blades. It must not hide what is behind it.
      gl.depthMask(false);
      paint("disc", [1, 1, 1], 0.13);
      gl.depthMask(true);
      gl.disable(gl.CULL_FACE);
      if (s.day < 0.6) this.lamps(gl, view, offset, s, h);
      gl.useProgram(this.mesh);
    }

    gl.uniform1f(this.u("alpha"), 1);
    gl.uniform1f(this.u("room"), 1);
    if (window) this.cabin(gl, room);
    else {
      gl.uniform2f(this.u("glow"), 0, 1);
      this.put(gl, room.body, [0, 0, 0], [1, 1, 1]);
      this.put(gl, room.seat, [1.06, 0, 0], [1, 1, 1]);
      // Our own seat would be in the way when we sit in it.
      if (this.behind) this.put(gl, room.seat, [0, 0, 0], [1, 1, 1]);
      gl.uniform1f(this.u("room"), 2);
      this.put(gl, room.lit, [0, 0, 0], [1, 1, 1]);
      this.screens(gl, room, s);
    }
    gl.bindVertexArray(null);
  }

  private put(gl: WebGL2RenderingContext, part: Part | undefined, offset: Vec, flip: Vec): void {
    if (!part) return;
    gl.uniform3fv(this.u("offset"), offset);
    gl.uniform3fv(this.u("flip"), flip);
    gl.bindVertexArray(part.vao);
    gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, 0);
  }

  /** The whole cabin, from one window section and one seat. x runs outwards on the viewer's side. */
  private cabin(gl: WebGL2RenderingContext, room: Loaded): void {
    const s = this.side;
    const width = WINDOW[this.kind][0] * 2;
    gl.uniform2f(this.u("glow"), s, 0);
    // Both walls. The far one is the same section, turned round.
    for (const pass of [1, 2]) {
      gl.uniform1f(this.u("room"), pass);
      const part = pass === 1 ? room.bay : room.glow;
      for (let k = -8; k <= 10; k++) {
        this.put(gl, part, [0, k * BAY, 0], [s, 1, 1]);
        this.put(gl, part, [-width * s, k * BAY, 0], [-s, 1, 1]);
      }
    }
    gl.uniform1f(this.u("room"), 1);
    const gap = width - 2 * HALF;
    if (gap > 0) for (let k = -8; k <= 10; k++) this.put(gl, room.mid, [(-width / 2) * s, k * BAY, 0], [gap * 1.02, 1, 1]);
    this.put(gl, room.body, [0, 0, 0], [(s * width) / (2 * HALF), 1, 1]);
    for (let row = -4; row <= 6; row++) {
      for (const x of SEATS[this.kind]) {
        // The viewer's own seat is left out, or its headrest would be in the way.
        if (row === 0 && x === SEATS[this.kind][0]) continue;
        this.put(gl, room.seat, [-x * s, row * ROW - 0.3, FLOOR], [s, 1, 1]);
      }
    }
  }

  private lamps(gl: WebGL2RenderingContext, view: Float32Array, offset: Vec, s: Scene, h: number): void {
    const [x, y, z] = TIP[this.kind];
    const at = add([x * this.side, y, z], offset);
    gl.useProgram(this.lamp);
    gl.uniformMatrix4fv(this.u("lamp.view"), false, view);
    gl.uniform3fv(this.u("lamp.at"), at);
    gl.depthMask(false);
    const dim = 1 - s.day / 0.6;
    const light = (glow: Vec, px: number) => {
      gl.uniform3fv(this.u("lamp.glow"), scale(glow, dim));
      gl.uniform1f(this.u("lamp.px"), px * h);
      gl.drawArrays(gl.POINTS, 0, 1);
    };
    light(this.side === 1 ? [0.25, 1, 0.5] : [1, 0.22, 0.2], 0.075);
    // A white double flash each second and a half. Kept steady for people who ask for less motion.
    const beat = s.ms % 1500;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!calm && (beat < 60 || (beat > 150 && beat < 210))) light([1, 1, 1], 0.16);
    gl.depthMask(true);
  }

  private screens(gl: WebGL2RenderingContext, room: Loaded, s: Scene): void {
    if (s.ms - this.drawnAt > 200) {
      this.drawnAt = s.ms;
      const d = s.dials();
      [drawFlight, drawNear, drawFacts, drawSet].forEach((draw, i) => {
        const page = this.pages[i];
        draw(page.canvas.getContext("2d")!, d);
        gl.bindTexture(gl.TEXTURE_2D, page.texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, page.canvas);
        gl.generateMipmap(gl.TEXTURE_2D);
      });
    }
    gl.uniform1f(this.u("hasScreen"), 1);
    [0, 1, 2, 1, 0, 3].forEach((page, i) => {
      const part = room[`screen${i}`];
      if (!part) return;
      gl.bindTexture(gl.TEXTURE_2D, this.pages[page].texture);
      gl.uniform4fv(this.u("box"), part.box);
      gl.bindVertexArray(part.vao);
      gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, 0);
    });
    gl.uniform1f(this.u("hasScreen"), 0);
  }

  /** Uniforms of the main program, or of the lamp program with "lamp." in front. */
  private u(name: string): WebGLUniformLocation | null {
    let at = this.at.get(name);
    if (at === undefined) {
      const lamp = name.startsWith("lamp.");
      at = this.gl!.getUniformLocation(lamp ? this.lamp : this.mesh, lamp ? name.slice(5) : name);
      this.at.set(name, at);
    }
    return at;
  }

  private want(name: Kind | "cabin" | "cockpit"): Loaded | undefined {
    const got = this.have.get(name);
    if (got || this.asked.has(name)) return got;
    this.asked.add(name);
    loadModel(name).then((m) => {
      if (this.gl) this.have.set(name, this.upload(this.gl, m));
      this.ready();
    }, () => {
      // Without the model the plain view still works. Try again in a while.
      setTimeout(() => this.asked.delete(name), 5000);
    });
    return undefined;
  }

  private start(): WebGL2RenderingContext | null {
    if (this.gl) return this.gl;
    const gl = this.canvas.getContext("webgl2", { alpha: true, antialias: devicePixelRatio < 2, premultipliedAlpha: true });
    if (!gl || gl.isContextLost()) return null;
    const build = (vs: string, fs: string) => {
      const p = gl.createProgram()!;
      for (const [kind, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
        const sh = gl.createShader(kind)!;
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? "Shader failed");
        gl.attachShader(p, sh);
      }
      gl.linkProgram(p);
      return p;
    };
    this.mesh = build(MESH_VS, MESH_FS);
    this.lamp = build(LAMP_VS, LAMP_FS);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (let i = 0; i < 4; i++) {
      const canvas = document.createElement("canvas");
      canvas.width = i === 3 ? SCREEN * 2 : SCREEN;
      canvas.height = i === 3 ? 48 : SCREEN;
      const texture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.pages.push({ canvas, texture });
    }
    this.drawnAt = -1e9;
    this.gl = gl;
    return gl;
  }

  private upload(gl: WebGL2RenderingContext, model: Model): Loaded {
    const out: Loaded = {};
    for (const [name, m] of Object.entries(model) as [string, Mesh][]) {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      [m.position, m.normal, m.colour].forEach((data, i) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 0, 0);
      });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.index, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let i = 0; i < m.position.length; i += 3) {
        x0 = Math.min(x0, m.position[i]);
        x1 = Math.max(x1, m.position[i]);
        z0 = Math.min(z0, m.position[i + 2]);
        z1 = Math.max(z1, m.position[i + 2]);
      }
      out[name] = { vao, count: m.index.length, box: [x0, z0, x1 - x0, z1 - z0] };
    }
    return out;
  }
}
