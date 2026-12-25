/**
 * Questions in plain words, such as "which planes are circling near Delhi?"
 *
 * A question becomes a Search, and plain code runs the Search. Simple wording is read here,
 * by rules. Only what the rules cannot read goes to a language model on the server, and that
 * can answer with nothing but the same form. So no answer on screen is written by a model.
 */

import { AIRPORTS, everywhere, type Phase, wayTo } from "./airports";
import { type Kind, kindOf } from "./models";
import type { Mover } from "./motion";
import { cityOf, distanceKm, type Stop, tripNow } from "./trip";
import { findPlace, NAMES } from "./places";
import { whole } from "./words";

/** Same fields as Search in backend ask.py. */
export interface Search {
  cannot: "delay" | "future" | "past" | "person" | "other" | null;
  place: string | null;
  /** Where the flight probably started and ends. City names. */
  origin: string | null;
  destination: string | null;
  within_km: number | null;
  airline: string | null;
  shape: Kind | null;
  type: string | null;
  doing: "climbing" | "descending" | "level" | "circling" | "ground" | "flying" | "arriving" | "departing" | "unusual" | null;
  above_m: number | null;
  below_m: number | null;
  faster_kmh: number | null;
  slower_kmh: number | null;
  heading: (typeof WINDS)[number] | null;
  name: string | null;
  sort: "highest" | "lowest" | "fastest" | "slowest" | "nearest" | null;
  count: boolean;
}
const WINDS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
export const NOTHING: Search = {
  cannot: null, place: null, origin: null, destination: null, within_km: null, airline: null, shape: null, type: null, doing: null, above_m: null, below_m: null,
  faster_kmh: null, slower_kmh: null, heading: null, name: null, sort: null, count: false,
};

