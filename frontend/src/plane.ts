/** A small airliner built from flat triangles. Nose points north, length is 1. */

type V = [number, number, number];

function build(shape: "plane" | "dart") {
  const pos: number[] = [];
  const nor: number[] = [];

  const tri = (a: V, b: V, c: V) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    for (const p of [a, b, c]) {
      pos.push(...p);
      nor.push(n[0] / len, n[1] / len, n[2] / len);
    }
  };
  const quad = (a: V, b: V, c: V, d: V) => {
    tri(a, b, c);
    tri(a, c, d);
  };

  // Tube through rings of [y, radius, height]. Rings run from nose to tail.
  const tube = (rings: [number, number, number][], x0 = 0, sides = 10) => {
    const at = ([y, r, z]: [number, number, number], i: number): V => {
      const a = (i / sides) * 2 * Math.PI;
      return [x0 + r * Math.cos(a), y, z + r * Math.sin(a)];
    };
    for (let k = 0; k + 1 < rings.length; k++) {
      for (let i = 0; i < sides; i++) {
        quad(at(rings[k], i), at(rings[k], i + 1), at(rings[k + 1], i + 1), at(rings[k + 1], i));
      }
    }
  };
  if (shape === "dart") {
    // A flat arrow for the view from far away. Two tones, so it reads at a dozen pixels.
    const nose: V = [0, 0.5, 0.06];
    const notch: V = [0, -0.22, 0.06];
    tri(nose, notch, [0.36, -0.5, 0]);
    tri(nose, [-0.36, -0.5, 0], notch);
    return pack();
  }
  tube([
    [0.5, 0.002, -0.008], [0.485, 0.02, -0.006], [0.45, 0.038, -0.002], [0.4, 0.05, 0],
    [-0.2, 0.05, 0], [-0.38, 0.03, 0.014], [-0.5, 0.006, 0.026],
  ]);

  // Thin plate with a top and bottom, from four outline points.
  const plate = (p: V[], t: V) => {
    const up = p.map((q): V => [q[0] + t[0], q[1] + t[1], q[2] + t[2]]);
    const dn = p.map((q): V => [q[0] - t[0], q[1] - t[1], q[2] - t[2]]);
    quad(up[0], up[1], up[2], up[3]);
    quad(dn[3], dn[2], dn[1], dn[0]);
    for (let i = 0; i < 4; i++) quad(dn[i], dn[(i + 1) % 4], up[(i + 1) % 4], up[i]);
  };
  for (const s of [1, -1]) {
    const order = (p: V[]) => (s === 1 ? p : p.reverse());
    plate(
      order([[0.03 * s, 0.0, -0.025], [0.48 * s, -0.17, 0.02], [0.48 * s, -0.115, 0.02], [0.03 * s, 0.17, -0.025]]),
      [0, 0, 0.007],
    );
    plate(
      order([[0.01 * s, -0.47, 0.02], [0.19 * s, -0.5, 0.03], [0.19 * s, -0.455, 0.03], [0.01 * s, -0.37, 0.02]]),
      [0, 0, 0.005],
    );
    tube([[0.15, 0.022, -0.055], [0.13, 0.028, -0.055], [0.03, 0.018, -0.05]], 0.165 * s, 8);
  }
  plate([[0, -0.48, 0.03], [0, -0.52, 0.2], [0, -0.45, 0.2], [0, -0.34, 0.04]], [0.005, 0, 0]);

  return pack();

  function pack() {
    return {
    attributes: {
      POSITION: { value: new Float32Array(pos), size: 3 },
      NORMAL: { value: new Float32Array(nor), size: 3 },
      TEXCOORD_0: { value: new Float32Array((pos.length / 3) * 2), size: 2 },
    },
    };
  }
}

export const planeMesh = build("plane");
export const dartMesh = build("dart");
