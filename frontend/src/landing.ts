/**
 * The landing camera. It picks an aircraft that is about to land and follows it down, moving
 * from outside to the cockpit, to a window, and at last to a spot beside the runway.
 */

import { type Airport, AIRPORTS, everywhere, type Visit, wayTo } from "./airports";
import type { Source } from "./feed";
import { type Mover, turnBetween } from "./motion";
import type { MapView, View } from "./view";
import { distance, duration } from "./words";

export type Scene = "follow" | "cockpit" | "window" | "runway" | "rollout";
const ORDER: Scene[] = ["follow", "cockpit", "window", "runway", "rollout"];
const VIEW: Record<Scene, View> = { follow: "follow", cockpit: "cockpit", window: "window", runway: "runway", rollout: "follow" };
/** Seconds before the next cut, so that nobody gets dizzy. */
const HOLD_S = 9;
const ROLL_S = 12;
/** Low aircraft are often heard only once a minute. Longer than this is not worth watching. */
const GUESS_S = 100;

/** Which scene fits this moment. It never goes back to an earlier one. */
export function scene(now: Scene, since: number, at: { km: number; ground: boolean; runway: boolean }): Scene {
  const want: Scene = at.ground ? (now === "rollout" || (now === "runway" && since > ROLL_S) || !at.runway ? "rollout" : "runway")
    : at.km < 5 && at.runway ? "runway" : at.km < 9 ? "window" : at.km < 18 ? "cockpit" : "follow";
  if (ORDER.indexOf(want) <= ORDER.indexOf(now)) return now;
  // The runway will not wait. Everything else can.
  return since < HOLD_S && want !== "runway" && !at.ground ? now : want;
}

/** The arrival that will make the best show: soon, freshly heard, at an airport we hear well. */
export function pickArrival(movers: Iterable<Mover>, now: number, only?: Airport): { airport: Airport; visit: Visit } | null {
  let best: { airport: Airport; visit: Visit; score: number } | null = null;
  for (const [code, visits] of everywhere(movers, now)) {
    if (only && only.code !== code) continue;
    // Aircraft heard on the ground mean a receiver close by, so the landing itself may be heard.
    const heard = visits.some((v) => v.phase === "On the ground");
    for (const v of visits) {
      const r = v.m.report;
      if (v.phase !== "Coming in" || !v.minutes || now - r.t > 45 || r.speed === undefined || v.km < 6) continue;
      // One still flying around to the runway makes a long wait. One lined up lands soon.
      const airport = AIRPORTS.find((a) => a.code === code)!;
      const off = Math.abs(turnBetween(wayTo(v.m.place(now), airport).bearing, r.track ?? 0));
      const score = Math.abs(v.minutes[1] - 4) + (heard ? 0 : 5) + (now - r.t) / 30 + Math.max(0, off - 20) / 6;
      if (!best || score < best.score) best = { airport, visit: v, score };
    }
  }
  return best;
}

interface Host {
  /** What the map shows now: live or replay. */
  source(): Source;
  select(hex: string | null): void;
  clear(): void;
  say(text: string): void;
}

export class Landing {
  running = false;
  now: Scene = "follow";
  private hex = "";
  private airport: Airport | null = null;
  private timer = 0;
  private since = 0;
  private from: Source | null = null;
  private touched = 0;
  private lowest = Infinity;
  private down = 0;
  private last = { name: "", km: Infinity, height: Infinity };
  private readonly box = document.getElementById("landing")!;
  private readonly text = document.getElementById("landing-text")!;

  constructor(private readonly view: MapView, private readonly host: Host) {
    document.getElementById("land")!.addEventListener("click", () => this.start());
    document.getElementById("landing-stop")!.addEventListener("click", () => this.stop());
  }

