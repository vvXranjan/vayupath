/** Flights and airports the viewer wants to find again. Kept in this browser only. */

export interface Saved {
  flights: { hex: string; callsign: string }[];
  airports: string[];
}

const KEY = "vayupath-saved";
const MOST = 20;

/** Reads what is stored. It may be missing, damaged or edited by hand. */
export function load(): Saved {
  try {
    const got = JSON.parse(localStorage.getItem(KEY) ?? "null");
    const flights = Array.isArray(got?.flights) ? got.flights : [];
    const airports = Array.isArray(got?.airports) ? got.airports : [];
    return {
      flights: flights.filter((f: Saved["flights"][number]) => /^~?[0-9a-f]{6}$/.test(f?.hex) && /^[A-Z0-9-]{2,8}$/.test(f?.callsign)).slice(0, MOST),
      airports: airports.filter((a: unknown) => typeof a === "string" && /^[A-Z]{3}$/.test(a)).slice(0, MOST),
    };
  } catch {
    return { flights: [], airports: [] };
  }
}

/** Returns false when the browser does not allow storage. */
export function store(s: Saved): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify({ flights: s.flights.slice(0, MOST), airports: s.airports.slice(0, MOST) }));
    return true;
  } catch {
    return false;
  }
}

export function flip(s: Saved, what: { hex: string; callsign: string } | string): Saved {
  if (typeof what === "string") {
    return { ...s, airports: s.airports.includes(what) ? s.airports.filter((a) => a !== what) : [what, ...s.airports].slice(0, MOST) };
  }
  // A flight is its callsign. The aircraft that flies it changes from day to day.
  const has = s.flights.some((f) => f.callsign === what.callsign);
  return { ...s, flights: has ? s.flights.filter((f) => f.callsign !== what.callsign) : [what, ...s.flights].slice(0, MOST) };
}