export const AIRLINES: [RegExp, string, string][] = [
  [/\bair ?india express\b/, "AXB", "Air India Express"], [/\bair ?india\b/, "AIC", "Air India"], [/\bindigo\b/, "IGO", "IndiGo"],
  [/\bakasa( air)?\b/, "AKJ", "Akasa Air"], [/\bspice ?jet\b/, "SEJ", "SpiceJet"], [/\balliance air\b/, "LLR", "Alliance Air"],
  [/\bstar air\b/, "SDG", "Star Air"], [/\bblue ?dart\b/, "BDA", "Blue Dart"], [/\bemirates\b/, "UAE", "Emirates"],
  [/\bqatar( airways)?\b/, "QTR", "Qatar Airways"], [/\betihad\b/, "ETD", "Etihad"], [/\bfly ?dubai\b/, "FDB", "flydubai"],
  [/\bair ?arabia\b/, "ABY", "Air Arabia"], [/\bsri ?lankan( airlines)?\b/, "ALK", "SriLankan"], [/\bsingapore airlines\b/, "SIA", "Singapore Airlines"],
  [/\bthai airways\b/, "THA", "Thai Airways"], [/\blufthansa\b/, "DLH", "Lufthansa"], [/\bbritish airways\b/, "BAW", "British Airways"],
  [/\boman air\b/, "OMA", "Oman Air"], [/\bgulf air\b/, "GFA", "Gulf Air"], [/\bsaudia\b/, "SVA", "Saudia"],
  [/\bturkish( airlines)?\b/, "THY", "Turkish Airlines"], [/\bcathay( pacific)?\b/, "CPA", "Cathay Pacific"], [/\bmalaysia airlines\b/, "MAS", "Malaysia Airlines"],
];
const SHAPES: [RegExp, Kind][] = [
  [/\b(helicopters?|choppers?|helis?)\b/, "heli"], [/\b(private|business|biz) ?jets?\b/, "bizjet"],
  [/\b(wide-? ?bod(y|ies)|jumbos?|jumbo jets?|large jets?|big jets?)\b/, "wide"], [/\b(narrow-? ?bod(y|ies)|small jets?)\b/, "narrow"],
  [/\b(propellers?|props?|turbo-?props?)\b/, "prop"],
];
/** Models people name, and the type codes they fly under. The first few letters are enough. */
const TYPES: [RegExp, string][] = [
  [/\batrs?\b/, "AT"], [/\b(airbus )?a ?380s?\b/, "A388"], [/\b(airbus )?a ?350s?\b/, "A35"], [/\b(airbus )?a ?330s?\b/, "A33"],
  [/\b(airbus )?a ?321 ?neos?\b/, "A21N"], [/\b(airbus )?a ?320 ?neos?\b/, "A20N"], [/\b(airbus )?a ?321s?\b/, "A321"], [/\b(airbus )?a ?320s?\b/, "A320"],
  [/\b(boeing )?737 ?max\b/, "B3"], [/\b(boeing )?737s?\b/, "B73"], [/\b(boeing )?787s?\b|\bdreamliners?\b/, "B78"], [/\b(boeing )?777s?\b/, "B77"], [/\b(boeing )?747s?\b/, "B74"],
];
/** Codes that stand for a family, because people say "A320" for the new version too. */
const FAMILY: Record<string, [RegExp, string]> = {
  AT: [/^AT[4-7]/, "ATR"], A35: [/^A35/, "A350"], A33: [/^A33/, "A330"], A320: [/^A(320|20N)$/, "A320"], A321: [/^A(321|21N)$/, "A321"],
  B3: [/^B3[789]M$/, "737 MAX"], B73: [/^B(73\d|3[789]M)$/, "737"], B78: [/^B78/, "787"], B77: [/^B77/, "777"], B74: [/^B74/, "747"],
};
const CANNOT: [RegExp, NonNullable<Search["cannot"]>][] = [
  [/\b(delay(ed|s)?|late|on time|schedule(d)?|timetable|gate|terminal)\b/, "delay"],
  [/\b(tomorrow|tonight|next (hour|day|week)|will|forecast|predict)\b/, "future"],
  [/\b(yesterday|last (night|hour|week|month)|earlier|ago|history|this morning)\b/, "past"],
  [/\b(who (owns?|flies|flew)|who (is|are) (on|in|inside|on ?board|the)|owner|passengers?|pilots?|minister|celebrity|whose)\b/, "person"],
];
const DOING: [RegExp, NonNullable<Search["doing"]>][] = [
  [/\b(circling|circles?|holding( pattern)?|going (a?round )?in circles|loitering)\b/, "circling"],
  [/\b(unusual(ly)?|strange|odd|weird|emergenc(y|ies)|squawking|worth a look|in trouble)\b/, "unusual"],
  [/\b(landing|arriving|arrivals?|approaching|coming in(to)?|about to land|inbound)\b/, "arriving"],
  [/\b(taking off|departing|departures?|leaving|took off|outbound|just left)\b/, "departing"],
  [/\b(on the ground|parked|taxiing|taxying|grounded)\b/, "ground"],
  [/\b(climbing|going up|ascending|gaining height)\b/, "climbing"],
  [/\b(descending|going down|losing height)\b/, "descending"],
  [/\b(cruising|level|flying level)\b/, "level"],
  [/\b(in the air|airborne|flying|in the sky|in flight)\b/, "flying"],
];
const FILLER = new Set(("a an the all any are is am be there which what who whats where how many much number count of planes plane aircraft aircrafts airplane airplanes aeroplane aeroplanes " +
  "flight flights jet jets airliner airliners now right currently current moment at in on over near around close to by from and with that this these those show me list find tell see give i can you please " +
  "do does have has map india indian sky up most least than more less anything something everything its it going being see looking today live present presently just only out").split(" "));

