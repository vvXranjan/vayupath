/** Tells the viewer when a saved flight is heard, is about to land, or has landed. */

import { near, AIRPORTS } from "./airports";
import type { Mover } from "./motion";
import { minutesLeft, type Trip } from "./trip";

export type News = { callsign: string; hex: string; kind: "heard" | "soon" | "landed"; minutes?: number };

/** A sweep of India takes about a minute. What is found in the first ones was there before. */
const SETTLE_S = 100;
/** Not heard for this long: the next time is a new flight. */
const GONE_S = 2 * 3600;
const SOON_MIN = 10;

interface State {
  seen: number;
  flying: boolean;
  told: Set<News["kind"]>;
}

export class Watch {
  private readonly states = new Map<string, State>();
  private since: number | null = null;

  /** What is new since the last call. The same thing is never told twice for one flight. */
  look(callsigns: string[], movers: Iterable<Mover>, now: number, tripOf: (m: Mover) => Trip | null): News[] {
    // After a long sleep of the computer, or a jump of its clock, everything would be news.
    if (this.since === null || now < this.last || now - this.last > 300) this.since = now;
    this.last = now;
    const settling = now - this.since < SETTLE_S;
    for (const c of this.states.keys()) if (!callsigns.includes(c)) this.states.delete(c);
    if (!callsigns.length) return [];
    const byName = new Map<string, Mover>();
    for (const m of movers) {
      const c = m.report.callsign;
      // Two aircraft with one callsign happen for a moment. The newer report wins.
      if (c && callsigns.includes(c) && (byName.get(c)?.report.t ?? -Infinity) < m.report.t) byName.set(c, m);
    }
    const news: News[] = [];
    for (const callsign of callsigns) {
      const m = byName.get(callsign);
      let s = this.states.get(callsign);
      if (!m) continue;
      if (!s || now - s.seen > GONE_S) this.states.set(callsign, (s = { seen: now, flying: false, told: new Set() }));
      s.seen = now;
      const tell = (kind: News["kind"], minutes?: number) => {
        if (s.told.has(kind)) return;
        s.told.add(kind);
        if (!settling) news.push({ callsign, hex: m.report.hex, kind, ...(minutes === undefined ? {} : { minutes }) });
      };
      if (m.report.ground) {
        // Only when it was in the air before: an aircraft at its gate has not just landed.
        if (s.flying) tell("landed");
        s.flying = false;
        continue;
      }
      if (!s.flying && s.told.has("landed")) s.told.clear(); // Off again
      s.flying = true;
      tell("heard");
      const minutes = this.untilLanding(m, now, tripOf(m));
      if (minutes !== null && minutes <= SOON_MIN) tell("soon", Math.max(1, Math.round(minutes)));
    }
    return news;
  }
  private last = -Infinity;

  private untilLanding(m: Mover, now: number, trip: Trip | null): number | null {
    if ((m.report.vrate ?? 0) > -1.5) return null;
    for (const a of AIRPORTS) {
      if (Math.abs(a.lat - m.report.lat) > 1.5 || Math.abs(a.lon - m.report.lon) > 1.5) continue;
      const v = near(a, [m], now)[0];
      if (v?.phase === "Coming in") return v.minutes![1];
    }
    return trip && trip.left < 150 ? minutesLeft(m.report, trip) : null;
  }
}

export function newsText(n: News, way: string): string {
  const flight = way ? `${n.callsign}, ${way},` : n.callsign;
  if (n.kind === "heard") return `${flight} is in the air.`;
  if (n.kind === "soon") return `${flight} lands in about ${n.minutes} min.`;
  return `${flight} has landed.`;
}

const KEY = "vayupath-alerts";
export function wanted(): boolean {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}
export function want(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // Then it holds until the page closes.
  }
}

/** A message outside the page too, if the browser allows it. Never throws. */
export function notify(text: string, open: () => void): void {
  try {
    if (!("Notification" in window) || Notification.permission !== "granted" || !document.hidden) return;
    const n = new Notification("VayuPath", { body: text, tag: text });
    n.onclick = () => {
      window.focus();
      open();
      n.close();
    };
  } catch {
    // Some phones only allow this from a service worker. The message on the page is still there.
  }
}
