"""Soft shadows, then a small .glb file. Any 3D program can open the result."""

import json
import struct
from pathlib import Path

import bpy
import numpy as np


def join(objects, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    if len(objects) > 1:
        bpy.ops.object.join()
    objects[0].name = name
    return objects[0]


def shade(objects, samples=64, distance=4.0):
    """Bake how much open sky each corner can see."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    if not scene.world:
        scene.world = bpy.data.worlds.new("World")
    scene.world.light_settings.distance = distance
    mat = bpy.data.materials.new("Paint")
    for ob in objects:
        ob.data.materials.clear()
        ob.data.materials.append(mat)
        ob.data.color_attributes.new("Shade", "FLOAT_COLOR", "CORNER")
        ob.data.color_attributes.active_color = ob.data.color_attributes["Shade"]
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")


def arrays(ob, floor=0.35):
    me = ob.data
    me.calc_loop_triangles()
    n = len(me.loops)
    vi, co = np.empty(n, int), np.empty(len(me.vertices) * 3)
    me.loops.foreach_get("vertex_index", vi)
    me.vertices.foreach_get("co", co)
    normal = np.empty(n * 3)
    me.corner_normals.foreach_get("vector", normal)
    normal = normal.reshape(-1, 3)
    paint = np.empty(n * 4)
    me.color_attributes["Paint"].data.foreach_get("color", paint)
    paint = paint.reshape(-1, 4)[:, :3]
    if "Shade" in me.color_attributes:
        ao = np.empty(n * 4)
        me.color_attributes["Shade"].data.foreach_get("color", ao)
        ao = ao.reshape(-1, 4)[:, 0]
        # The same point seen from several faces should match, or edges look dirty.
        key = np.c_[vi, np.round(normal * 20).astype(int)]
        _, inv = np.unique(key, axis=0, return_inverse=True)
        inv = inv.ravel()
        ao = (np.bincount(inv, ao) / np.bincount(inv))[inv]
        paint = paint * (floor + (1 - floor) * np.clip(ao, 0, 1))[:, None]
    tri = np.empty(len(me.loop_triangles) * 3, int)
    me.loop_triangles.foreach_get("loops", tri)
    rows = np.c_[np.round(co.reshape(-1, 3)[vi], 4), np.round(normal * 127), np.round(paint * 255)]
    rows, inv = np.unique(rows, axis=0, return_inverse=True)
    return rows, inv.ravel()[tri]


def write(path: Path, parts: dict, about: str):
    blob, views, access, meshes, nodes = b"", [], [], [], []

    def put(data: np.ndarray, kind, comp, **extra):
        nonlocal blob
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": data.nbytes,
                      **({"byteStride": data.shape[1] * data.itemsize} if data.ndim > 1 else {})})
        blob += data.tobytes()
        blob += b"\0" * (-len(blob) % 4)
        access.append({"bufferView": len(views) - 1, "componentType": comp, "count": len(data), "type": kind, **extra})
        return len(access) - 1

    total = 0
    for name, ob in parts.items():
        rows, idx = arrays(ob)
        # glTF wants +y up. Ours is +z up, so the node below turns it.
        pos = rows[:, :3].astype("<f4")
        nor = np.c_[rows[:, 3:6], np.zeros(len(rows))].astype("i1")
        col = np.c_[rows[:, 6:9], np.full(len(rows), 255)].astype("u1")
        total += len(idx) // 3
        meshes.append({"name": name, "primitives": [{
            "attributes": {
                "POSITION": put(pos, "VEC3", 5126, min=pos.min(0).tolist(), max=pos.max(0).tolist()),
                "NORMAL": put(nor, "VEC3", 5120, normalized=True),
                "COLOR_0": put(col, "VEC4", 5121, normalized=True),
            },
            "indices": put(idx.astype("<u4" if len(rows) > 65535 else "<u2"), "SCALAR", 5125 if len(rows) > 65535 else 5123),
        }]})
        nodes.append({"mesh": len(meshes) - 1, "name": name, "rotation": [-0.70710678, 0, 0, 0.70710678]})
    doc = {"asset": {"version": "2.0", "generator": "VayuPath art/build.py", "copyright": about},
           "extensionsUsed": ["KHR_mesh_quantization"], "extensionsRequired": ["KHR_mesh_quantization"],
           "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": meshes,
           "accessors": access, "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob)) + struct.pack("<I4s", len(text), b"JSON")
                     + text + struct.pack("<I4s", len(blob), b"BIN\0") + blob)
    print(f"{path.name}: {total} triangles, {path.stat().st_size / 1024:.0f} KB")