const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*`;
const HIGH = String.raw`(?:above|over|higher than|more than|at least)`;
const LOW = String.raw`(?:below|under|lower than|less than|at most)`;
const LENGTH = String.raw`(feet|foot|ft|kilomet(?:er|re)s?|kms?|met(?:er|re)s?|m)\b`;
const SPEED = String.raw`(?:km\/h|kmh|kph|kmph|knots|kts?|mph)\b`;
const PACE: [RegExp, number][] = [[/knot|kt/, 1.852], [/mph/, 1.609], [/k/, 1]];

const value = (n: string, k?: string) => Number(n.replace(/,/g, "")) * (k ? 1000 : 1);
const metres = (n: number, unit: string) => (/^f/.test(unit) ? n * 0.3048 : /^k/.test(unit) ? n * 1000 : n);
const kmh = (n: number, unit: string) => n * (PACE.find(([u]) => u.test(unit))?.[1] ?? 1);

/** Reads what the rules can. `unread` holds the words they made nothing of. */
export function read(question: string, cities: Iterable<string> = []): { search: Search; unread: string[] } {
  const s: Search = { ...NOTHING };
  let q = ` ${question.toLowerCase().normalize("NFKC").replace(/[’']s\b/g, "").replace(/[?!;:"“”()]/g, " ").replace(/(?<!\d),|,(?!\d)|\.(?!\d)/g, " ").replace(/\s+/g, " ")} `;
  /** Take out the first match and hand it over. */
  const take = (pattern: RegExp | string, use: (m: RegExpMatchArray) => void): boolean => {
    const m = q.match(pattern);
    if (!m) return false;
    use(m);
    q = q.replace(m[0], " ");
    return true;
  };

  for (const [pattern, why] of CANNOT) if (pattern.test(q)) return { search: { ...s, cannot: why }, unread: [] };

  s.count = /\b(how many|number of|count)\b/.test(q);
  take(`within (?:a |about )?${NUM}(?:km|kms|kilomet(?:er|re)s?)\\b( of)?`, (m) => (s.within_km = Math.min(1000, Math.max(1, value(m[1], m[2])))));
  take(`(?:faster than|above|over|more than|at least) ${NUM}(${SPEED})`, (m) => (s.faster_kmh = Math.round(kmh(value(m[1], m[2]), m[3]))));
  take(`(?:slower than|below|under|less than) ${NUM}(${SPEED})`, (m) => (s.slower_kmh = Math.round(kmh(value(m[1], m[2]), m[3]))));
  take(`${HIGH} (?:fl|flight level) ?(\\d{2,3})\\b`, (m) => (s.above_m = Math.round(Number(m[1]) * 30.48)));
  take(`${LOW} (?:fl|flight level) ?(\\d{2,3})\\b`, (m) => (s.below_m = Math.round(Number(m[1]) * 30.48)));
  take(`between ${NUM}(?:${LENGTH})? ?and ${NUM}${LENGTH}`, (m) => {
    s.above_m = Math.round(metres(value(m[1], m[2]), m[3] ?? m[6]));
    s.below_m = Math.round(metres(value(m[4], m[5]), m[6]));
  });
  take(`${HIGH} ${NUM}${LENGTH}`, (m) => (s.above_m = Math.round(metres(value(m[1], m[2]), m[3]))));
  take(`${LOW} ${NUM}${LENGTH}`, (m) => (s.below_m = Math.round(metres(value(m[1], m[2]), m[3]))));

  for (const [pattern, code] of AIRLINES) if (!s.airline) take(pattern, () => (s.airline = code));
  for (const [pattern, code] of TYPES) if (!s.type) take(pattern, () => (s.type = code));
  for (const [pattern, kind] of SHAPES) if (!s.shape && !s.type) take(pattern, () => (s.shape = kind));

  for (const [word, sort] of [["highest", "highest"], ["lowest", "lowest"], ["fastest", "fastest"], ["slowest", "slowest"], ["nearest|closest", "nearest"]] as const) {
    if (!s.sort) take(new RegExp(`\\b(?:${word})\\b`), () => (s.sort = sort));
  }
  take(/\b(?:heading|flying|going|bound|pointing) (?:towards? |to the )?(north|south)?[- ]?(east|west)?(?:wards?|bound)?\b/, (m) => {
    const at = `${m[1]?.[0] ?? ""}${m[2]?.[0] ?? ""}`.toUpperCase();
    if (at) s.heading = at as Search["heading"];
    // "flying" and "going" alone mean something else, so give the words back.
    else q += ` ${m[0]} `;
  });
  take(/\b(north|south)?(east|west)?bound\b/, (m) => (s.heading = (`${m[1]?.[0] ?? ""}${m[2]?.[0] ?? ""}`.toUpperCase() || null) as Search["heading"]));

  // "From" and "to" are about the route, except where the question is about an airport's traffic.
  const traffic = /\b(departures?|departing|leaving|taking off|took off|arrivals?|arriving|landing)\b/.test(q);
  const far = [...cities].map((c) => c.toLowerCase().replace(/[^a-z ]/g, "")).filter((c) => c.length > 2);
  const names = [...new Set([...NAMES, ...far])].sort((a, b) => b.length - a.length);
  if (s.sort !== "nearest" && !/\b(close|next|near) to\b|\bfrom above\b/.test(q)) {
    for (const [word, field] of [["from", "origin"], ["(?:to|for|towards)", "destination"]] as const) {
      const other = field === "origin" ? /\bto\b/ : /\bfrom\b/;
      if (traffic && !other.test(q)) continue;
      take(`\\b${word} (?:the )?(${names.join("|")})\\b`, (m) => (s[field] = findPlace(m[1])?.name ?? m[1].replace(/\b[a-z]/g, (c) => c.toUpperCase())));
    }
  }
  const towards = NAMES.map((n) => `\\b(?:to|into|towards) ${n}\\b`);
  for (const [i, name] of NAMES.entries()) {
    if (s.place) break;
    // Codes such as DEL are words in other sentences too ("bho"), but three letters rarely clash.
    if (!new RegExp(`\\b${name}\\b`).test(q)) continue;
    const to = new RegExp(towards[i]).test(q);
    const from = new RegExp(`\\bfrom ${name}\\b`).test(q);
    take(new RegExp(`\\b${name}\\b`), () => (s.place = findPlace(name)!.name));
    if (to && s.sort !== "nearest" && !/\bclose to\b|\bnext to\b/.test(q)) s.doing = "arriving";
    if (from && s.within_km === null) s.doing = "departing";
  }
  for (const [pattern, doing] of DOING) {
    take(pattern, () => {
      // "Flying" says little, so it gives way to anything more exact.
      if (!s.doing || s.doing === "flying") s.doing = doing;
    });
  }
  // What is left with a digit in it and letters before it is a callsign or a registration.
  take(/\b([a-z]{2,3}\d[a-z0-9]{0,4}|vt-?[a-z]{3})\b/, (m) => (s.name = m[1].toUpperCase()));
  // "Highest" already says it is about height, and so on.
  const unread = q.split(/[^a-z0-9-]+/).filter((w) => w && !FILLER.has(w));
  return { search: s, unread };
}

const WHY: Record<NonNullable<Search["cannot"]>, string> = {
  delay: "I cannot tell. This map has no timetables, only where aircraft are.",
  future: "I cannot tell. This map only knows about now.",
  past: "I cannot tell from here. Press Replay to see the last 24 hours.",
  person: "I cannot tell, and this map does not track people.",
  other: "That is not something this map knows. Ask about aircraft in the sky now.",
};
export const EXAMPLES = ["Which planes are circling near Delhi?", "How many IndiGo flights are in the air?", "Helicopters below 1,000 m", "Fastest plane near Mumbai", "Flights from Delhi to Mumbai", "What is landing at Bengaluru?"];

const SHAPE_NAME: Record<Kind, string> = { narrow: "small jets", wide: "large jets", prop: "propeller aircraft", bizjet: "private jets", heli: "helicopters" };
const DOING_NAME: Record<NonNullable<Search["doing"]>, string> = {
  climbing: "climbing", descending: "descending", level: "flying level", circling: "circling", ground: "on the ground",
  flying: "in the air", arriving: "likely coming in", departing: "likely leaving", unusual: "flying unusually",
};
const WIND_NAME = { N: "north", NE: "northeast", E: "east", SE: "southeast", S: "south", SW: "southwest", W: "west", NW: "northwest" };
/** "Near" without a distance. */
const NEAR_KM = 100;

/** The search in words, so people can see how their question was understood. */
export function inWords(s: Search): string {
  const airline = AIRLINES.find(([, code]) => code === s.airline)?.[2] ?? s.airline;
  const visits = s.doing === "arriving" || s.doing === "departing";
  const parts = [
    s.name && `named ${s.name}`, airline, s.type && `type ${FAMILY[s.type]?.[1] ?? s.type}`, s.shape && SHAPE_NAME[s.shape], s.doing && DOING_NAME[s.doing],
    s.origin && `from ${s.origin}`, s.destination && `to ${s.destination}`,
    s.heading && `heading ${WIND_NAME[s.heading]}`,
    s.above_m !== null && `above ${whole.format(s.above_m)} m`, s.below_m !== null && `below ${whole.format(s.below_m)} m`,
    s.faster_kmh !== null && `faster than ${whole.format(s.faster_kmh)} km/h`, s.slower_kmh !== null && `slower than ${whole.format(s.slower_kmh)} km/h`,
    s.place && (visits && s.within_km === null ? `at ${s.place}` : `within ${s.within_km ?? NEAR_KM} km of ${s.place}`),
    s.sort && `${s.sort} first`,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "all aircraft";
}

export interface Answer {
  /** The answer itself, in a sentence. */
  text: string;
  found: { m: Mover; fact: string }[];
  /** What the answer leaves out, when that matters. */
  note?: string;
}

/** Is this stop the place that was asked for? Known places by distance, others by name. */
function sameCity(stop: Stop, name: string): boolean {
  const place = findPlace(name);
  return place ? distanceKm(stop[2], stop[3], place.lat, place.lon) < 60
    : [cityOf(stop), stop[1], stop[0]].some((n) => n.toLowerCase() === name.toLowerCase());
}
/** "Mumbai to Delhi", or nothing when we do not know. */
export function wayText(m: Mover): string {
  const trip = tripNow(m.report, m.report);
  return trip ? `${cityOf(trip.from)} to ${cityOf(trip.to)}` : "";
}
const holding = (m: Mover) => m.report.notes?.some((n) => n.startsWith("Circling")) ?? false;
const metresText = (m: number) => `${whole.format(Math.max(0, Math.round(m / 10) * 10))} m`;

/** Runs the search over what is on the map now. */
export function answer(s: Search, movers: Iterable<Mover>, now: number, noNotes = false): Answer {
  if (s.cannot) return { text: WHY[s.cannot], found: [] };
  const place = s.place ? findPlace(s.place) : null;
  if (s.place && !place) return { text: `I do not know where ${s.place} is. Try a larger city nearby.`, found: [] };
  if (noNotes && (s.doing === "circling" || s.doing === "unusual")) {
    return { text: "This is worked out for live flights only. Leave the replay and ask again.", found: [] };
  }
  const phase: Phase | null = s.doing === "arriving" ? "Coming in" : s.doing === "departing" ? "Leaving" : null;
  const all = [...movers];
  let pool = all;
  let minutes = new Map<Mover, number>();
  if (phase) {
    const code = place && AIRPORTS.find((a) => a.name === place.name)?.code;
    if (place && !code) return { text: `${place.name} is not on our list of airports, so I cannot tell who is using it.`, found: [] };
    const visits = everywhere(all, now);
    const chosen = (code ? visits.get(code)! : [...visits.values()].flat()).filter((v) => v.phase === phase);
    pool = chosen.map((v) => v.m);
    minutes = new Map(chosen.flatMap((v) => (v.minutes ? [[v.m, v.minutes[1]] as const] : [])));
  }
  const limit = s.within_km ?? (phase ? Infinity : NEAR_KM);
  const found = pool.map((m) => {
    const p = m.place(now);
    return { m, p, km: place ? wayTo(p, place).km : 0 };
  }).filter(({ m, p, km }) => {
    const r = m.report;
    const v = r.vrate;
    const speed = r.speed === undefined ? null : r.speed * 3.6;
    const height = r.ground ? 0 : r.alt === undefined ? null : p.alt;
    if (place && km > limit) return false;
    if (s.origin || s.destination) {
      const trip = tripNow(r, r);
      if (!trip || (s.origin && !sameCity(trip.from, s.origin)) || (s.destination && !sameCity(trip.to, s.destination))) return false;
    }
    if (s.name && ![r.callsign, r.reg, r.reg?.replace("-", "")].some((n) => n?.includes(s.name!))) return false;
    if (s.airline && !(r.callsign?.startsWith(s.airline) && /\d/.test(r.callsign[3] ?? ""))) return false;
    if (s.type && !(FAMILY[s.type]?.[0].test(r.type ?? "") ?? r.type === s.type)) return false;
    // A missing type is drawn as a small jet, but that is not knowledge.
    if (s.shape && (!r.type || kindOf(r.type) !== s.shape)) return false;
    if (s.above_m !== null && !(height !== null && !r.ground && height > s.above_m)) return false;
    if (s.below_m !== null && !(height !== null && !r.ground && height < s.below_m)) return false;
    if (s.faster_kmh !== null && !(speed !== null && speed > s.faster_kmh)) return false;
    if (s.slower_kmh !== null && !(speed !== null && speed < s.slower_kmh)) return false;
    if (s.heading && (r.track === undefined || r.ground || WINDS[Math.round(r.track / 45) % 8] !== s.heading)) return false;
    switch (s.doing) {
      case "climbing": return !r.ground && v !== undefined && v > 1.5;
      case "descending": return !r.ground && v !== undefined && v < -1.5;
      case "level": return !r.ground && v !== undefined && Math.abs(v) <= 1.5;
      case "ground": return r.ground;
      case "flying": return !r.ground;
      case "circling": return holding(m);
      case "unusual": return !!r.notes?.length;
      default: return true;
    }
  });

  const high = (x: (typeof found)[number]) => (x.m.report.ground || x.m.report.alt === undefined ? null : x.p.alt);
  const fast = (x: (typeof found)[number]) => (x.m.report.ground ? null : (x.m.report.speed ?? null));
  const by = (get: (x: (typeof found)[number]) => number | null, down: boolean) => {
    const known = found.filter((x) => get(x) !== null);
    return known.sort((a, b) => (get(a)! - get(b)!) * (down ? -1 : 1));
  };
  const list = s.sort === "highest" ? by(high, true) : s.sort === "lowest" ? by(high, false)
    : s.sort === "fastest" ? by(fast, true) : s.sort === "slowest" ? by(fast, false)
    : minutes.size ? by((x) => minutes.get(x.m) ?? x.km, false)
    : place ? by((x) => x.km, false) : by((x) => (x.m.report.callsign ? 0 : 1), false);

  const fact = (x: (typeof found)[number]): string => {
    const r = x.m.report;
    if (s.name) return wayText(x.m) || "Route not known";
    const away = place ? `${Math.round(x.km)} km away` : "";
    if (s.doing === "circling" || s.doing === "unusual") return r.notes?.join(". ") ?? away;
    if (minutes.has(x.m)) return `About ${Math.max(1, Math.round(minutes.get(x.m)!))} min`;
    if (s.sort === "fastest" || s.sort === "slowest" || s.faster_kmh !== null || s.slower_kmh !== null) return r.speed === undefined ? "" : `${whole.format(r.speed * 3.6)} km/h`;
    if (s.sort === "highest" || s.sort === "lowest" || s.above_m !== null || s.below_m !== null || !place) {
      return r.ground ? "On the ground" : r.alt === undefined ? "Height unknown" : metresText(x.p.alt);
    }
    return away;
  };
  const n = list.length;
  const best = s.sort && s.sort !== "nearest" && n ? `${list[0].m.report.callsign ?? list[0].m.report.hex}, ${fact(list[0])}` : "";
  return {
    note: s.origin || s.destination ? `Routes are looked up by callsign and probable. ${all.filter((m) => !m.report.ground && !tripNow(m.report, m.report)).length} aircraft have none that we know.` : undefined,
    text: !n ? "None that we can hear right now." : best || (n === 1 ? "1 aircraft." : `${whole.format(n)} aircraft.`),
    found: list.map((x) => ({ m: x.m, fact: fact(x) })),
  };
}

/** Whether typed text is a question for us, and not a callsign or a city. */
export const isQuestion = (text: string): boolean => /\S\s+\S/.test(text.trim()) && !findPlace(text);
