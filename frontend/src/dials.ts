/** The cockpit screens, drawn from the same live values as the panel. Unknown values stay blank. */

import { distance, duration } from "./words";

export interface Dials {
  /** Where it is probably going. */
  way?: import("./trip").Trip | null;
  callsign: string;
  type: string;
  shape: string;
  speed?: number; // m/s
  alt?: number; // m
  vrate?: number; // m/s
  heading?: number;
  /** What the crew has set on the autopilot, when the aircraft sends it. */
  setAlt?: number; // m
  setHeading?: number;
  climb: number;
  bank: number;
  age: number;
  ring: number;
  /** Other aircraft: metres to the right, metres ahead, metres above. */
  near: [number, number, number][];
}

export const SCREEN = 384;
/** The map screen shows this far ahead, in metres. */
export const REACH = 74_080; // 40 nautical miles
const WHITE = "#eef3fb";
const GREEN = "#7fe3a1";
const PINK = "#ff7ab8";
const QUIET = "#8b97ad";

type C = CanvasRenderingContext2D;

function text(c: C, s: string, x: number, y: number, px: number, colour = WHITE, align: CanvasTextAlign = "left", bold = false): void {
  c.font = `${bold ? "700 " : ""}${px}px B612, sans-serif`;
  c.fillStyle = colour;
  c.textAlign = align;
  c.textBaseline = "middle";
  c.fillText(s, x, y);
}

/** A strip of numbers that slides past a fixed box. */
function tape(c: C, x: number, w: number, value: number | undefined, step: number, px: number, left: boolean): void {
  const mid = SCREEN * 0.47;
  const half = 138;
  c.save();
  c.beginPath();
  c.rect(x, mid - half, w, half * 2);
  c.clip();
  c.fillStyle = "#1d2433";
  c.fillRect(x, mid - half, w, half * 2);
  if (value !== undefined) {
    const from = Math.ceil((value - half / px) / step) * step;
    for (let v = Math.max(0, from); v < value + half / px; v += step) {
      const y = mid - (v - value) * px;
      text(c, String(v), left ? x + w - 14 : x + 14, y, 17, QUIET, left ? "right" : "left");
      c.fillRect(left ? x + w - 9 : x, y - 1, 9, 2);
    }
  }
  c.restore();
  c.fillStyle = "#05070c";
  c.fillRect(x, mid - 19, w, 38);
  c.strokeStyle = WHITE;
  c.lineWidth = 2;
  c.strokeRect(x + 1, mid - 19, w - 2, 38);
  text(c, value === undefined ? "–" : String(Math.round(value)), x + w / 2, mid + 1, 24, WHITE, "center", true);
}

export function drawFlight(c: C, d: Dials): void {
  const S = SCREEN;
  const [cx, cy, r] = [S / 2 - 6, S * 0.47, 100];
  c.fillStyle = "#070a11";
  c.fillRect(0, 0, S, S);
  // Sky and ground, tilted like the real ones outside
  c.save();
  c.beginPath();
  c.rect(cx - r, cy - 138, r * 2, 276);
  c.clip();
  c.translate(cx, cy);
  c.rotate((-d.bank * Math.PI) / 180);
  const drop = d.climb * 7;
  c.fillStyle = "#2d7fc4";
  c.fillRect(-400, -600, 800, 600 + drop);
  c.fillStyle = "#7a5634";
  c.fillRect(-400, drop, 800, 600);
  c.fillStyle = WHITE;
  c.fillRect(-400, drop - 1, 800, 2.5);
  for (const a of [-20, -10, 10, 20]) {
    const y = drop - a * 7;
    c.fillRect(-34, y - 1, 68, 2);
    text(c, String(Math.abs(a)), 42, y, 14);
  }
  c.restore();
  c.fillStyle = "#05070c";
  c.strokeStyle = "#ffd35c";
  c.lineWidth = 5;
  for (const s of [-1, 1]) {
    c.beginPath();
    c.moveTo(cx + s * 72, cy);
    c.lineTo(cx + s * 30, cy);
    c.lineTo(cx + s * 30, cy + 10);
    c.stroke();
  }
  c.fillStyle = "#ffd35c";
  c.fillRect(cx - 3, cy - 3, 6, 6);
  tape(c, 4, 74, d.speed === undefined ? undefined : d.speed / 0.514444, 20, 1.5, true);
  tape(c, S - 98, 94, d.alt === undefined ? undefined : d.alt / 0.3048, 200, 0.16, false);
  text(c, "knots", 41, 22, 15, QUIET, "center");
  text(c, "feet", S - 51, 22, 15, QUIET, "center");
  text(c, d.heading === undefined ? "Heading unknown" : `Heading ${Math.round(d.heading) % 360}°`, cx, S - 38, 21, WHITE, "center", true);
  if (d.vrate !== undefined) {
    const up = Math.round((d.vrate * 196.85) / 100) * 100;
    text(c, up ? `${up > 0 ? "▲" : "▼"} ${Math.abs(up)}` : "Level", S - 51, S - 38, 17, GREEN, "center");
  }
}

