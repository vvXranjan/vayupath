/** Numbers in plain words. */

export const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function distance(m: number): string {
  if (m < 1000) return `${whole.format(Math.max(10, Math.round(m / 10) * 10))} m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

export function percent(share: number | null): string {
  return share === null ? "None yet" : `${Math.round(share * 100)}%`;
}

export function duration(s: number): string {
  const n = Math.max(0, Math.round(s));
  return n < 90 ? `${n} s` : `${Math.floor(n / 60)} min ${n % 60} s`;
}
