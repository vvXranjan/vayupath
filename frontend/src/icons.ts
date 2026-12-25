/**
 * The aircraft as seen from far away: drawn once on a sheet, in every colour, with a dark edge.
 * Five outlines, so that a jumbo, a propeller aircraft and a helicopter can be told apart.
 */

import type { Kind } from "./models";
import { mix, type Palette, type RGB } from "./theme";

const CELL = 96;
const STEPS = 12;
const KINDS: Kind[] = ["narrow", "wide", "prop", "bizjet", "heli"];

/** Outlines with the nose up, on a square from -50 to 50. Only right halves; the left is mirrored. */
const HALF: Record<Kind, [number, number][]> = {
  narrow: [[0, -46], [3.4, -42], [5, -34], [5, -13], [42, 12], [42, 18], [5, 7], [4.2, 29], [16, 39], [16, 44], [0, 39]],
  wide: [[0, -48], [4.6, -44], [6.8, -35], [6.8, -17], [17, -10], [17, -15], [21, -15], [21, -7], [47, 13], [47, 19], [6.8, 6], [5.4, 29], [19, 40], [19, 45], [0, 40]],
  prop: [[0, -42], [3.8, -38], [4.8, -30], [4.8, -11], [15, -11], [15, -20], [19, -20], [19, -11], [44, -8], [44, -1], [4.8, 3], [3.6, 30], [17, 33], [17, 39], [0, 38]],
  bizjet: [[0, -44], [2.8, -39], [4, -30], [4, -4], [35, 15], [35, 20], [4, 13], [4, 16], [9, 16], [9, 28], [4, 30], [15, 39], [15, 44], [0, 41]],
  heli: [[0, -26], [7, -22], [9, -12], [7, 2], [2.6, 10], [2.6, 34], [9, 34], [9, 39], [0, 41]],
};

function outline(kind: Kind): Path2D {
  const right = HALF[kind];
  const path = new Path2D();
  right.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
  for (const [x, y] of [...right].reverse().slice(1, -1)) path.lineTo(-x, y);
  path.closePath();
  return path;
}

/** Which colour an aircraft gets. Heights are rounded to a dozen steps. */
export type Tint = number | "picked" | "odd" | "parked" | "unknown";
export const tintOf = (alt: number | undefined): Tint =>
  alt === undefined ? "unknown" : Math.min(STEPS - 1, Math.max(0, Math.floor((alt / 12_000) * STEPS)));

export interface Sheet {
  atlas: HTMLCanvasElement;
  mapping: Record<string, { x: number; y: number; width: number; height: number; anchorX: number; anchorY: number; mask: boolean }>;
}

export function drawSheet(p: Palette, dark: boolean): Sheet {
  const tints: [Tint, RGB][] = [
    ...Array.from({ length: STEPS }, (_, i): [Tint, RGB] => [i, bright(((i + 0.5) / STEPS) * 12_000, dark)]),
    ["picked", p.picked], ["odd", p.odd], ["parked", p.parked], ["unknown", dark ? [214, 224, 250] : [150, 164, 196]],
  ];
  const atlas = document.createElement("canvas");
  atlas.width = tints.length * CELL;
  atlas.height = KINDS.length * CELL;
  const c = atlas.getContext("2d")!;
  const mapping: Sheet["mapping"] = {};
  KINDS.forEach((kind, row) => {
    const shape = outline(kind);
    tints.forEach(([tint, colour], column) => {
      const [x, y] = [column * CELL, row * CELL];
      c.save();
      c.translate(x + CELL / 2, y + CELL / 2);
      c.scale(CELL / 112, CELL / 112);
      c.lineJoin = "round";
      // The edge keeps an aircraft readable on land, sea, cloud and other aircraft.
      c.strokeStyle = dark ? "rgb(8,12,30)" : "rgb(18,28,58)";
      c.lineWidth = 8;
      c.stroke(shape);
      c.fillStyle = `rgb(${colour.join(",")})`;
      c.fill(shape);
      if (kind === "heli") {
        c.strokeStyle = `rgb(${colour.join(",")})`;
        c.lineWidth = 4.5;
        for (const [a, b] of [[-36, -44], [36, -44]]) {
          c.beginPath();
          c.moveTo(a, b + 4);
          c.lineTo(-a, 32 - 4);
          c.stroke();
        }
      }
      c.restore();
      mapping[`${kind}-${tint}`] = { x, y, width: CELL, height: CELL, anchorX: CELL / 2, anchorY: CELL / 2, mask: false };
    });
  });
  return { atlas, mapping };
}

/** Small things need stronger, lighter colours than large ones to look the same. */
const RAMP: Record<"day" | "night", [RGB, RGB, RGB]> = {
  day: [[16, 190, 132], [34, 148, 255], [142, 96, 255]],
  night: [[62, 232, 178], [104, 192, 255], [204, 184, 255]],
};
function bright(alt: number, dark: boolean): RGB {
  const [low, mid, high] = RAMP[dark ? "night" : "day"];
  const k = Math.min(1, Math.max(0, alt / 12_000));
  return k < 0.5 ? mix(low, mid, k * 2) : mix(mid, high, k * 2 - 1);
}
/** The same colours as a strip, for the key under the map. */
export const ramp = (dark: boolean): string =>
  `linear-gradient(90deg, ${[0, 3000, 6000, 9000, 12_000].map((a) => `rgb(${bright(a, dark).join(",")})`).join(", ")})`;