  start(only?: Airport): boolean {
    if (this.running) this.stop();
    const source = this.host.source();
    const found = pickArrival(source.aircraft.values(), source.now(), only);
    if (!found) {
      this.host.say(`Nobody is about to land${only ? ` at ${only.name}` : ""} that we can hear well. Try again in a few minutes.`);
      return false;
    }
    this.host.clear();
    this.hex = found.visit.m.report.hex;
    this.airport = found.airport;
    this.from = source;
    this.lowest = Infinity;
    this.touched = 0;
    this.down = 0;
    this.running = true;
    this.box.hidden = false;
    document.body.classList.add("touring");
    this.host.select(this.hex);
    this.cut("follow");
    this.step();
    this.timer = window.setInterval(() => this.step(), 400);
    return true;
  }

  /** Hands the aircraft back to the viewer, in a view that has a button. */
  stop(): void {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.timer);
    this.box.hidden = true;
    document.body.classList.remove("touring");
    if (this.view.view === "runway") this.view.setView("follow");
  }

  private cut(to: Scene): void {
    this.now = to;
    this.since = performance.now();
    if (this.view.view !== VIEW[to]) this.view.setView(VIEW[to]);
  }

  private put(text: string): void {
    // Keep each number and its unit on one line.
    text = text.replace(/(\d) (k?m|s)\b/g, "$1\u00a0$2");
    if (this.text.textContent !== text) this.text.textContent = text;
  }

  private end(text: string): void {
    this.stop();
    this.host.say(text);
  }

  private step(): void {
    const source = this.host.source();
    // The viewer chose something else, or closed it.
    if (source !== this.from || this.view.picked !== this.hex) return this.stop();
    const m = source.aircraft.get(this.hex);
    const a = this.airport!;
    const { name } = this.last;
    if (!m) return this.end(`We lost the signal of ${name} ${this.last.km < 15 ? `near ${a.name}. It has probably landed, but we did not hear it.` : "on the way down."}`);
    const now = source.now();
    const p = m.place(now);
    const r = m.report;
    const age = now - r.t;
    const spot = this.view.findRunway(m, a);
    const km = spot ? wayTo(p, spot).km : wayTo(p, a).km;
    const height = Math.max(0, p.alt - a.up);
    this.last = { name: r.callsign ?? "this aircraft", km, height };
    if (!r.ground) this.lowest = Math.min(this.lowest, height);

    const next = scene(this.now, (performance.now() - this.since) / 1000, { km, ground: r.ground, runway: !!spot });
    if (next !== this.now) this.cut(next);

    const who = this.last.name;
    if (r.ground) {
      this.touched ||= performance.now();
      const done = performance.now() - this.touched > 25_000 || ((r.speed ?? 0) < 12 && performance.now() - this.touched > 8000);
      if (done) return this.end(`${who} has landed at ${a.name}.`);
      return this.put(`${who} is on the ground at ${a.name}.`);
    }
    if ((r.vrate ?? 0) > 3 && this.lowest < 1200 && height > this.lowest + 120) {
      return this.end(`${who} is climbing again, so this was not a landing. It may be going around, or our guess was wrong.`);
    }
    if (km > 260) return this.end(`${who} is not coming to ${a.name} after all. Our guess was wrong.`);
    // On our guessed path it is at the runway. Show a few seconds of that, and then be honest.
    const runway = spot && this.now === "runway" ? this.view.heightAbove(m) : height;
    if (runway > 12) this.down = 0;
    else this.down ||= performance.now();
    if (this.down && performance.now() - this.down > 5000) {
      return this.end(`By our guess, ${who} has just touched down at ${a.name}. We last heard it ${duration(age)} ago, so we did not see it.`);
    }
    if (age > GUESS_S) {
      return this.end(`We last heard ${who} ${duration(age)} ago, close to ${a.name}. Few receivers hear aircraft this low, so we did not see it land.`);
    }
    const guess = age > 12 ? ` Last heard ${duration(age)} ago, so this is a guess.` : "";
    this.put(`${who} is probably landing at ${a.name}. ${distance(km * 1000)} away, ${distance(height)} up.${guess}`);
  }
}
