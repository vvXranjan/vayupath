/**
 * Everything outside the window that the map cannot draw: the sky with sun, moon and stars,
 * haze, clouds, and the lights of towns.
 *
 * Real: where the sun, moon and stars are; where Meteosat saw cloud; how bright NASA measured
 * each square of ground at night. Invented: the exact shape of a cloud and the place of each lamp.
 */

import type maplibregl from "maplibre-gl";
import { cross, unit, type Vec } from "./attitude";
import type { SkyColours } from "./heavens";

/** A picture of part of the world, in web map coordinates from 0 to 1: left, top, right, bottom. */
export interface Sheet {
  picture: HTMLCanvasElement;
  box: readonly [number, number, number, number];
  /** Changes when the picture does. */
  version: number;
}
export interface Outside {
  /** Middle of the view in web map coordinates, and the length of one there in metres. */
  at: readonly [number, number];
  world: number;
  /** Metres above the sea of the camera and of the land under it. */
  alt: number;
  land: number;
  look: Vec;
  fov: number;
  aspect: number;
  /** The map's middle is not always the screen's middle. In parts of half the screen. */
  shift: readonly [number, number];
  sun: Vec;
  moon: Vec;
  colours: SkyColours;
  /** 0 by day, 1 at night. */
  night: number;
  stars: Float32Array;
  lights: Sheet | null;
  clouds: Sheet | null;
  /** Metres above the sea of the cloud tops here. */
  cloudTop: number;
  /** Cover reported by the airport below, from 0 to 1. It counts where the satellite sees less. */
  cover: number;
  /** How far one can see near the ground in metres, from the nearest airport. Null when not known. */
  sight: number | null;
  /** An airport has its own lamps, so no invented ones: metres east and north of the camera, and size. */
  spare: readonly [number, number, number];
  dots: number;
}