/** The window over the instruments. Dashes mean that the aircraft does not send it. */
export function drawSet(c: C, d: Dials): void {
  const [W, H] = [SCREEN * 2, 48];
  c.fillStyle = "#05070c";
  c.fillRect(0, 0, W, H);
  const field = (label: string, value: string, x: number) => {
    text(c, label, x, H / 2 + 2, 15, "#c98f4a");
    c.font = "15px B612, sans-serif";
    text(c, value, x + c.measureText(label).width + 10, H / 2 + 1, 30, "#ffcf8a", "left", true);
  };
  field("KNOTS", d.speed === undefined ? "- - -" : String(Math.round(d.speed / 0.514444)), 14);
  field("SET HEADING", d.setHeading === undefined ? "- - -" : `${String(Math.round(d.setHeading) % 360).padStart(3, "0")}°`, 220);
  field("SET ALT", d.setAlt === undefined ? "- - - - -" : String(Math.round(d.setAlt / 0.3048 / 100) * 100), 520);
}

export function drawNear(c: C, d: Dials): void {
  const S = SCREEN;
  const [cx, cy, r] = [S / 2, S * 0.8, S * 0.66];
  c.fillStyle = "#070a11";
  c.fillRect(0, 0, S, S);
  c.strokeStyle = "#44506a";
  c.lineWidth = 2;
  for (const k of [0.5, 1]) {
    c.beginPath();
    c.arc(cx, cy, r * k, 0, Math.PI * 2);
    c.stroke();
  }
  text(c, "20", cx + 6, cy - r * 0.5 - 11, 15, QUIET);
  text(c, "40 NM", cx + 6, cy - r - 11, 15, QUIET);
  for (const [right, ahead, above] of d.near) {
    const [x, y] = [cx + (right / REACH) * r, cy - (ahead / REACH) * r];
    if (x < 8 || x > S - 8 || y < 8 || y > S - 40) continue;
    c.fillStyle = WHITE;
    c.beginPath();
    c.moveTo(x, y - 8);
    c.lineTo(x + 7, y);
    c.lineTo(x, y + 8);
    c.lineTo(x - 7, y);
    c.fill();
    const h = Math.round(above / 0.3048 / 100);
    text(c, `${h >= 0 ? "+" : "−"}${String(Math.abs(h)).padStart(2, "0")}`, x, y + (h >= 0 ? -18 : 19), 15, WHITE, "center");
  }
  c.fillStyle = PINK;
  c.beginPath();
  c.moveTo(cx, cy - 13);
  c.lineTo(cx + 9, cy + 11);
  c.lineTo(cx, cy + 5);
  c.lineTo(cx - 9, cy + 11);
  c.fill();
  c.fillStyle = "#070a11";
  c.fillRect(0, S - 34, S, 34);
  text(c, `${d.near.length} aircraft within 40 NM`, 14, S - 18, 16, QUIET);
}

export function drawFacts(c: C, d: Dials): void {
  const S = SCREEN;
  c.fillStyle = "#070a11";
  c.fillRect(0, 0, S, S);
  text(c, d.callsign, 20, 44, 38, PINK, "left", true);
  text(c, d.type, 20, d.way ? 74 : 84, 19, WHITE);
  text(c, `Drawn as a ${d.shape}`, 20, d.way ? 98 : 110, 16, QUIET);
  c.fillStyle = "#44506a";
  c.fillRect(20, 134, S - 40, 2);
  if (d.way) text(c, `${d.way.from[0]} to ${d.way.to[0]}, probably`, 20, 122, 16, WHITE);
  text(c, "Last heard", 20, 166, 17, QUIET);
  text(c, `${duration(d.age)} ago`, 20, 196, 27, WHITE, "left", true);
  if (d.ring > 0) {
    text(c, "Really within", 20, 246, 17, QUIET);
    text(c, distance(d.ring), 20, 276, 27, WHITE, "left", true);
    text(c, "9 times in 10", 20, 304, 17, QUIET);
  }
  text(c, "Not for navigation", 20, S - 24, 16, QUIET);
}
