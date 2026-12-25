/**
 * Heights are stretched when far out, or an airliner at 11 km would look flat on the ground.
 * It shrinks a little with every step of zoom. In four big steps, hills and aircraft jumped.
 */
export function stretchFor(zoom: number): number {
  return 10 ** Math.min(1, Math.max(0, (10 - zoom) / 4.5));
}
