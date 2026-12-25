"""Makes every model from code: python art/build.py [name ...]

Needs Blender 5 as a Python module: uv venv --python 3.11, then pip install bpy scipy.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import bpy  # noqa: E402
from buildings import BUILDINGS  # noqa: E402
from export import join, shade, write  # noqa: E402
from planes import GEAR, KINDS, wheels  # noqa: E402
from rooms import ROOMS  # noqa: E402

OUT = Path(__file__).parents[1] / "frontend" / "src" / "models"
ABOUT = "VayuPath, made with Blender. General shapes, not exact copies."


def main(names: list[str], keep: str | None) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, make in {**KINDS, **ROOMS, **BUILDINGS}.items():
        if names and name not in names:
            continue
        kit = make()
        if name in GEAR:
            wheels(kit, *GEAR[name])
        parts = {p: join(obs, p) for p, obs in kit.parts.items()}
        solid = [ob for p, ob in parts.items() if p not in ("disc", "gear", "glow", "lit", "_shade")]
        if name == "cabin":
            # A seat is shaded on its own: it stands in many places.
            parts["seat"].location.x -= 50
        # Spinning blades are see-through, so they must not darken the wing.
        for part in ("disc", "gear"):
            if part in parts:
                parts[part].hide_render = True
        shade(solid, distance=0.7 if name in ROOMS else 8.0 if name in BUILDINGS else 4.0)
        parts.pop("_shade", None)
        write(OUT / f"{name}.glb", parts, ABOUT)
        if keep:
            bpy.ops.wm.save_as_mainfile(filepath=f"{keep}/{name}.blend")


if __name__ == "__main__":
    args = sys.argv[1:]
    folder = args.pop(args.index("--blend") + 1) if "--blend" in args else None
    main([a for a in args if a != "--blend"], folder)
