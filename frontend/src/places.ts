/** Places people name in a question. Airports first, then other cities, all from general knowledge. */

import { AIRPORTS } from "./airports";

export interface Place {
  name: string;
  lat: number;
  lon: number;
}

const CITIES: [string, number, number][] = [
  ["Aurangabad", 19.88, 75.34], ["Colombo", 6.93, 79.86], ["Dhaka", 23.81, 90.41], ["Gwalior", 26.22, 78.18], ["Islamabad", 33.68, 73.05],
  ["Kabul", 34.56, 69.21], ["Kanpur", 26.45, 80.33], ["Karachi", 24.86, 67.01], ["Kathmandu", 27.72, 85.32], ["Lahore", 31.55, 74.34],
  ["Male", 4.18, 73.51], ["Mysuru", 12.3, 76.64], ["Nashik", 19.99, 73.79],
];
const ALSO: Record<string, string> = {
  "new delhi": "Delhi", bombay: "Mumbai", bangalore: "Bengaluru", madras: "Chennai", calcutta: "Kolkata", cochin: "Kochi",
  trivandrum: "Thiruvananthapuram", calicut: "Kozhikode", vizag: "Visakhapatnam", baroda: "Vadodara", poona: "Pune",
  goa: "Goa Dabolim", dabolim: "Goa Dabolim", mopa: "Goa Mopa", "north goa": "Goa Mopa", "south goa": "Goa Dabolim", benares: "Varanasi", banaras: "Varanasi", allahabad: "Prayagraj",
  mangalore: "Mangaluru", mysore: "Mysuru", trichy: "Tiruchirappalli", siliguri: "Bagdogra", ghaziabad: "Hindon", jewar: "Noida",
};

const plain = (s: string) => s.toLowerCase().replace(/\b(airport|city|international)\b/g, " ").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();

/** Every name we know, longest first, so "Goa Mopa" wins over "Goa". */
export const PLACES: Map<string, Place> = new Map(
  [
    ...CITIES.map(([name, lat, lon]) => [plain(name), { name, lat, lon }] as const),
    ...AIRPORTS.flatMap(({ name, code, lat, lon }) => [[plain(name), { name, lat, lon }], [code.toLowerCase(), { name, lat, lon }]] as const),
  ].sort((a, b) => b[0].length - a[0].length),
);
for (const [other, name] of Object.entries(ALSO)) PLACES.set(other, PLACES.get(plain(name))!);
export const NAMES = [...PLACES.keys()].sort((a, b) => b.length - a.length);

export const findPlace = (name: string): Place | null => PLACES.get(plain(name)) ?? null;
