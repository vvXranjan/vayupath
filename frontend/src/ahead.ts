/** Loads the ground a followed aircraft is about to need, so a seat opens onto a finished view. */

/** The map tiles around a place: for each zoom, the one it is in and its neighbours. */
export function around(lat: number, lon: number, zooms: readonly number[], ring = 1): [z: number, x: number, y: number][] {
  const out: [number, number, number][] = [];
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  for (const z of zooms) {
    const n = 2 ** z;
    const x = Math.floor(((lon + 180) / 360) * n);
    const y = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        if (y + dy >= 0 && y + dy < n) out.push([z, (x + dx + n) % n, y + dy]);
      }
    }
  }
  return out;
}

export const fill = (template: string, [z, x, y]: readonly [number, number, number]): string =>
  template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));

/** Few at a time, each only once, and none at all while the server is in trouble. */
export class Ahead {
  private readonly known = new Set<string>();
  private queue: string[] = [];
  private busy = 0;
  private failures = 0;
  private restUntil = 0;

  constructor(
    private readonly get: (url: string) => Promise<unknown> = async (url) => {
      const r = await fetch(url, { priority: "low" } as RequestInit);
      if (!r.ok) throw new Error(String(r.status));
      // Read to the end, or the browser does not keep it.
      await r.arrayBuffer();
    },
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** The newest wishes come first. Old ones that never started are dropped. */
  want(urls: string[]): void {
    const fresh = urls.filter((u) => !this.known.has(u));
    this.queue = [...new Set([...fresh, ...this.queue])].slice(0, 120);
    this.next();
  }

  private next(): void {
    while (this.busy < 8 && this.queue.length && this.now() >= this.restUntil) {
      const url = this.queue.shift()!;
      if (this.known.has(url)) continue;
      if (this.known.size > 5000) this.known.clear();
      this.known.add(url);
      this.busy++;
      this.get(url).then(() => {
        this.failures = 0;
      }, () => {
        this.known.delete(url);
        if (++this.failures >= 6) {
          this.failures = 0;
          this.queue = [];
          this.restUntil = this.now() + 60_000;
        }
      }).finally(() => {
        this.busy--;
        this.next();
      });
    }
  }
}
