/**
 * Control towers in India, where OpenStreetMap has one (ODbL, read on 25 December 2026).
 * Many airports, Mumbai, Chennai and Kolkata among them, have none on that map, so none is drawn.
 */

export interface Tower {
  code: string;
  name: string;
  lat: number;
  lon: number;
  /** Height in metres where it is published. Otherwise unknown. */
  height?: number;
  /** Only the air traffic building is mapped, so the tower may stand a little to the side. */
  roughly?: true;
}

const LIST: [string, string, number, number, number?, true?][] = [
  ["DEL", "Delhi", 28.55765, 77.09398, 102, true], ["BLR", "Bengaluru", 13.19883, 77.70527, 65], ["HYD", "Hyderabad", 17.23521, 78.4217],
  ["AMD", "Ahmedabad", 23.07021, 72.62142], ["GOX", "Goa Mopa", 15.73462, 73.86098], ["PAT", "Patna", 25.59066, 85.09337],
  ["JAI", "Jaipur", 26.82815, 75.81204], ["TRV", "Thiruvananthapuram", 8.47662, 76.91971], ["IXL", "Leh", 34.13982, 77.54736],
  ["IMF", "Imphal", 24.76333, 93.89678], ["CNN", "Kannur", 11.91322, 75.54496], ["HDO", "Hindon", 28.70437, 77.35958],
  ["STV", "Surat", 21.11762, 72.74004], ["TRZ", "Tiruchirappalli", 10.75881, 78.71179], ["HJR", "Khajuraho", 24.81601, 79.91408],
  ["KBK", "Kushinagar", 26.77088, 83.89316], ["JLR", "Jabalpur", 23.18301, 80.05695], ["DHM", "Dharamshala", 32.16517, 76.25952],
  ["SDW", "Sindhudurg", 15.99979, 73.53704], ["KJB", "Kurnool", 15.71354, 78.16302], ["TCR", "Thoothukudi", 8.72801, 78.02538],
  ["", "Mumbai Juhu", 19.09398, 72.83379],
];
export const TOWERS: Tower[] = LIST.map(([code, name, lat, lon, height, roughly]) => ({ code, name, lat, lon, height, roughly }));

/** Drawn this tall when the real height is not known. */
export const GUESS_M = 30;
/** Height of the Blender model, and of the eyes of someone in its cab. */
export const MODEL_M = 60;
export const EYES = 53.4 / MODEL_M;
export const tallOf = (t: Tower): number => t.height ?? GUESS_M;

export const about = (t: Tower): string => {
  const tall = t.height ? `${t.height} m tall` : `height not known, drawn ${GUESS_M} m tall`;
  return `${t.name} control tower, ${tall}${t.roughly ? ", place approximate" : ""}`;
};