const CORNERS = `#version 300 es
uniform vec3 look, side, top; uniform vec2 lens, shift; out vec3 ray;
void main() {
  vec2 p = vec2((gl_VertexID & 1) * 4 - 1, (gl_VertexID >> 1) * 4 - 1);
  ray = look + side * (p.x - shift.x) * lens.x + top * (p.y - shift.y) * lens.y;
  gl_Position = vec4(p, 1.0, 1.0);
}`;
const COMMON = `#version 300 es
precision highp float;
in vec3 ray; out vec4 result;
uniform vec3 zenith, middle, away, toward, lit, shade, sun, moon;
uniform float night, alt, land, cloudTop, hasClouds, coverHere, thick, deep; uniform vec2 drift, cloudAt, cloudScale;
uniform sampler2D clouds;
vec3 horizon(vec2 d) {
  float k = 0.5 + 0.5 * dot(normalize(d + 1e-5), normalize(sun.xy + 1e-5));
  // Around sunrise and sunset the glow is a narrow piece of the horizon. At noon it is everywhere.
  return mix(away, toward, pow(k, mix(5.0, 2.0, smoothstep(0.0, 0.4, sun.z))));
}
float noise1(ivec2 p) {
  uvec2 q = uvec2(p) * uvec2(1597334673u, 3812015801u);
  uint n = (q.x ^ q.y) * 1597334673u;
  return float(n >> 8) / 16777215.0;
}
float noise(vec2 p) {
  ivec2 i = ivec2(floor(p)); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(noise1(i), noise1(i + ivec2(1, 0)), f.x), mix(noise1(i + ivec2(0, 1)), noise1(i + ivec2(1, 1)), f.x), f.y);
}
float billow(vec2 p, int n) {
  float sum = 0.0, a = 0.5;
  for (int i = 0; i < n; i++) { sum += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; }
  return sum;
}
/** Mist lies on the ground and gets thinner with height. This is how much a ray is dimmed by it. */
float mistDown(float down) { return thick * deep * (1.0 - exp(-max(alt - land, 1.0) / deep)) / max(down, 1e-4); }
float mistUp(float up) { return thick * deep * exp(-max(alt - land, 0.0) / deep) / max(up, 0.004); }
vec3 mistColour(vec3 low) { return mix(low, vec3(dot(low, vec3(0.33))), 0.35) + night * vec3(0.045, 0.038, 0.030); }
/** Colour and cover of the cloud layer where this ray meets it. en is metres from the camera. */
vec4 cloud(vec2 en, float far, bool above) {
  vec2 uv = cloudAt + en * cloudScale;
  float cover = coverHere * smoothstep(60000.0, 30000.0, far);
  if (hasClouds > 0.5 && all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)))) cover = max(cover, texture(clouds, uv).a);
  if (cover < 0.04) return vec4(0.0);
  vec2 p = (en + drift) / 5200.0;
  int fine = far > 60000.0 ? 3 : 6;
  float d = billow(p, fine);
  float need = mix(0.62, 0.12, smoothstep(0.04, 0.6, cover));
  float a = smoothstep(need, need + 0.2, d);
  // Brighter on the side that faces the sun, as if the puffs stood up.
  float relief = (d - billow(p - normalize(sun.xy + 1e-5) * 0.09, fine)) * 5.0;
  float bright = clamp(0.62 + relief + (d - 0.5) * 0.9, 0.0, 1.0);
  vec3 c = mix(shade, lit, above ? bright * 0.55 : bright);
  return vec4(c, a);
}`;
const SKY = `${COMMON}
void main() {
  vec3 d = normalize(ray);
  float up = max(d.z, 0.0);
  vec3 low = horizon(d.xy);
  vec3 c = mix(low, middle, 1.0 - exp(-up * 7.0));
  c = mix(c, zenith * mix(1.0, 0.72, clamp(alt / 12000.0, 0.0, 1.0)), 1.0 - exp(-up * 2.0));
  float near = max(dot(d, sun), 0.0);
  float here = smoothstep(-0.10, 0.02, sun.z);
  vec3 warm = mix(vec3(1.0, 0.55, 0.22), vec3(1.0, 0.95, 0.84), smoothstep(0.0, 0.35, sun.z));
  c += warm * here * (pow(near, 12.0) * 0.16 + pow(near, 160.0) * 0.4);
  c += vec3(1.0, 0.97, 0.9) * smoothstep(0.99990, 0.99996, near) * smoothstep(-0.012, -0.004, sun.z) * 1.5;
  float round = dot(d, moon);
  if (moon.z > -0.01 && round > 0.98) {
    const float SIZE = 0.0075;  // A little larger than life, or it would be four dots wide
    vec3 east = normalize(cross(moon, vec3(0.0, 0.0, 1.0))), north = cross(east, moon);
    vec2 q = vec2(dot(d, east), dot(d, north)) / SIZE;
    float r = dot(q, q);
    c += vec3(0.75, 0.8, 0.95) * exp(-r * 0.05) * 0.10 * night;
    if (r < 1.0) {
      vec3 n = east * q.x + north * q.y - moon * sqrt(1.0 - r);
      float day = smoothstep(-0.05, 0.15, dot(n, sun));
      vec3 face = vec3(0.98, 0.96, 0.88) * (0.82 + 0.18 * noise(q * 3.0 + 9.0));
      c = mix(c, face, day * mix(0.35, 1.0, night) * smoothstep(1.0, 0.9, r));
    }
  }
  if (cloudTop > alt + 60.0 && up > 0.004) {
    float far = (cloudTop - alt) / up;
    vec4 k = cloud(d.xy / 1.0 * far, far, true);
    c = mix(c, mix(k.rgb, low, 1.0 - exp(-far / 90000.0)), k.a * 0.92);
  }
  c = mix(c, mistColour(low), 1.0 - exp(-mistUp(up)));
  result = vec4(c, 1.0);
}`;
const HAZE = `${COMMON}
uniform float deck;
void main() {
  vec3 d = normalize(ray);
  if (d.z > -0.0005) discard;
  vec3 low = horizon(d.xy);
  float far = (alt - land) / -d.z;
  float fog = 1.0 - exp(-far / mix(170000.0, 100000.0, night));
  fog = max(fog, smoothstep(-0.03, 0.0, d.z)) * 0.96;
  if (deck < 0.5) {
    float mist = 1.0 - exp(-mistDown(-d.z));
    vec3 c = mix(low * fog, mistColour(low), mist);
    result = vec4(c, mist + (1.0 - mist) * fog);
    return;
  }
  float t = (alt - cloudTop) / -d.z;
  vec4 k = cloud(d.xy * t, t, false);
  vec3 top = mix(k.rgb, low, 1.0 - exp(-t / 120000.0));
  result = vec4(top, 1.0) * k.a;
}`;
/** One dot for each cell of a grid laid over the ground. The lamps stay where they are as we fly. */
const LAMPS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D lights; uniform vec3 look, side, top; uniform vec2 lens, shift;
uniform ivec2 first; uniform vec2 rest; uniform int across; uniform float cell, inner, down, dots, night;
uniform vec2 lightAt, lightScale; uniform vec3 spare; uniform float dim;
out vec4 glow;
uint mixUp(uvec2 q) { q *= uvec2(1597334673u, 3812015801u); uint n = (q.x ^ q.y) * 1597334673u; n ^= n >> 15; return n * 2246822519u; }
float part(uint n, int k) { return float((n >> (k * 8)) & 255u) / 255.0; }
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; glow = vec4(0.0);
  ivec2 i = ivec2(gl_VertexID % across, gl_VertexID / across);
  uint n = mixUp(uvec2(first + i)), m = mixUp(uvec2(n, uint(first.x + i.x)));
  vec2 en = (vec2(i) + vec2(part(n, 0), part(n, 1)) - rest) * cell;
  float far = length(en), half_ = float(across) * cell * 0.5;
  float show = smoothstep(half_, half_ * 0.8, far) * (inner > 0.0 ? smoothstep(inner * 0.8, inner, far) : 1.0);
  if (show <= 0.0 || length(en - spare.xy) < spare.z) return;
  vec3 p = vec3(en.x, en.y, -down);
  float z = dot(p, look);
  if (z < 20.0) return;
  vec2 q = vec2(dot(p, side), dot(p, top)) / (z * lens) + shift;
  if (abs(q.x) > 1.05 || abs(q.y) > 1.05) return;
  vec2 uv = lightAt + en * lightScale;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return;
  vec3 seen = texture(lights, uv).rgb;
  float l = max(seen.r, max(seen.g, seen.b));
  // The picture's darkest tones are land in moonlight, not lamps.
  float town = smoothstep(0.12, 0.8, l);
  float chance = part(n, 2);
  if (chance > town * (inner > 0.0 ? 2.6 : 1.1)) return;
  float strong = part(m, 0); strong *= strong; strong *= strong;
  float tone = part(m, 1);
  vec3 colour = tone < 0.52 ? vec3(1.0, 0.66, 0.30) : tone < 0.80 ? vec3(1.0, 0.86, 0.62) : tone < 0.97 ? vec3(0.86, 0.93, 1.0) : tone < 0.99 ? vec3(1.0, 0.25, 0.2) : vec3(0.35, 1.0, 0.6);
  float air = exp(-length(p) * (1.0 / 85000.0 + dim));
  glow = vec4(colour, (0.5 + 0.9 * strong + 0.3 * town) * air * show * night);
  gl_PointSize = dots * (1.7 + 2.4 * strong + 1.4 * smoothstep(9000.0, 800.0, z));
  gl_Position = vec4(q, 0.0, 1.0);
}`;
const STAR = `#version 300 es
layout(location=0) in vec4 star; uniform vec3 look, side, top; uniform vec2 lens, shift; uniform float dots, night, dim; out vec4 glow;
void main() {
  float z = dot(star.xyz, look);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; glow = vec4(0.0);
  if (z < 0.05 || star.z < 0.01) return;
  vec2 q = vec2(dot(star.xyz, side), dot(star.xyz, top)) / (z * lens) + shift;
  float power = pow(2.512, -star.w * 0.55);
  glow = vec4(0.88, 0.93, 1.0, clamp(power * 1.1, 0.0, 1.0) * smoothstep(0.55, 1.0, night) * smoothstep(0.01, 0.12, star.z) * exp(-dim / max(star.z, 0.01)));
  gl_PointSize = dots * clamp(1.4 + power * 1.5, 1.4, 4.0);
  // As far away as anything can be, so hills hide them.
  gl_Position = vec4(q, 1.0, 1.0);
}`;
const DOT = `#version 300 es
precision mediump float; in vec4 glow; out vec4 result;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  result = vec4(glow.rgb * glow.a * smoothstep(1.0, 0.25, d), 0.0);
}`;

/** Side of one cell in metres at the equator, for each ring of lamps. The next ring is three times wider. */
const CELLS = [105, 315, 945, 2835];
const ACROSS = 170;

type Program = { it: WebGLProgram; at: Map<string, WebGLUniformLocation | null> };

export class OutsideLayer implements maplibregl.CustomLayerInterface {
  readonly id = "outside";
  readonly type = "custom" as const;
  readonly renderingMode = "2d" as const;
  private programs: Record<"sky" | "haze" | "lamps" | "stars", Program> | null = null;
  private empty: WebGLVertexArrayObject | null = null;
  private starSheet: { vao: WebGLVertexArrayObject; buffer: WebGLBuffer } | null = null;
  private readonly sheets = new Map<"lights" | "clouds", { texture: WebGLTexture; version: number }>();
  /** How many times it was drawn. For tests. */
  drawn = 0;

  constructor(private readonly scene: () => Outside | null) {}

  onAdd(_: maplibregl.Map, context: WebGLRenderingContext | WebGL2RenderingContext): void {
    const gl = context as WebGL2RenderingContext;
    const build = (vs: string, fs: string): Program => {
      const p = gl.createProgram()!;
      for (const [kind, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
        const sh = gl.createShader(kind)!;
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`Outside: ${gl.getShaderInfoLog(sh)}`);
        gl.attachShader(p, sh);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Outside: ${gl.getProgramInfoLog(p)}`);
      return { it: p, at: new Map() };
    };
    try {
      this.programs = { sky: build(CORNERS, SKY), haze: build(CORNERS, HAZE), lamps: build(LAMPS, DOT), stars: build(STAR, DOT) };
    } catch (error) {
      // An old graphics card. The map's own plain sky stays.
      console.warn(error);
      return;
    }
    this.empty = gl.createVertexArray();
    const [vao, buffer] = [gl.createVertexArray()!, gl.createBuffer()!];
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.starSheet = { vao, buffer };
  }

  render(context: WebGLRenderingContext | WebGL2RenderingContext): void {
    const s = this.programs && this.scene();
    if (!s || !this.programs) return;
    const gl = context as WebGL2RenderingContext;
    this.drawn++;
    const side = unit(cross(s.look, [0, 0, 1]));
    const top = cross(side, s.look);
    const t = Math.tan((s.fov * Math.PI) / 360);
    const begin = (p: Program) => {
      gl.useProgram(p.it);
      this.now = p;
      this.vec3("look", s.look);
      this.vec3("side", side);
      this.vec3("top", top);
      gl.uniform2f(this.u(gl, "lens"), t * s.aspect, t);
      gl.uniform2f(this.u(gl, "shift"), s.shift[0], s.shift[1]);
      gl.uniform1f(this.u(gl, "night"), s.night);
    };
    this.gl = gl;
    const mist = mistOf(s.sight);
    const up = Math.max(8, s.alt - s.land);
    const clouds = s.clouds && this.sheet(gl, "clouds", s.clouds, 0);
    const air = (p: Program, deck = 0) => {
      begin(p);
      gl.uniform1f(this.u(gl, "deck"), deck);
      for (const k of ["zenith", "middle", "away", "toward", "lit", "shade"] as const) this.vec3(k, s.colours[k]);
      this.vec3("sun", s.sun);
      this.vec3("moon", s.moon);
      gl.uniform1f(this.u(gl, "alt"), s.alt);
      gl.uniform1f(this.u(gl, "land"), s.land);
      gl.uniform1f(this.u(gl, "cloudTop"), s.cloudTop);
      gl.uniform1f(this.u(gl, "hasClouds"), clouds ? 1 : 0);
      gl.uniform1f(this.u(gl, "coverHere"), s.cover);
      gl.uniform1f(this.u(gl, "thick"), mist.thick);
      gl.uniform1f(this.u(gl, "deep"), mist.deep);
      gl.uniform1i(this.u(gl, "clouds"), 0);
      // The pattern belongs to the ground, so it slides past as we fly.
      gl.uniform2f(this.u(gl, "drift"), (s.at[0] * s.world) % 1e6, (-s.at[1] * s.world) % 1e6);
      if (s.clouds) this.onSheet(gl, "cloudAt", "cloudScale", s, s.clouds);
      gl.bindVertexArray(this.empty);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    gl.depthRange(0, 1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    air(this.programs.sky);
    if (s.night > 0.55 && this.starSheet) {
      begin(this.programs.stars);
      gl.uniform1f(this.u(gl, "dim"), mist.thick * mist.deep * Math.exp(-up / mist.deep));
      gl.uniform1f(this.u(gl, "dots"), s.dots);
      gl.bindVertexArray(this.starSheet.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.starSheet.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, s.stars, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.POINTS, 0, s.stars.length / 4);
    }
    gl.disable(gl.DEPTH_TEST);
    air(this.programs.haze);
    if (s.night > 0.3 && s.lights && this.sheet(gl, "lights", s.lights, 1)) {
      begin(this.programs.lamps);
      gl.uniform1i(this.u(gl, "lights"), 1);
      gl.uniform1i(this.u(gl, "across"), ACROSS);
      gl.uniform1f(this.u(gl, "down"), up);
      // Lamps are seen further than unlit things, by about two times.
      gl.uniform1f(this.u(gl, "dim"), (0.5 * mist.thick * mist.deep * (1 - Math.exp(-up / mist.deep))) / up);
      gl.uniform1f(this.u(gl, "dots"), s.dots);
      this.vec3("spare", s.spare);
      this.onSheet(gl, "lightAt", "lightScale", s, s.lights);
      gl.bindVertexArray(this.empty);
      let inner = 0;
      for (const size of CELLS) {
        const { first, rest, metres } = grid(s.at, s.world, size);
        gl.uniform2i(this.u(gl, "first"), first[0], first[1]);
        gl.uniform2f(this.u(gl, "rest"), rest[0], rest[1]);
        gl.uniform1f(this.u(gl, "cell"), metres);
        gl.uniform1f(this.u(gl, "inner"), inner);
        gl.drawArrays(gl.POINTS, 0, ACROSS * ACROSS);
        inner = ACROSS * metres * 0.5;
      }
    }
    if ((clouds || s.cover > 0) && s.cloudTop < s.alt - 60) air(this.programs.haze, 1);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  }
  private gl!: WebGL2RenderingContext;
  private now!: Program;

  private vec3(name: string, v: readonly [number, number, number]): void {
    this.gl.uniform3f(this.u(this.gl, name), v[0], v[1], v[2]);
  }

  private u(gl: WebGL2RenderingContext, name: string): WebGLUniformLocation | null {
    let at = this.now.at.get(name);
    if (at === undefined) this.now.at.set(name, (at = gl.getUniformLocation(this.now.it, name)));
    return at;
  }

  /** Where the camera is on a picture, and how far one metre east or north goes on it. */
  private onSheet(gl: WebGL2RenderingContext, at: string, scale: string, s: Outside, { box }: Sheet): void {
    const [w, h] = [box[2] - box[0], box[3] - box[1]];
    gl.uniform2f(this.u(gl, at), (s.at[0] - box[0]) / w, (s.at[1] - box[1]) / h);
    gl.uniform2f(this.u(gl, scale), 1 / (s.world * w), -1 / (s.world * h));
  }

  private sheet(gl: WebGL2RenderingContext, name: "lights" | "clouds", s: Sheet, unitNo: number): boolean {
    let got = this.sheets.get(name);
    gl.activeTexture(gl.TEXTURE0 + unitNo);
    if (!got) this.sheets.set(name, (got = { texture: gl.createTexture()!, version: -1 }));
    gl.bindTexture(gl.TEXTURE_2D, got.texture);
    if (got.version !== s.version) {
      got.version = s.version;
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s.picture);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) {
        gl.texParameteri(gl.TEXTURE_2D, k, v);
      }
    }
    return true;
  }

  onRemove(): void {
    this.programs = null;
  }
}

