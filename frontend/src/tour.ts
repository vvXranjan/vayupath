/** A half-minute introduction. Any touch, click, scroll or Esc hands control back at once. */

import { type Airport, AIRPORTS, near } from "./airports";
import type { Feed } from "./feed";
import type { Mover } from "./motion";
import { isDark } from "./theme";
import { distance, duration, percent, whole } from "./words";
import type { MapView } from "./view";

const SEEN = "vayupath-tour-seen";
const ENOUGH = 15;

export interface TourHost {
  select(hex: string | null): void;
  /** Leave replay, lists and overlays, so the tour starts from the plain live map. */
  clear(): void;
}

class Stopped extends Error {}

/** The airport with most aircraft coming in, and one of them that will look good up close. */
export function choose(movers: Mover[], now: number): { airport: Airport; plane: Mover } | null {
  let best: { airport: Airport; plane: Mover; n: number } | null = null;
  for (const airport of AIRPORTS) {
    const coming = near(airport, movers, now).filter(({ m, phase, km }) => {
      const r = m.report;
      return phase === "Coming in" && km > 8 && (r.alt ?? 0) > 900 && r.speed !== undefined && now - r.t < 60;
    });
    if (!coming.length || (best && coming.length <= best.n)) continue;
    const plane = coming.reduce((a, b) => (Math.abs(a.km - 35) < Math.abs(b.km - 35) ? a : b)).m;
    best = { airport, plane, n: coming.length };
  }
  if (best) return best;
  return null;
}

/** When nobody is landing, any fresh aircraft in flight will do. */
export function anyPlane(movers: Mover[], now: number): Mover | null {
  const flying = movers.filter(({ report: r }) =>
    !r.ground && r.alt !== undefined && r.speed !== undefined && r.track !== undefined && now - r.t < 60);
  return flying.sort((a, b) => b.report.t - a.report.t)[0] ?? null;
}

export class Tour {
  running = false;
  private stopIt: () => void = () => {};
  private touched = false;
  private readonly box = document.getElementById("tour")!;
  private readonly text = document.getElementById("tour-text")!;

  constructor(
    private readonly feed: Feed,
    private readonly view: MapView,
    private readonly host: TourHost,
  ) {
    document.getElementById("tour-skip")!.addEventListener("click", () => this.stop());
    document.getElementById("tour-start")!.addEventListener("click", () => void this.start());
    const map = document.getElementById("map")!;
    const mine = () => {
      this.touched = true;
      this.stop();
    };
    map.addEventListener("pointerdown", mine);
    map.addEventListener("wheel", mine, { passive: true });
    addEventListener("keydown", (e) => {
      this.touched = true;
      if (e.key === "Escape") this.stop();
    });
    document.addEventListener("pointerdown", () => (this.touched = true));
    document.addEventListener("visibilitychange", () => document.hidden && this.stop());
  }

  /** On a first visit, start alone once there is something to see. */
  welcome(): void {
    if (seen() || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (new URLSearchParams(location.search).has("notour")) return;
    const since = performance.now();
    const timer = setInterval(() => {
      if (this.touched || performance.now() - since > 25_000) return clearInterval(timer);
      if (document.hidden || !this.view.drawn || this.feed.aircraft.size < ENOUGH) return;
      clearInterval(timer);
      void this.start();
    }, 500);
  }

  stop(): void {
    this.stopIt();
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    remember();
    this.host.clear();
    document.body.classList.add("touring");
    this.box.hidden = false;
    let finished = false;
    const stopped = new Promise<never>((_, no) => {
      this.stopIt = () => no(new Stopped());
    });
    const pause = (s: number) =>
      Promise.race([stopped, new Promise<void>((ok) => setTimeout(ok, s * 1000))]);
    try {
      await this.play(pause);
      finished = true;
    } catch (e) {
      if (!(e instanceof Stopped)) console.error(e);
    } finally {
      stopped.catch(() => {});
      this.stopIt = () => {};
      this.running = false;
      this.box.hidden = true;
      document.body.classList.remove("touring");
      if (finished) {
        this.host.select(null);
        this.view.home();
      } else if (this.view.riding) this.view.setView("tilt");
    }
  }

  private say(text: string): void {
    this.text.textContent = text;
  }

  private async play(pause: (s: number) => Promise<void>): Promise<void> {
    const mode = this.feed.meta?.mode;
    const when = mode === "live" ? "right now" : mode === "recording" ? "in this recording" : "in this simulation";
    this.view.home();
    this.say(`${whole.format(this.feed.aircraft.size)} aircraft over India ${when}. Green is low, ${isDark(this.view.night) ? "lavender" : "dark blue"} is high.`);
    await pause(6);

    const movers = () => [...this.feed.aircraft.values()];
    const found = choose(movers(), this.feed.now());
    let plane = found?.plane ?? null;
    if (found) {
      this.view.goTo(found.airport.lat, found.airport.lon, 8.6, 4500);
      this.say(`${found.airport.name}, the busiest arrivals. Each line shows where a plane has been.`);
      await pause(7);
    }
    // It may have landed or gone quiet while we travelled.
    if (!plane || !this.feed.aircraft.has(plane.report.hex)) plane = anyPlane(movers(), this.feed.now());
    if (!plane) {
      this.say("Click any aircraft to see its height, speed and heading.");
      await pause(4);
      return;
    }

    const { hex } = plane.report;
    const name = plane.report.callsign ?? "this aircraft";
    this.host.select(hex);
    this.view.setView("follow");
    const age = this.feed.now() - plane.report.t;
    this.say(`This is ${name}. We last heard it ${duration(age)} ago. Since then, the map is guessing.`);
    await pause(8);

    if (this.feed.aircraft.has(hex)) {
      this.view.setView("tilt");
      this.view.showRing(hex);
      const { check } = this.feed;
      const proof = check?.held && check.n >= 100
        ? `So far ${percent(check.held)} of ${whole.format(check.n)} real positions landed inside.`
        : "The app keeps checking if that is true.";
      const metres = this.view.ringMetres(hex);
      this.say(`The ring shows how wrong the guess may be: ${distance(metres)}. ${proof}`);
      await pause(8);
    }
  }
}

function seen(): boolean {
  try {
    return localStorage.getItem(SEEN) !== null;
  } catch {
    return false; // Storage can be blocked. Showing the tour again is harmless.
  }
}

function remember(): void {
  try {
    localStorage.setItem(SEEN, "1");
  } catch {
    // See above
  }
}
