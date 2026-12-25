/**
 * Engine and cabin sound, made in the browser from filtered noise. No recordings.
 * It follows what we know of the flight: speed, climb and height. Off until asked for.
 */

import type { View } from "./view";

export interface Heard {
  view: View;
  /** Metres a second, and metres a second up. */
  speed: number;
  climb: number;
  ground: boolean;
  /** Propellers beat; jets hiss. */
  propeller: boolean;
  /** Metres between the listener and the aircraft, outside. */
  metres: number;
}

export interface Mix {
  /** Low rumble, rushing air and engine tone, each from 0 to 1. */
  rumble: number;
  air: number;
  tone: number;
  /** Pitch of the engine tone and top of the air noise, in hertz. */
  pitch: number;
  open: number;
}

const between = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));

/** How loud each part is. Kept apart from the audio, so it can be tested. */
export function mix(h: Heard | null): Mix {
  if (!h) return { rumble: 0, air: 0, tone: 0, pitch: 90, open: 400 };
  const fast = between(h.speed, 0, 240);
  // Engines work hardest in the climb, and idle on the way down.
  const work = h.ground ? 0.18 + 0.7 * between(h.speed, 15, 60) : 0.45 + 0.4 * between(h.climb, 0, 10) - 0.28 * between(-h.climb, 1, 8);
  const pitch = h.propeller ? 68 + 24 * work : 88 + 70 * work;
  if (h.view === "cockpit") return { rumble: 0.3 * work, air: 0.12 + 0.5 * fast, tone: 0.08 * work, pitch, open: 700 + 1700 * fast };
  if (h.view === "window") return { rumble: 0.35 + 0.45 * work, air: 0.08 + 0.3 * fast, tone: 0.14 * work, pitch, open: 380 + 700 * fast };
  if (h.view === "follow" || h.view === "runway") {
    const near = 1 / (1 + (h.metres / 260) ** 1.3);
    return { rumble: 0.8 * work * near, air: 0.65 * (0.3 + 0.7 * fast) * near, tone: 0.3 * work * near, pitch: pitch * 1.25, open: 500 + 2600 * near };
  }
  return mix(null);
}

/** Smooth hiss, as a loop. Every step a little above the last, which leaves out the harsh top. */
function noise(ctx: AudioContext, seconds: number, low: number): AudioBuffer {
  const buffer = ctx.createBuffer(2, ctx.sampleRate * seconds, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buffer.getChannelData(c);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      last = (last + low * (Math.random() * 2 - 1)) / (1 + low);
      d[i] = last * (low < 0.1 ? 3.5 : 1.2);
    }
    // Join the end to the start, or each round of the loop would click.
    const n = Math.min(4000, d.length >> 2);
    for (let i = 0; i < n; i++) d[d.length - n + i] = d[d.length - n + i] * (1 - i / n) + d[i] * (i / n);
    d.copyWithin(0, n);
  }
  return buffer;
}

interface Graph {
  ctx: AudioContext;
  master: GainNode;
  rumble: GainNode;
  air: GainNode;
  tone: GainNode;
  filter: BiquadFilterNode;
  pitches: AudioParam[];
}

export class Sound {
  on = false;
  private graph: Graph | null = null;
  private heard: Heard | null = null;

  constructor() {
    document.addEventListener("visibilitychange", () => this.apply());
  }

  /** Must be called from a click, or the browser stays silent. Returns false where there is no audio. */
  async toggle(): Promise<boolean> {
    if (!this.graph) {
      try {
        this.graph = this.build();
      } catch {
        return false;
      }
    }
    this.on = !this.on;
    if (this.on) await this.graph.ctx.resume().catch(() => {});
    this.apply();
    return true;
  }

  /** Tell it what the listener should hear now, or null for silence. */
  follow(heard: Heard | null): void {
    this.heard = heard;
    if (this.on) this.apply();
  }

  /** How loud it is now, from 0 to 1. For tests. */
  get level(): number {
    return this.graph?.master.gain.value ?? 0;
  }

  private apply(): void {
    const g = this.graph;
    if (!g) return;
    const t = g.ctx.currentTime;
    const live = this.on && !!this.heard && !document.hidden;
    const m = mix(live ? this.heard : null);
    const glide = (p: AudioParam, v: number, s = 0.5) => p.setTargetAtTime(v, t, s);
    glide(g.master.gain, live ? 0.32 : 0, live ? 0.4 : 0.12);
    glide(g.rumble.gain, m.rumble);
    glide(g.air.gain, m.air);
    glide(g.tone.gain, m.tone * 0.25);
    glide(g.filter.frequency, m.open);
    g.pitches.forEach((p, i) => glide(p, m.pitch * [1, 1.007, 2.01][i], 1.2));
  }

  private build(): Graph {
    const ctx = new AudioContext();
    const gain = (to: AudioNode) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(to);
      return g;
    };
    const quiet = ctx.createDynamicsCompressor();
    quiet.connect(ctx.destination);
    const master = gain(quiet);
    const loop = (buffer: AudioBuffer, to: AudioNode) => {
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.loop = true;
      s.connect(to);
      s.start();
    };
    const low = ctx.createBiquadFilter();
    low.type = "lowpass";
    low.frequency.value = 170;
    const rumble = gain(master);
    low.connect(rumble);
    loop(noise(ctx, 7, 0.02), low);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 600;
    filter.Q.value = 0.3;
    const air = gain(master);
    filter.connect(air);
    loop(noise(ctx, 5, 0.5), filter);
    const tone = gain(master);
    const pitches = (["sawtooth", "sawtooth", "sine"] as const).map((type) => {
      const o = ctx.createOscillator();
      o.type = type;
      const soft = ctx.createBiquadFilter();
      soft.type = "lowpass";
      soft.frequency.value = 260;
      o.connect(soft).connect(tone);
      o.start();
      return o.frequency;
    });
    return { ctx, master, rumble, air, tone, filter, pitches };
  }
}