/** The grid of lamps around a place. It is tied to the world, so a lamp keeps its place as we move. */
export function grid(at: readonly [number, number], world: number, size: number): { first: [number, number]; rest: [number, number]; metres: number } {
  // The same cell everywhere at one scale of the web map. In metres it shrinks towards the poles.
  const cell = size / 40_075_017;
  const [x, y] = [at[0] / cell, -at[1] / cell];
  return {
    first: [Math.floor(x) - ACROSS / 2, Math.floor(y) - ACROSS / 2],
    rest: [x - Math.floor(x) + ACROSS / 2, y - Math.floor(y) + ACROSS / 2],
    metres: cell * world,
  };
}

/**
 * Height to draw the cloud layer at. The picture only tells roughly how high the tops are, so near
 * our own height it is moved: below us in cruise, above us lower down. Inside it there is no view.
 */
export function layerHeight(top: number, alt: number): number {
  if (Math.abs(top - alt) > 1200) return top;
  return alt > 6000 ? alt - 1200 : alt + 1200;
}

/**
 * How strongly mist dims, per metre at the ground, and how deep it is. By definition, at the
 * reported distance about a twentieth of the light is left. Fog is shallow, haze is deep.
 */
export function mistOf(sight: number | null): { thick: number; deep: number } {
  // "10 km or more" can be anything, so then nothing is added to the usual haze.
  if (sight === null || sight >= 10_000) return { thick: 0, deep: 500 };
  const s = Math.max(50, sight);
  return { thick: 3 / s, deep: s < 1000 ? 180 : s < 3000 ? 450 : 800 };
}

