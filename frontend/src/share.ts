/** Links that open the map where the sender was: the same aircraft, view and place. */

import type { View } from "./view";

export interface Moment {
  /** ICAO address of the aircraft, and the name it flies under now. */
  hex?: string;
  callsign?: string;
  view?: View;
  /** The map, when no aircraft is followed. Also where the aircraft was, in case it is gone. */
  at?: { lat: number; lon: number; zoom: number; pitch: number; bearing: number };
  airport?: string;
  satellite?: boolean;
  weather?: boolean;
}

const VIEWS: readonly View[] = ["tilt", "top", "follow", "window", "cockpit"];
const clip = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** Everything after the "#". Browsers do not send that part to the server. */
export function write(m: Moment): string {
  const q = new URLSearchParams();
  if (m.hex) q.set("f", m.callsign ? `${m.hex}.${m.callsign}` : m.hex);
  if (m.view && m.view !== "tilt") q.set("v", m.view);
  if (m.airport) q.set("a", m.airport);
  if (m.at) q.set("m", [m.at.lat.toFixed(4), m.at.lon.toFixed(4), m.at.zoom.toFixed(2), Math.round(m.at.pitch), Math.round(m.at.bearing)].join("_"));
  if (m.satellite) q.set("s", "1");
  if (m.weather) q.set("w", "1");
  return q.toString();
}

/** Reads a link. Anyone can write one, so each part is checked, and what is wrong is left out. */
export function parse(hash: string): Moment | null {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const m: Moment = {};
  const [, hex, callsign] = (q.get("f") ?? "").match(/^(~?[0-9a-f]{6})(?:\.([A-Z0-9]{2,8}))?$/) ?? [];
  if (hex) Object.assign(m, { hex, ...(callsign ? { callsign } : {}) });
  const view = q.get("v") as View;
  if (VIEWS.includes(view)) m.view = view;
  const airport = q.get("a");
  if (airport && /^[A-Z]{3}$/.test(airport)) m.airport = airport;
  const parts = q.get("m")?.split("_") ?? [];
  const [lat, lon, zoom, pitch, bearing] = parts.map((x) => (x.trim() ? Number(x) : NaN));
  if (parts.length === 5 && [lat, lon, zoom, pitch, bearing].every(Number.isFinite)) {
    m.at = { lat: clip(lat, -10, 48), lon: clip(lon, 48, 118), zoom: clip(zoom, 3.2, 18), pitch: clip(pitch, 0, 85), bearing: clip(bearing, -360, 360) };
  }
  if (q.get("s") === "1") m.satellite = true;
  if (q.get("w") === "1") m.weather = true;
  return Object.keys(m).length ? m : null;
}

/** Hand the link over: the phone's own share sheet, or the clipboard. Says what happened. */
export async function send(url: string, title: string): Promise<string> {
  const phone = matchMedia("(pointer: coarse)").matches;
  if (phone && navigator.share) {
    try {
      await navigator.share({ title, url });
      return "";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "";
      // Otherwise try the clipboard.
    }
  }
  const local = /^(localhost|127\.|\[::1\])/.test(new URL(url).hostname);
  try {
    await navigator.clipboard.writeText(url);
    return local ? "Link copied. It opens only on this computer until the map is online." : "Link copied";
  } catch {
    return "Could not copy. The link is in the address bar.";
  }
}
