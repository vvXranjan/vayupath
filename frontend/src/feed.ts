/** Receives the live stream and keeps every aircraft up to date. */

import type { Search } from "./ask";
import { cleanRow, readMessage } from "./clean";
import type { RoutesBody } from "./routes";
import { seaLevel } from "./sea";
import type { Stop } from "./trip";
import { Mover, type Report, type Rings, type Situation } from "./motion";

export interface Meta {
  mode: "live" | "recording" | "simulated";
  source: string;
  attribution: string;
  attribution_url: string;
  recorded_at: number | null;
  last_ok: number | null;
  error: string | null;
  /** When a used-up daily limit starts again. */
  back_at: number | null;
  expire_s: number;
}

/** One hour of the flight log. Each fix: t, lon, lat, alt, speed, track, vrate, ground. */
export interface HourLog {
  hour: number;
  aircraft: Record<string, {
    callsign?: string;
    reg?: string | null;
    type?: string | null;
    route?: Stop[] | null;
    fixes: [number, number, number, number | null, number | null, number | null, number | null, 0 | 1][];
  }>;
}

interface Held {
  n: number;
  held: number | null;
}

/** How often later positions were inside the ring we were showing. */
export interface Check extends Held {
  goal: number;
  aircraft: number;
  method: "simple" | "model";
  /** Both methods on the same guesses, one minute ahead. */
  gain?: { simple_p50: number; simple_p90: number; model_p50: number; model_p90: number } | null;
  groups: Partial<Record<Situation, Held>>;
}

interface Message {
  type: "snapshot" | "update" | "status";
  now: number;
  meta: Meta;
  aircraft?: (Report & { trail?: [number, number, number][] })[];
  gone?: string[];
  accuracy?: { rings: Rings; check: Check };
}

/** What the map and panels need. The live feed and the replay both provide it. */
export interface Source {
  readonly aircraft: Map<string, Mover>;
  readonly meta: Meta | null;
  readonly rings: Rings;
  /** How many seconds pass on the map for each real second. */
  readonly rate: number;
  now(): number;
  /** Bring aircraft up to date with the clock. */
  step(): void;
}

const TRAIL = 40;
/** The server sends something at least every 10 s. Longer silence means the link is dead. */
const SILENCE_S = 25;

export class Feed implements Source {
  readonly rate = 1;
  readonly aircraft = new Map<string, Mover>();
  meta: Meta | null = null;
  rings: Rings = {};
  check: Check | null = null;
  onChange: () => void = () => {};
  private clockGap: number | null = null;
  private heardAt = -Infinity;
  private openedAt = -Infinity;
  private stream: EventSource | null = null;

  constructor(private readonly base = import.meta.env.VITE_API_BASE ?? "") {}

  /** Server time, so a wrong clock on the viewer's device does not move aircraft. */
  now(): number {
    return Date.now() / 1000 + (this.clockGap ?? 0);
  }

  get connected(): boolean {
    return performance.now() / 1000 - this.heardAt < SILENCE_S;
  }

  start(): void {
    this.open();
    setInterval(() => {
      // EventSource gives up for good on an HTTP error, and can hang after a laptop sleeps.
      // On a slow link the first message takes longer than this to arrive, so it gets time.
      const waiting = performance.now() / 1000 - this.openedAt < SILENCE_S;
      if ((!this.connected && !waiting) || this.stream?.readyState === EventSource.CLOSED) this.open();
    }, 8000);
  }

  private open(): void {
    this.stream?.close();
    this.openedAt = performance.now() / 1000;
    this.stream = new EventSource(`${this.base}/api/stream`);
    this.stream.onmessage = (e) => {
      const message = readMessage(e.data);
      if (message) this.receive(message as unknown as Message);
      else console.warn("A message from the server could not be read, so it was skipped.");
    };
  }

  receive(m: Message): void {
    this.heardAt = performance.now() / 1000;
    const gap = m.now - Date.now() / 1000;
    // The least-delayed message gives the best clock estimate. A fresh snapshot starts over.
    this.clockGap =
      this.clockGap === null || m.type === "snapshot" ? gap : Math.max(this.clockGap, gap);
    this.meta = m.meta;
    if (m.accuracy?.rings) {
      this.rings = m.accuracy.rings;
      this.check = m.accuracy.check;
    }

    const now = this.now();
    const rows = (Array.isArray(m.aircraft) ? m.aircraft : []).map(cleanRow).filter((row) => row !== null);
    if (m.type === "snapshot") {
      const keep = new Set(rows.map((a) => a.hex));
      for (const hex of this.aircraft.keys()) if (!keep.has(hex)) this.aircraft.delete(hex);
    }
    for (const row of rows) {
      const { trail, ...report } = row;
      if (report.alt_src === "geo") {
        // From GPS height to height above the sea, which is what the land on the map uses.
        const sea = seaLevel(report.lat, report.lon);
        if (report.alt !== undefined) report.alt -= sea;
        for (const point of trail ?? []) point[2] -= sea;
      }
      const known = this.aircraft.get(report.hex);
      if (known && report.t > known.report.t && report.t - known.report.t < m.meta.expire_s) {
        known.update(report, now, TRAIL);
        if (trail) known.trail = trail;
      } else if (!known || Math.abs(report.t - known.report.t) > 1) {
        this.aircraft.set(
          report.hex,
          new Mover(report, trail ?? [[report.lon, report.lat, report.alt ?? 0]]),
        );
      }
    }
    for (const hex of Array.isArray(m.gone) ? m.gone : []) this.aircraft.delete(hex);
    this.onChange();
  }

  /** Drop aircraft on our own too, in case the link is down. */
  step(): void {
    const limit = this.now() - (this.meta?.expire_s ?? 300);
    for (const [hex, m] of this.aircraft) if (m.report.t < limit) this.aircraft.delete(hex);
  }

  async routes(sample: boolean): Promise<RoutesBody> {
    const res = await fetch(`${this.base}/api/routes${sample ? "/sample" : ""}`);
    if (!res.ok) throw new Error(`Routes answered HTTP ${res.status}`);
    return res.json();
  }

  async hours(): Promise<number[]> {
    const res = await fetch(`${this.base}/api/history`);
    if (!res.ok) throw new Error(`History answered HTTP ${res.status}`);
    return (await res.json()).hours;
  }

  async hour(hour: number): Promise<HourLog> {
    const res = await fetch(`${this.base}/api/history/${hour}`);
    if (!res.ok) throw new Error(`History answered HTTP ${res.status}`);
    return res.json();
  }

  /** How one ring size for every aircraft would have scored, for comparison. */
  async oneRing(): Promise<Partial<Record<Situation, Held>>> {
    const res = await fetch(`${this.base}/api/accuracy`);
    if (!res.ok) throw new Error(`Accuracy answered HTTP ${res.status}`);
    return (await res.json()).check.one_ring_for_all.groups;
  }

  /** Has the server's language model turn a question into a search. Throws a plain reason. */
  async ask(question: string): Promise<Search> {
    const res = await fetch(`${this.base}/api/ask`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }), signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new Error("The language model did not answer.");
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(typeof body?.detail === "string" ? body.detail : "The language model did not answer.");
    return body;
  }

  async coverage(): Promise<{ cells: [number, number, number, number][]; hours: number }> {
    const res = await fetch(`${this.base}/api/coverage`);
    if (!res.ok) throw new Error(`Coverage answered HTTP ${res.status}`);
    return res.json();
  }
}