/** Longitude and latitude in web map coordinates from 0 to 1. */
export const mercator = (lon: number, lat: number): [number, number] =>
  [lon / 360 + 0.5, 0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)];
/** Metres that one unit of the web map stands for at this latitude. */
export const worldAt = (lat: number): number => 40_075_017 * Math.cos((lat * Math.PI) / 180);

/** NASA's night lights around the camera, as one picture put together from map tiles. */
export class CityLights {
  sheet: Sheet | null = null;
  private middle = "";
  private version = 0;

  constructor(
    private readonly address: () => string,
    private readonly ready: () => void,
    private readonly load = async (url: string): Promise<ImageBitmap> => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(String(r.status));
      return createImageBitmap(await r.blob());
    },
  ) {}

  near(lon: number, lat: number): void {
    const n = 256;
    const [mx, my] = mercator(lon, lat);
    const [x, y] = [Math.floor(mx * n), Math.floor(my * n)];
    const middle = `${x},${y}`;
    if (middle === this.middle) return;
    this.middle = middle;
    void this.join(x - 2, y - 2, middle);
  }

  private async join(x0: number, y0: number, middle: string): Promise<void> {
    const picture = document.createElement("canvas");
    picture.width = picture.height = 5 * 256;
    const g = picture.getContext("2d")!;
    let got = 0;
    await Promise.all(Array.from({ length: 25 }, async (_, i) => {
      const [dx, dy] = [i % 5, Math.floor(i / 5)];
      try {
        const tile = await this.load(this.address().replace("{z}", "8").replace("{x}", String(x0 + dx)).replace("{y}", String(y0 + dy)));
        g.drawImage(tile, dx * 256, dy * 256, 256, 256);
        tile.close?.();
        got++;
      } catch {
        // A missing piece stays dark.
      }
    }));
    if (this.middle !== middle) return;
    // Nothing came. Ask again later, not at every frame.
    if (!got) return void setTimeout(() => this.middle === middle && (this.middle = ""), 20_000);
    if (got < 25) setTimeout(() => this.middle === middle && (this.middle = ""), 20_000);
    this.sheet = { picture, box: [x0 / 256, y0 / 256, (x0 + 5) / 256, (y0 + 5) / 256], version: ++this.version };
    this.ready();
  }
}

