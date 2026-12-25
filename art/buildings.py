"""An airport control tower. A general shape: real towers all differ, so it copies none."""

import numpy as np
from shapes import DARK, GLASS, GREY, METAL, Kit, grid

# Height of the roof in the model. The app scales it to the height of each real tower.
TALL = 60.0


def ring(radius, z, sides, turn=0.0):
    a = np.linspace(0, 2 * np.pi, sides, endpoint=False) + turn
    return [(r * np.cos(t), r * np.sin(t), z) for t, r in zip(a, np.broadcast_to(radius, sides), strict=True)]


def stack(kit, part, rings, colour, sides, cap=True, smooth=30.0):
    """A closed body through rings from the bottom to the top."""
    pts = [p for r in rings for p in r]
    faces = grid(len(rings), sides, wrap=True)
    if cap:
        faces += [tuple(range(sides))[::-1], tuple((len(rings) - 1) * sides + i for i in range(sides))]
    kit.add(part, pts, faces, colour, smooth=smooth, solid=True)


def tower():
    kit = Kit()
    round_ = 24
    # Offices at the foot
    for x, y, w, d, h in ((0, 0, 22, 16, 7), (9, -6, 14, 10, 4.5)):
        box = [(x + a * w / 2, y + b * d / 2, z) for z in (0, h) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        kit.add("body", box, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], "#d9d5cc", flat=True)
        glass = [(x + a * (w / 2 + 0.05), y + b * (d / 2 + 0.05), z) for z in (h - 2.4, h - 1.0) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        kit.add("glass", glass, [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], GLASS, flat=True)
    # The shaft, a little narrower in the middle
    shaft = [(4.6, 0), (4.1, 12), (3.7, 26), (3.8, 40), (4.6, 46)]
    stack(kit, "body", [ring(r, z, round_) for r, z in shaft], "#e4e1da", round_, smooth=50)
    for k in range(4):
        a = np.pi / 2 * k + np.pi / 4
        c, s = np.cos(a), np.sin(a)
        strip = [(c * r - s * w, s * r + c * w, z) for r, z in ((4.45, 8), (3.95, 26), (4.02, 42)) for w in (-0.45, 0.45)]
        kit.add("body", strip, [(0, 1, 3, 2), (2, 3, 5, 4)], DARK, flat=True)
    # Two decks that widen upwards, then the balcony
    stack(kit, "body", [ring(r, z, round_) for r, z in ((4.6, 45.5), (7.4, 48.4), (7.6, 50.6), (7.0, 50.9))], GREY, round_)
    stack(kit, "glass", [ring(7.62, z, round_) for z in (49.0, 50.1)], GLASS, round_, cap=False)
    stack(kit, "body", [ring(r, z, round_) for r, z in ((8.3, 50.9), (8.3, 51.3))], METAL, round_)
    # The cab: eight tall panes that lean outwards, so that they do not mirror the lamps inside
    sides, turn = 8, np.pi / 8
    stack(kit, "glass", [ring(r, z, sides, turn) for r, z in ((6.0, 51.3), (6.9, 55.6))], GLASS, sides, cap=False, smooth=5)
    for i in range(sides):
        a = turn + i * 2 * np.pi / sides
        c, s = np.cos(a), np.sin(a)
        post = [(c * (r + o) - s * w, s * (r + o) + c * w, z) for r, z in ((6.0, 51.3), (6.9, 55.6)) for o, w in ((0.1, -0.13), (0.1, 0.13), (-0.12, 0.13), (-0.12, -0.13))]
        kit.add("body", post, [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], "#f0eee9", flat=True)
    stack(kit, "body", [ring(r, z, sides, turn) for r, z in ((7.5, 55.6), (7.6, 56.3), (5.4, 57.2))], "#f0eee9", sides, smooth=20)
    # Handrail, radar bar and mast
    for z in (52.0, 52.5):
        stack(kit, "body", [ring(8.25, z, round_), ring(8.25, z + 0.07, round_)], METAL, round_, cap=False)
    stack(kit, "body", [ring(0.9, 57.2, 12), ring(0.9, 58.0, 12)], GREY, 12)
    bar = [(x, y, z) for z in (58.1, 58.7) for x, y in ((-2.6, -0.25), (2.6, -0.25), (2.6, 0.25), (-2.6, 0.25))]
    kit.add("body", bar, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], "#c8553d", flat=True)
    stack(kit, "body", [ring(r, z, 8) for r, z in ((0.14, 57.2), (0.05, TALL))], METAL, 8)
    return kit


BUILDINGS = {"tower": tower}
