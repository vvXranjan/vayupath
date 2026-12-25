/** Weather reports from airports, and the time aircraft lose before landing. From our own server. */

import { distanceKm } from "./trip";

export interface AirportReport {
  station: string;
  lat: number;
  lon: number;
  /** Seconds since 1970. */
  at: number;
  /** Metres. 10,000 stands for 10 km or more. */
  visibility: number | null;
  /** Null when there is no wind, or none with a steady direction. */
  wind_from: number | null;
  wind_knots: number | null;
  gust_knots: number | null;
  temp: number | null;
  /** Cover and height above the airport in feet. */
  clouds: [cover: "FEW" | "SCT" | "BKN" | "OVC", feet: number][];
  hidden_sky: boolean;
  weather: string;
  raw: string;
}
export interface Delay {
  minutes: number;
  landings: number;
}

const OLD_S = 2 * 3600;
const EVERY_MS = 60_000;

export class Reports {
  reports: AirportReport[] = [];
  delays: Record<string, Delay> = {};
  onChange: () => void = () => {};
  private timer = 0;

  constructor(private readonly base = import.meta.env.VITE_API_BASE ?? "") {}

  start(): void {
    void this.update();
  }

  async update(): Promise<void> {
    clearTimeout(this.timer);
    let wait = EVERY_MS;
    try {
      const r = await fetch(`${this.base}/api/airports`, { signal: AbortSignal.timeout(15_000) });
      // An older server does not know this address. Asking again would not help.
      if (r.status === 404) return;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const body = await r.json();
      this.reports = (Array.isArray(body?.reports) ? body.reports : []).filter(usable);
      this.delays = Object.fromEntries(Object.entries((body?.delays ?? {}) as Record<string, Delay>)
        .filter(([, d]) => Number.isFinite(d?.minutes) && Number.isFinite(d?.landings)));
      if (body?.loading) wait = 5000;
      this.onChange();
    } catch {
      // Old reports are dropped by their own time, so nothing false stays on the page.
    }
    this.timer = window.setTimeout(() => void this.update(), wait);
  }

  /** The report from the nearest airport, if one is near enough and fresh. */
  near(lat: number, lon: number, now: number, km = 15): { report: AirportReport; km: number } | null {
    let best: { report: AirportReport; km: number } | null = null;
    for (const report of this.reports) {
      if (Math.abs(now - report.at) > OLD_S || Math.abs(report.lat - lat) > km / 100) continue;
      const far = distanceKm(lat, lon, report.lat, report.lon);
      if (far <= km && (!best || far < best.km)) best = { report, km: far };
    }
    return best;
  }
}

const usable = (r: AirportReport): boolean =>
  !!r && typeof r.station === "string" && [r.lat, r.lon, r.at].every(Number.isFinite) && Array.isArray(r.clouds);

/** The lowest layer that covers most of the sky, or failing that, half of it. */
export function layer(r: AirportReport): { cover: number; metres: number } | null {
  const by = (kinds: string[]) => r.clouds.filter(([c]) => kinds.includes(c)).sort((a, b) => a[1] - b[1])[0];
  const got = by(["BKN", "OVC"]) ?? by(["SCT"]);
  return got ? { cover: got[0] === "OVC" ? 0.75 : got[0] === "BKN" ? 0.5 : 0.24, metres: got[1] * 0.3048 } : null;
}

const WORDS: [RegExp, string][] = [
  [/TS/, "thunderstorm"], [/GR|GS/, "hail"], [/FZ(RA|DZ)/, "freezing rain"], [/SN/, "snow"], [/\+\w*RA/, "heavy rain"], [/SHRA/, "showers"], [/RA/, "rain"], [/DZ/, "drizzle"],
  [/DS|SS|DU|SA/, "dust"], [/FG/, "fog"], [/FU/, "smoke"], [/BR/, "mist"], [/HZ/, "haze"],
];
/** The two things that matter most, in words. */
export function weatherWords(codes: string): string {
  const out: string[] = [];
  for (const [find, word] of WORDS) {
    if (find.test(codes) && !out.some((w) => w.includes(word))) out.push(word);
  }
  return out.slice(0, 2).join(" and ");
}

const WAYS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
const COVER = { FEW: "A few clouds", SCT: "Scattered clouds", BKN: "Mostly cloudy", OVC: "Overcast" };
const whole = new Intl.NumberFormat("en-IN");
export const sight = (m: number): string => (m >= 10_000 ? "10 km or more" : m >= 5000 ? `${Math.round(m / 1000)} km` : `${whole.format(m)} m`);

/** One report as a few short sentences. What it does not say is left out. */
export function inWords(r: AirportReport): string {
  const what = weatherWords(r.weather);
  const parts: string[] = [];
  if (r.visibility !== null) parts.push(`One can see ${sight(r.visibility)}${what ? `, ${what}` : ""}`);
  else if (what) parts.push(what[0].toUpperCase() + what.slice(1));
  if (r.wind_knots !== null) {
    parts.push(r.wind_knots < 1 ? "No wind" : `Wind ${Math.round(r.wind_knots * 1.852)} km/h${
      r.wind_from === null ? " from changing directions" : ` from the ${WAYS[Math.round(r.wind_from / 45) % 8]}`}${
      r.gust_knots ? `, gusts ${Math.round(r.gust_knots * 1.852)}` : ""}`);
  }
  if (r.temp !== null) parts.push(`${Math.round(r.temp)}°C`);
  const top = r.hidden_sky ? null : [...r.clouds].sort((a, b) => "FEW SCT BKN OVC".indexOf(b[0]) - "FEW SCT BKN OVC".indexOf(a[0]) || a[1] - b[1])[0];
  if (r.hidden_sky) parts.push("The sky cannot be seen");
  else if (top) parts.push(`${COVER[top[0]] ?? "Clouds"} at ${whole.format(Math.round((top[1] * 0.3048) / 10) * 10)} m`);
  return parts.length ? `${parts.join(". ")}.` : "";
}

/** What aircraft lose before landing, in words. Under 4 minutes is an ordinary day. */
export function delayWords(d: Delay): string {
  const m = Math.round(d.minutes);
  const how = m < 4 ? "Hardly any waiting before landing" : `${m < 8 ? "Some" : "Long"} waiting before landing, about ${m} min`;
  return `${how}. Measured on ${d.landings} landings in the last hour.`;
}
