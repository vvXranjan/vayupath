"""Makes every model from code: python art/build.py [name ...]

Needs Blender 5 as a Python module: uv venv --python 3.11, then pip install bpy scipy.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import bpy  # noqa: E402
from export import join, shade, write  # noqa: E402
from planes import KINDS  # noqa: E402
from rooms import ROOMS  # noqa: E402

OUT = Path(__file__).parents[1] / "frontend" / "src" / "models"
ABOUT = "VayuPath, made with Blender. General shapes, not exact copies."


def main(names: list[str], keep: str | None) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, make in {**KINDS, **ROOMS}.items():
        if names and name not in names:
            continue
        kit = make()
        parts = {p: join(obs, p) for p, obs in kit.parts.items()}
        solid = [ob for p, ob in parts.items() if p != "disc"]
        # Spinning blades are see-through, so they must not darken the wing.
        if "disc" in parts:
            parts["disc"].hide_render = True
        shade(solid, distance=0.6 if name in ROOMS else 4.0)
        write(OUT / f"{name}.glb", parts, ABOUT)
        if keep:
            bpy.ops.wm.save_as_mainfile(filepath=f"{keep}/{name}.blend")


if __name__ == "__main__":
    args = sys.argv[1:]
    folder = args.pop(args.index("--blend") + 1) if "--blend" in args else None
    main([a for a in args if a != "--blend"], folder)
