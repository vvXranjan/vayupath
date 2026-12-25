/**
 * How much of India's traffic do we hear? Counted from our own log and set against the official
 * total. Volunteers run the receivers, so it depends on where they live, not on us.
 * Counted again with: npm run check:complete
 */

export const COUNT = {
  when: "24 and 25 December 2026",
  /** Take-offs and landings we heard in India, for each hour in which we listened all the time. */
  heard: 217,
  /** Official average: 239,826 aircraft movements in the 31 days of October 2026 (DGCA). */
  official: 322,
  /**
   * We mostly listened by day, when more aircraft fly than on average. At Delhi, Mumbai, Bengaluru
   * and Chennai together we heard 11% more than the official average, so our hours were at least
   * that much busier.
   */
  busier: 1.11,
  /** Single airports, an hour: what we heard, and the official average. */
  airports: [["Delhi", 58, 56], ["Mumbai", 38, 35], ["Bengaluru", 40, 31], ["Chennai", 18, 16], ["Hyderabad", 16, 21], ["Navi Mumbai", 2, 5], ["Ahmedabad", 0, 10]] as [name: string, ours: number, official: number][],
};
/** Out of ten flights in India, how many we show. */
export const OUT_OF_TEN = Math.round((10 * COUNT.heard) / (COUNT.official * COUNT.busier));

/** Airports on our list where we heard nobody land or leave. No receiver is close enough. */
export const DEAF: ReadonlySet<string> = new Set([
  "AMD", "GOI", "GOX", "GAU", "LKO", "VTZ", "CCJ", "NAG", "IDR", "SXR", "IXL", "RPR", "VNS", "IXB", "IXZ", "CJB", "IXM", "TRZ", "IXE",
  "STV", "UDR", "AYJ", "VGA", "IXJ", "DIB", "IMF", "HSR", "CNN", "JDH", "SAG", "BDQ", "JLR", "IXD",
]);
