/** Plays the last day again, using the same movement code as the live map. */

import { seaLevel } from "./sea";
import type { Feed, HourLog, Meta, Source } from "./feed";
import { Mover, type Report, type Rings } from "./motion";

const KEEP_S = 300;
const TRAIL = 25;

type Fix = HourLog["aircraft"][string]["fixes"][number];
interface Plane {
  callsign?: string;
  reg?: string;
  type?: string;
  route?: Report["route"];
  fixes: Fix[];
  /** Index of the next fix that has not been shown yet. */
  next: number;
}

export class Replay implements Source {
  readonly aircraft = new Map<string, Mover>();
  /** The ring describes live guesses, so replay does not draw one. */
  readonly rings: Rings = {};
  from = 0;
  to = 0;
  playing = false;
  loading = false;
  error = "";
  private speed = 30;
  private at = 0;
  private since = 0;
  private planes = new Map<string, Plane>();
  private readonly loaded = new Set<number>();
  private readonly wanted = new Set<number>();
  private available: number[] = [];

  constructor(private readonly feed: Feed) {}

  get meta(): Meta | null {
    return this.feed.meta && { ...this.feed.meta, expire_s: KEEP_S };
  }

  get rate(): number {
    return this.playing ? this.speed : 0;
  }

  now(): number {
    return Math.min(this.to, this.at + ((performance.now() - this.since) / 1000) * this.rate);
  }

  /** Returns false when there is nothing to play yet. */
  async open(): Promise<boolean> {
    this.available = await this.feed.hours();
    if (!this.available.length) return false;
    this.to = this.feed.now();
    await this.load(this.available[0]);
    this.from = this.firstTime(this.available[0]);
    this.seek(Math.max(this.from, this.to - 3600));
    this.play(true);
    return true;
  }

  play(on: boolean): void {
    this.hold();
    if (on && this.at >= this.to - 1) this.seek(this.from);
    this.playing = on;
  }

  setSpeed(times: number): void {
    this.hold();
    this.speed = times;
  }

  seek(t: number): void {
    this.at = Math.min(this.to, Math.max(this.from, t));
    this.since = performance.now();
    this.rebuild();
  }

  step(): void {
    const now = this.now();
    if (now >= this.to && this.playing) this.play(false);
    this.need(now);
    for (const [hex, p] of this.planes) {
      let shown = this.aircraft.get(hex);
      while (p.next < p.fixes.length && p.fixes[p.next][0] <= now) {
        const fix = p.fixes[p.next++];
        const report = this.report(hex, p, fix);
        if (shown && fix[0] - shown.report.t < KEEP_S) shown.update(report, now, TRAIL);
        else this.aircraft.set(hex, (shown = new Mover(report, [[fix[1], fix[2], fix[3] ?? 0]])));
      }
      if (shown && now - shown.report.t > KEEP_S) this.aircraft.delete(hex);
    }
  }

  private hold(): void {
    this.at = this.now();
    this.since = performance.now();
  }

  private report(hex: string, p: Plane, f: Fix): Report {
    return {
      hex, t: f[0], seen: f[0], lon: f[1], lat: f[2], alt: f[3] ?? undefined, alt_src: "geo",
      speed: f[4] ?? undefined, track: f[5] ?? undefined, vrate: f[6] ?? undefined,
      ground: !!f[7], callsign: p.callsign, reg: p.reg, type: p.type, route: p.route, situation: "cruise",
    };
  }

  private rebuild(): void {
    const now = this.at;
    this.aircraft.clear();
    for (const [hex, p] of this.planes) {
      p.next = p.fixes.findIndex((f) => f[0] > now);
      if (p.next < 0) p.next = p.fixes.length;
      const last = p.fixes[p.next - 1];
      if (!last || now - last[0] > KEEP_S) continue;
      const trail = p.fixes.slice(Math.max(0, p.next - 10), p.next).filter((f) => now - f[0] < 900);
      this.aircraft.set(
        hex,
        new Mover(this.report(hex, p, last), trail.map((f) => [f[1], f[2], f[3] ?? 0])),
      );
    }
  }

  private firstTime(hour: number): number {
    let first = (hour + 1) * 3600;
    for (const p of this.planes.values()) if (p.fixes.length) first = Math.min(first, p.fixes[0][0]);
    return Math.max(first, hour * 3600);
  }

  /** Load the hours around this moment, and the next one before it is needed. */
  private need(t: number): void {
    const h = Math.floor(t / 3600);
    for (const x of [h, h - 1, h + 1]) if (this.available.includes(x)) void this.load(x);
  }

  private async load(hour: number): Promise<void> {
    if (this.loaded.has(hour) || this.wanted.has(hour)) return;
    this.wanted.add(hour);
    this.loading = true;
    try {
      const log = await this.feed.hour(hour);
      for (const [hex, a] of Object.entries(log.aircraft)) {
        const p = this.planes.get(hex) ?? { fixes: [], next: 0 };
        p.callsign = a.callsign ?? p.callsign;
        p.reg = a.reg ?? p.reg;
        p.type = a.type ?? p.type;
        p.route = a.route ?? undefined;
        // From GPS height to height above the sea, as in the live feed.
        for (const f of a.fixes) if (f[3] !== null) f[3] -= seaLevel(f[2], f[1]);
        p.fixes = [...p.fixes, ...a.fixes].sort((x, y) => x[0] - y[0]);
        this.planes.set(hex, p);
      }
      this.loaded.add(hour);
      this.error = "";
      if (this.at) {
        this.hold();
        this.rebuild();
      }
    } catch {
      this.error = "Part of the replay could not be loaded.";
      setTimeout(() => this.wanted.delete(hour), 5000);
    } finally {
      this.loading = false;
    }
  }
}
