/** The aircraft made in Blender (see art/), and which one fits which type code. */

import bizjet from "./models/bizjet.glb?url";
import cabin from "./models/cabin.glb?url";
import cockpit from "./models/cockpit.glb?url";
import heli from "./models/heli.glb?url";
import narrow from "./models/narrow.glb?url";
import prop from "./models/prop.glb?url";
import tower from "./models/tower.glb?url";
import wide from "./models/wide.glb?url";

export type Kind = "narrow" | "wide" | "prop" | "bizjet" | "heli";
export type Room = "cabin" | "cockpit" | "tower";
const FILES: Record<Kind | Room, string> = { narrow, wide, prop, bizjet, heli, cabin, cockpit, tower };

/** Real length of each model in metres, and what to call it. */
export const KINDS: Record<Kind, { length: number; name: string }> = {
  narrow: { length: 37.6, name: "small jet" },
  wide: { length: 66.8, name: "large jet" },
  prop: { length: 27.2, name: "propeller aircraft" },
  bizjet: { length: 19.2, name: "private jet" },
  heli: { length: 10.4, name: "helicopter" },
};

const RULES: [Kind, RegExp][] = [
  ["heli", /^(EC\d|H1\d|H60|A109|A119|A139|A149|A169|A189|AS\d|B06|B4[0-3]|B505|S76|S92|MI\d|KA\d|R22|R44|R66|DHRU|ALH|GAZL)/],
  ["wide", /^(A30|A310|A33|A34|A35|A38|B74|B76|B77|B78|C17$|C5M|IL76|IL96|K35|MD11|DC10|A400|AN12|A124)/],
  ["prop", /^(AT[4-7]|DH[2-8]|D228|D328|C295|CN35|AN[23]|C130|C30J|SF34|SB20|JS\d|E120|MA60|B190|B350|BE[29]|BE[3-7]\d?$|PC6|PC12|PC21|TBM|C1\d\d|C20\d|C21\d|C25$|C42|P28|PA\d|DA4|DA6|SR2|P68|L410|F50|F27)/],
  ["bizjet", /^(C25|C5[015]|C56|C6[58]|C7[05]|CL[36]|E35L|E5|E545|E550|F2TH|F900|FA|G1\d\d|G2\d\d|GA|GL|GLF|H25|HA4|HDJT|LJ|PC24|PRM|BE40|ASTR|GALX|WW24)/],
];

/** The nearest shape we have. Unknown types are drawn as a small jet, the most common over India. */
export function kindOf(type: string | undefined): Kind {
  return RULES.find(([, rule]) => type && rule.test(type))?.[0] ?? "narrow";
}

const LENGTHS: Record<string, number> = {
  A319: 33.8, A19N: 33.8, A320: 37.6, A20N: 37.6, A321: 44.5, A21N: 44.5, B737: 33.6, B738: 39.5, B38M: 39.5,
  B739: 42.1, B39M: 42.2, A332: 58.8, A333: 63.7, A339: 63.7, A359: 66.8, A35K: 73.8, A388: 72.7, B744: 70.7,
  B748: 76.3, B763: 54.9, B772: 63.7, B77L: 63.7, B77W: 73.9, B788: 56.7, B789: 62.8, B78X: 68.3, AT75: 27.2,
  AT76: 27.2, AT45: 22.7, AT46: 22.7, DH8D: 32.8, C172: 8.3, PC12: 14.4, BE20: 13.4, B350: 14.2, E50P: 12.8, E75L: 31.7, E75S: 31.7, E170: 29.9,
};
export function lengthOf(type: string | undefined): number {
  return LENGTHS[type ?? ""] ?? KINDS[kindOf(type)].length;
}

export interface Mesh {
  position: Float32Array;
  normal: Float32Array;
  colour: Float32Array;
  index: Uint32Array;
}
export type Model = Record<string, Mesh>;

/** Reads our own .glb files. The exporter in art/export.py always writes this one layout. */
export function readModel(file: ArrayBuffer): Model {
  const head = new DataView(file);
  if (file.byteLength < 20 || head.getUint32(0, true) !== 0x46546c67) throw new Error("Not a .glb file");
  const jsonSize = head.getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, jsonSize)));
  const start = 20 + jsonSize + 8;
  const read = (i: number) => {
    const a = doc.accessors[i];
    return { a, at: start + doc.bufferViews[a.bufferView].byteOffset };
  };
  const model: Model = {};
  for (const mesh of doc.meshes) {
    const { attributes, indices } = mesh.primitives[0];
    const p = read(attributes.POSITION);
    const n = read(attributes.NORMAL);
    const c = read(attributes.COLOR_0);
    const count = p.a.count as number;
    const normals = new Int8Array(file, n.at, count * 4);
    const colours = new Uint8Array(file, c.at, count * 4);
    const normal = new Float32Array(count * 3);
    const colour = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) {
        normal[i * 3 + k] = normals[i * 4 + k] / 127;
        colour[i * 3 + k] = colours[i * 4 + k] / 255;
      }
    }
    const x = read(indices);
    const Kind = x.a.componentType === 5125 ? Uint32Array : Uint16Array;
    model[mesh.name] = {
      position: new Float32Array(file.slice(p.at, p.at + count * 12)),
      normal, colour,
      index: Uint32Array.from(new Kind(file.slice(x.at, x.at + x.a.count * Kind.BYTES_PER_ELEMENT))),
    };
  }
  return model;
}

const loading = new Map<string, Promise<Model>>();
/** Downloads a model once. A failed download can be tried again. */
export function loadModel(name: Kind | Room): Promise<Model> {
  let got = loading.get(name);
  if (!got) {
    got = fetch(FILES[name]).then(async (res) => {
      if (!res.ok) throw new Error(`Model answered HTTP ${res.status}`);
      return readModel(await res.arrayBuffer());
    });
    got.catch(() => loading.delete(name));
    loading.set(name, got);
  }
  return got;
}

/** The same model in the form deck.gl draws. */
export function deckMesh(m: Mesh): object {
  return {
    attributes: {
      POSITION: { value: m.position, size: 3 },
      NORMAL: { value: m.normal, size: 3 },
      COLOR_0: { value: m.colour, size: 3 },
      TEXCOORD_0: { value: new Float32Array((m.position.length / 3) * 2), size: 2 },
    },
    indices: { value: m.index, size: 1 },
  };
}
