"""The inside of the aircraft: a window seat and a flight deck.

Window seat: the middle of the glass is the origin and +x points outside. The app repeats one
window section and one seat along the cabin, so the whole cabin is a small download.
Flight deck: the pilot's eyes are the origin and +y points ahead.
"""

import numpy as np
from shapes import Kit, box, grid, spun

WALL, REVEAL, SEAL = "#e9e7e2", "#f5f3ef", "#4d5561"
SEAT, STITCH, CLOTH = "#33456f", "#25335a", "#f0ede6"
SHELL, TRAY, POCKET = "#c9ccd2", "#d9dbdf", "#2a3656"
BIN, CEILING, CARPET, DADO = "#efede8", "#f4f3f0", "#3a4358", "#c3c4c6"
FRAME, SHELF, PANEL, BEZEL, KNOB = "#7f8998", "#262b36", "#59677a", "#14171f", "#c4cad3"
PITCH = 0.533  # Distance between windows


def opening(half_w, half_h, n=64, corner=4.2):
    """A rounded rectangle as points in order. More points where it bends."""
    t = np.linspace(0, 2 * np.pi, 4001) + np.pi / 4
    c, s = np.cos(t), np.sin(t)
    r = (abs(c / half_w) ** corner + abs(s / half_h) ** corner) ** (-1 / corner)
    p = np.c_[r * c, r * s]
    d = np.diff(p, axis=0)
    step = np.hypot(*d.T)
    bend = np.abs(np.diff(np.unwrap(np.arctan2(d[:, 1], d[:, 0])), append=0))
    bend[-1] = 0
    way = np.r_[0, np.cumsum(step / step.sum() + 1.2 * bend / bend.sum())]
    at = np.interp(np.arange(n) / n * way[-1], way, np.arange(4001))
    return p[np.round(at).astype(int)]


def edge_of(rect, dirs, middle):
    """Where rays from the middle meet the rectangle around it."""
    x0, x1, y0, y1 = rect
    out = []
    for d in dirs:
        d = d / np.linalg.norm(d)
        k = [((x1 if d[0] > 0 else x0) - middle[0]) / d[0] if abs(d[0]) > 1e-9 else np.inf,
             ((y1 if d[1] > 0 else y0) - middle[1]) / d[1] if abs(d[1]) > 1e-9 else np.inf]
        out.append(np.array(middle) + d * min(k))
    return np.array(out)


def holed(kit, place, rect, hole, depths, colours, n=64, corner=4.2, rows=7):
    """A wall panel with a rounded hole, then the frame that steps out to the glass.

    place(u, v, out) gives the real position. depths is a list of (shrink, out).
    """
    middle = ((hole[0] + hole[1]) / 2, (hole[2] + hole[3]) / 2)
    ring = opening((hole[1] - hole[0]) / 2, (hole[3] - hole[2]) / 2, n, corner)
    # Aim some rays exactly at the corners of the panel, so neighbours meet without gaps.
    outer = edge_of(rect, ring, middle)
    for cx in rect[:2]:
        for cy in rect[2:]:
            outer[np.argmin(np.hypot(outer[:, 0] - cx, outer[:, 1] - cy))] = (cx, cy)
    pts = []
    for k in range(rows):
        t = (k / (rows - 1)) ** 1.5
        pts += [place(*(np.array(middle) + ring[i] + (outer[i] - middle - ring[i]) * t), 0) for i in range(n)]
    faces = grid(rows, n, wrap=True)
    kit.add("body", pts, face_in(pts, faces), colours[0], smooth=30)
    for (s0, d0), (s1, d1), colour in zip(depths, depths[1:], colours[1:]):
        pts = [place(*(np.array(middle) + p * (s0 + (s1 - s0) * j / 3)), d0 + (d1 - d0) * j / 3) for j in range(4) for p in ring]
        kit.add("body", pts, face_in(pts, grid(4, n, wrap=True)), colour, smooth=30)


EYE = np.zeros(3)


def face_in(pts, faces):
    """Turn faces towards the viewer."""
    p = np.array(pts)
    f0 = [f for f in faces]
    score = 0
    for f in f0:
        a, b, c = p[f[0]], p[f[1]], p[f[2]]
        score += np.sign(np.cross(b - a, c - a) @ (EYE - a))
    return f0 if score >= 0 else [f[::-1] for f in f0]


MID = -1.76  # Middle of the cabin of a small jet
FLOOR = -1.13


def cabin():
    """Parts: bay (one window section, wall to middle), glow, seat, mid (a filler) and body (the ends)."""
    global EYE
    EYE = np.array([-0.9, 0.0, 0.0])
    kit = Kit()

    def wall(u, v, out):
        # The wall leans in above and below the window, as the body is round.
        return np.array([-0.19 * v * v - 0.02 * v + out - 0.075, u, v])

    half = PITCH / 2 - 0.0012

    def strip(part, line, colour, y0=-half, y1=half, across=6, smooth=40):
        """A surface through points (x, z), as long as one section."""
        pts = [(x, y, z) for x, z in line for y in np.linspace(y0, y1, across)]
        kit.add(part, pts, face_in(pts, grid(len(line), across)), colour, smooth=smooth)

    def section(part):
        n = len(kit.parts.get("body", []))
        holed(kit, wall, (-half, half, -0.36, 0.36), (-0.165, 0.165, -0.24, 0.24),
              [(1.0, 0), (0.95, 0.004), (0.88, 0.022), (0.80, 0.055), (0.765, 0.068)], [WALL, REVEAL, REVEAL, REVEAL, SEAL], n=88, rows=8)
        new = kit.parts["body"][n:]
        del kit.parts["body"][n:]
        kit.parts.setdefault(part, []).extend(new)
        # Behind the joint to the next section, so daylight does not come through
        back = [wall(u, v, 0.004) for v in np.linspace(-0.74, 0.62, 18) for u in (half - 0.03, half + 0.03)]
        kit.add(part, back, face_in(back, grid(18, 2)), "#b9b7b1")
        # The blind, pushed almost all the way up
        kit.add(part, *box((-0.008, 0, 0.180), (0.004, 0.27, 0.05)), "#dcdad4")
        rounded(kit, (-0.012, 0, 0.158), (0.012, 0.085, 0.011), "#b9b7b1", rows=7, n=20, part=part)
        side = lambda lo, hi, k: [tuple(wall(0, v, 0)[[0, 2]]) for v in np.linspace(lo, hi, k)]  # noqa: E731
        strip(part, side(-0.72, -0.36, 6), WALL)
        strip(part, [(-0.168, -0.72), (-0.172, -0.735), (-0.19, -0.74)], "#aeb0b3")
        strip(part, [(-0.19, -0.74), (-0.24, -0.90), (-0.30, -1.02), (-0.33, FLOOR)], DADO)
        strip(part, [(-0.33, FLOOR), (-0.8, FLOOR), (-1.3, FLOOR), (MID, FLOOR)], CARPET)
        strip(part, side(0.36, 0.60, 5), WALL)
        # Lamps and air outlets, then the bin and the ceiling
        strip(part, [(-0.155, 0.60), (-0.17, 0.625), (-0.26, 0.64), (-0.40, 0.64), (-0.56, 0.635)], "#dfddd8")
        strip(part, [(-0.56, 0.635), (-0.63, 0.65), (-0.69, 0.70), (-0.74, 0.79), (-0.775, 0.90), (-0.79, 1.0), (-0.78, 1.06)], BIN)
        strip(part, [(-0.742, 0.795), (-0.752, 0.80), (-0.756, 0.815)], "#9da1a8", -0.05, 0.05, 2)
        strip(part, [(-0.90, 1.17), (-1.05, 1.21), (-1.3, 1.235), (MID, 1.245)], CEILING)
        for dy in (-0.13, 0, 0.13):
            kit.add(part, *spun([(0.635, 0.022), (0.628, 0.02), (0.628, 0.001)], (-0.36, dy, 0), "z", 14), "#8d929b", smooth=20)

    section("bay")
    # Neighbours give the section the shade it will have in the row. They are not exported.
    for ob in list(kit.parts["bay"]):
        for dy in (-PITCH, PITCH):
            twin = ob.copy()
            twin.data = ob.data.copy()
            twin.location.y += dy
            import bpy

            bpy.context.scene.collection.objects.link(twin)
            kit.parts.setdefault("_shade", []).append(twin)
    strip("glow", [(-0.78, 1.06), (-0.83, 1.12), (-0.90, 1.17)], "#ffffff", -PITCH / 2, PITCH / 2)
    for dy in (-0.065, 0.065):
        kit.add("glow", *spun([(0.627, 0.001), (0.6275, 0.013)], (-0.44, dy, 0), "z", 14), "#fff4dc", flat=True)

    # One metre of floor and ceiling, stretched by the app to fill wide cabins
    for z, c in ((FLOOR, CARPET), (1.245, CEILING)):
        strip("mid", [(-0.5, z), (0.5, z)], c, across=2)

    # Both ends: a wall with a doorway and a curtain
    for y in (5.35, -4.35):
        for x0, x1 in ((0.0, -1.42), (-2.10, -3.52)):
            pts = [(x, y, z) for z in np.linspace(FLOOR, 1.3, 12) for x in np.linspace(x0, x1, 12)]
            kit.add("body", pts, face_in(pts, grid(12, 12)), "#d8d6d1")
        xs = np.linspace(-1.42, -2.10, 60)
        s = -np.sign(y) * 0.02
        pts = [(x, y + s + 0.022 * np.sin((x + 1.42) * 74), z) for z in np.linspace(FLOOR + 0.02, 1.3, 8) for x in xs]
        kit.add("body", pts, face_in(pts, grid(8, 60)), "#3d4f7c", smooth=80)

    seat(kit)
    return kit


def rounded(kit, centre, size, colour, corner=4.0, rows=11, n=36, part="body"):
    """A soft block, like a cushion."""
    pts = []
    for k in range(rows):
        t = -np.cos(np.pi * k / (rows - 1))
        r = max(0.02, max(0.0, 1 - abs(t) ** corner) ** (1 / corner))
        for x, y in opening(1, 1, n, corner):
            pts.append((x * r * size[0] / 2 + centre[0], y * r * size[1] / 2 + centre[1], t * size[2] / 2 + centre[2]))
    kit.add(part, pts, grid(rows, n, wrap=True), colour, smooth=60, solid=True)


def pillow(kit, part, line, colour, n=40, corner=3.4, cap=5, x=0.0):
    """Upholstery along a line. Each point is (y, z, width, depth). The ends are rounded off."""
    p = np.array(line, float)
    fine = np.linspace(0, len(p) - 1, 5 * (len(p) - 1) + 1)
    from scipy.interpolate import PchipInterpolator

    p = PchipInterpolator(np.arange(len(p)), p)(fine)
    d = np.gradient(p[:, :2], axis=0)
    d /= np.linalg.norm(d, axis=1)[:, None]
    rings = []

    def ring(c, along, w, dep):
        side = np.array([along[1], -along[0]])
        return [(x + a * w / 2, c[0] + b * dep / 2 * side[0], c[1] + b * dep / 2 * side[1]) for a, b in opening(1, 1, n, corner)]

    for k in range(cap):
        t = np.pi / 2 * k / cap
        rings.append(ring(p[0, :2] - d[0] * p[0, 3] / 2 * np.cos(t), d[0], p[0, 2] - p[0, 3] * (1 - np.sin(t)), max(0.004, p[0, 3] * np.sin(t))))
    rings += [ring(q[:2], v, q[2], q[3]) for q, v in zip(p, d)]
    for k in range(cap - 1, -1, -1):
        t = np.pi / 2 * k / cap
        rings.append(ring(p[-1, :2] + d[-1] * p[-1, 3] / 2 * np.cos(t), d[-1], p[-1, 2] - p[-1, 3] * (1 - np.sin(t)), max(0.004, p[-1, 3] * np.sin(t))))
    kit.add(part, [q for r in rings for q in r], grid(len(rings), n, wrap=True), colour, smooth=70, solid=True)


def seat(kit, part="seat"):
    """A passenger seat facing +y. The origin is on the floor, under the middle of the cushion."""
    z = FLOOR * 0
    pillow(kit, part, [(0.24, 0.43, 0.43, 0.10), (0.05, 0.42, 0.45, 0.12), (-0.18, 0.40, 0.44, 0.11)], SEAT)
    # Back cushion in panels, with darker seams between them
    pillow(kit, part, [(-0.19, 0.50, 0.42, 0.085), (-0.225, 0.62, 0.43, 0.095)], SEAT, cap=4)
    pillow(kit, part, [(-0.243, 0.70, 0.43, 0.09), (-0.262, 0.82, 0.42, 0.085)], SEAT, cap=4)
    pillow(kit, part, [(-0.272, 0.89, 0.42, 0.08), (-0.288, 0.99, 0.40, 0.075)], SEAT, cap=4)
    pillow(kit, part, [(-0.235, 0.47, 0.40, 0.06), (-0.305, 1.0, 0.375, 0.05)], STITCH, cap=3)
    # Headrest, with a clean cloth over the top
    pillow(kit, part, [(-0.285, 1.05, 0.33, 0.085), (-0.29, 1.13, 0.345, 0.095), (-0.295, 1.20, 0.32, 0.08)], SEAT)
    pillow(kit, part, [(-0.289, 1.115, 0.25, 0.108), (-0.294, 1.19, 0.25, 0.094)], CLOTH, corner=6, cap=5)
    # The hard shell behind, with the table, its catch and the pocket
    pillow(kit, part, [(-0.262, 0.42, 0.41, 0.05), (-0.30, 0.72, 0.415, 0.045), (-0.335, 1.02, 0.37, 0.04), (-0.342, 1.16, 0.30, 0.034)], SHELL, corner=5, cap=4)
    pillow(kit, part, [(-0.326, 0.70, 0.36, 0.02), (-0.352, 0.93, 0.36, 0.02)], TRAY, corner=9, cap=2)
    rounded(kit, (0, -0.372, 0.955), (0.05, 0.014, 0.022), "#8b909a", rows=7, n=20, part=part)
    pillow(kit, part, [(-0.292, 0.47, 0.35, 0.03), (-0.322, 0.62, 0.36, 0.045)], POCKET, corner=6, cap=3)
    for s in (-1, 1):
        pillow(kit, part, [(0.17, 0.60, 0.045, 0.035), (-0.20, 0.615, 0.045, 0.035)], "#474e5b", n=20, x=0.245 * s, cap=3)
        kit.add(part, *box((0.245 * s, -0.16, 0.47), (0.03, 0.09, 0.27)), "#6b717d")
        kit.add(part, *box((0.17 * s, -0.02, 0.18), (0.035, 0.30, 0.36)), "#7b818c")
    return z


# The windscreen, seen from the middle of the flight deck: (from, to) in degrees off the nose.
PANES = [(2.4, 36.5), (41.0, 70.0), (75.5, 99.0)]
CUTS = [0.0, 38.7, 72.8, 104.0]
DECK = np.array([0.53, -0.15, 0.0])  # Middle of the flight deck. The pilot sits left of it.
REACH_X, REACH_Y = 1.24, 1.25
SILL, HEAD = -0.215, 0.43


def cockpit():
    global EYE
    EYE = np.zeros(3)
    kit = Kit()

    def shell(u, v, out):
        """u is the way round in metres from the nose, v the height."""
        a = u / 1.2
        c, s = np.cos(a), np.sin(a)
        r = (abs(s / REACH_X) ** 2.5 + abs(c / REACH_Y) ** 2.5) ** (-1 / 2.5)
        up, down = max(0.0, v - 0.05), max(0.0, -v - 0.3)
        r = r * (1 - 0.42 * up**1.7) * (1 - 0.10 * down**2) + out
        return DECK + np.array([r * s, r * c, v])

    way = lambda deg: np.radians(deg) * 1.2  # noqa: E731
    for side in (1, -1):
        for (a, b), c0, c1 in zip(PANES, CUTS, CUTS[1:]):
            rect = sorted((side * way(c0), side * way(c1)))
            hole = sorted((side * way(a), side * way(b)))
            holed(kit, shell, (*rect, -0.34, 0.56), (*hole, SILL, HEAD),
                  [(1.0, 0), (0.985, 0.004), (0.965, 0.022), (0.945, 0.05), (0.935, 0.054)],
                  [FRAME, "#97a1ae", "#6c7584", "#535c6a", "#20242c"], n=72, corner=7, rows=8)
    us = np.linspace(way(104), way(256), 48)
    ring = np.linspace(way(-104), way(256), 84)
    skins = [(us, (-0.34, 0.56), "#737e8d", 16), (ring, (-0.62, -0.34), "#65707f", 7), (ring, (-1.12, -0.62), "#434b58", 8), (ring, (0.56, 0.80), "#828c9a", 7)]
    for u, (lo, hi), colour, rows in skins:
        pts = [shell(a, v, 0) for v in np.linspace(lo, hi, rows) for a in u]
        kit.add("body", pts, face_in(pts, grid(rows, len(u))), colour, smooth=50)
    # Ceiling and floor: rings that close towards the middle
    for v, colour in ((0.80, "#8f98a5"), (-1.12, "#2e343f")):
        pts = [DECK * [1, 1, 0] + [0, 0, v + 0.05 * np.sign(v) * (1 - k * k)] + (shell(a, v, 0) - DECK - [0, 0, v]) * k
               for k in np.linspace(1, 0.02, 9) for a in ring]
        kit.add("body", pts, face_in(pts, grid(9, len(ring))), colour, smooth=60)
    # A door behind
    pillow(kit, "body", [(-1.36, -1.0, 0.62, 0.03), (-1.30, 0.55, 0.62, 0.03)], "#8a94a2", corner=9, cap=2, x=0.53)

    def dial(at, r=0.011, tall=0.02, axis="z", colour=KNOB):
        prof = [(0, r * 1.15), (tall * 0.25, r * 1.1), (tall * 0.3, r * 0.85), (tall * 0.92, r * 0.78), (tall, r * 0.6), (tall, 0.0005)]
        if axis == "y":
            prof = [(-a, b) for a, b in prof]
        kit.add("body", *spun(prof, at, axis, 12), colour, smooth=50, solid=True)

    # Overhead panel, leaning back over the middle
    lean = np.radians(20)
    over = lambda x, h, out=0.0: np.array([0.53 + x, 0.62 - h * np.cos(lean) - out * np.sin(lean), 0.555 + h * np.sin(lean) - out * np.cos(lean)])  # noqa: E731
    pts = [over(x, h, 0.0 if 0 < i < 9 else -0.03) for i, h in enumerate(np.linspace(0, 0.62, 10)) for x in np.linspace(-0.3, 0.3, 10)]
    kit.add("body", pts, face_in(pts, grid(10, 10)), "#4a5464", smooth=20)
    for r in range(9):
        for c in range(11):
            at = over(-0.25 + 0.05 * c, 0.055 + 0.062 * r, 0.004)
            if (r * 7 + c * 3) % 5 == 0:
                kit.add("body", *box(at, (0.03, 0.026, 0.012)), "#1c2129", flat=True)
                kit.add("lit", *box(at - [0, 0, 0.0065], (0.022, 0.006, 0.001)), ("#8fe0a8", "#ffd47a", "#9fd0ff")[(r + c) % 3], flat=True)
            elif (r + c) % 4 != 3:
                kit.add("body", *spun([(0, 0.006), (-0.004, 0.006), (-0.005, 0.003), (-0.018, 0.0022), (-0.02, 0.0005)], at, "z", 7), KNOB, solid=True)
    # Lettering and lines that glow after dark. Too small to read, so plain dashes will do.
    amber, white = "#ffb869", "#ffe9cf"
    flat = lambda x, h, w, d, colour=amber: kit.add(  # noqa: E731
        "lit", *box(over(x, h, 0.0075), (w, d, 0.0008)), colour, flat=True)
    for r in range(9):
        for c in range(11):
            x, h = -0.25 + 0.05 * c, 0.055 + 0.062 * r
            flat(x - 0.004 * ((r + c) % 3), h - 0.021, 0.014 + 0.004 * ((r * 3 + c) % 4), 0.0022, white if (r + c) % 7 == 0 else amber)
            if (r * 5 + c) % 3 == 0:
                flat(x + 0.013, h + 0.012, 0.007, 0.0018)
    for r in (1.5, 3.5, 6.5):
        for x0, x1 in ((-0.275, -0.11), (-0.09, 0.09), (0.11, 0.275)):
            flat((x0 + x1) / 2, 0.055 + 0.062 * r + 0.004, x1 - x0, 0.0014)
    for c in (-0.302, -0.1, 0.1, 0.302):
        kit.add("body", *box(over(c, 0.31, 0.002), (0.004, 0.58, 0.004)), "#343c49", flat=True)

    def room_at(y):
        """Half the width of the room this far forward."""
        k = min(1.0, max(0.0, abs(y - DECK[1]) / REACH_Y))
        return REACH_X * (1 - k**2.5) ** (1 / 2.5)

    # The shelf over the instruments: a soft edge towards the pilots
    prof = [(1.02, -0.27), (0.92, -0.222), (0.80, -0.196), (0.72, -0.186), (0.672, -0.188), (0.650, -0.198), (0.645, -0.212), (0.655, -0.224), (0.70, -0.230)]
    ts = np.linspace(-1, 1, 48)
    pts = [(DECK[0] + t * (room_at(y) - 0.015), y - 0.07 * max(0, abs(t) - 0.55) ** 1.5, z) for y, z in prof for t in ts]
    kit.add("body", pts, face_in(pts, grid(len(prof), 48)), SHELF, smooth=60)
    # Autopilot box in the middle of the shelf
    rounded(kit, (0.53, 0.70, -0.180), (0.56, 0.13, 0.082), "#39414e", corner=9)
    for k in range(4):
        x = 0.53 - 0.195 + 0.13 * k
        dial((x, 0.636, -0.200), 0.0115, 0.022, "y")
        # A glowing ring behind each knob, and its name
        ring = [(np.cos(t) * r0 + x, 0.6338, np.sin(t) * r0 - 0.200) for r0 in (0.0165, 0.0180) for t in np.linspace(0.5, 5.8, 20)]
        kit.add("lit", ring, face_in(ring, grid(2, 20)), amber, flat=True)
        kit.add("lit", *box((x + 0.032, 0.6336, -0.194), (0.018, 0.0008, 0.0022)), white, flat=True)
        kit.add("lit", *box((x + 0.030, 0.6336, -0.201), (0.013, 0.0008, 0.0022)), amber, flat=True)
    # One long window for speed, heading and height. The app writes in it.
    kit.add("body", *box((0.53, 0.6345, -0.160), (0.47, 0.003, 0.034)), "#07090d", flat=True)
    glass = [(0.53 - 0.225, 0.6322, -0.174), (0.53 + 0.225, 0.6322, -0.174), (0.53 + 0.225, 0.6322, -0.146), (0.53 - 0.225, 0.6322, -0.146)]
    kit.add("screen5", glass, face_in(glass, [(0, 1, 2, 3)]), "#0a0d14", flat=True)

    # The panel under it, leaning back
    def panel(x, h, out=0.0):
        a = np.radians(14)
        return np.array([x, 0.715 + h * np.sin(a) - out * np.cos(a), -0.215 - h * np.cos(a) + out * np.sin(a)])

    w0 = room_at(0.72) - 0.03
    pts = [panel(DECK[0] + t * w0, h) for h in np.linspace(0, 0.70, 14) for t in np.linspace(-1, 1, 40)]
    kit.add("body", pts, face_in(pts, grid(14, 40)), PANEL)
    for i, x in enumerate((-0.155, 0.095, 0.53, 0.965, 1.215)):
        w, h0, h1 = 0.113, 0.046 + 0.022 * (i == 2), 0.272 + 0.022 * (i == 2)
        a, b = w + 0.010, 0.010
        outer = opening(a, (h1 - h0) / 2 + b, 48, 14)
        mid = (h0 + h1) / 2
        rings = [[panel(x + u * k, mid + v * k, lift) for u, v in outer] for k, lift in ((1.0, 0), (1.0, 0.007), (0.985, 0.010), (0.93, 0.010), (0.915, 0.004))]
        pts = [q for r in rings for q in r]
        kit.add("body", pts, face_in(pts, grid(5, 48, wrap=True)), BEZEL, smooth=25)
        glass = [(x - w, h0), (x + w, h0), (x + w, h1), (x - w, h1)]
        # The glass is its own part. The app draws the instruments on it.
        kit.add(f"screen{i}", [panel(*p, 0.005) for p in glass], face_in([panel(*p, 0.005) for p in glass], [(0, 1, 2, 3)]), "#0a0d14", flat=True)
        for k in range(5):
            at = panel(x - 0.08 + 0.04 * k, h1 + 0.034, 0.0)
            dial(at, 0.0065, 0.013, "y", "#aeb5c0")
            name = [panel(x - 0.08 + 0.04 * k + u, h1 + 0.050 + v, 0.0015) for u, v in ((-0.008, 0), (0.008, 0), (0.008, 0.0022), (-0.008, 0.0022))]
            kit.add("lit", name, face_in(name, [(0, 1, 2, 3)]), amber, flat=True)
    # Between the seats: levers and radios
    kit.add("body", *box((0.53, 0.30, -0.86), (0.30, 0.86, 0.52)), "#414a58", flat=True)
    kit.add("body", *box((0.53, 0.30, -0.598), (0.27, 0.80, 0.006)), "#2f3642", flat=True)
    for s in (-1, 1):
        kit.add("body", *box((0.53 + 0.032 * s, 0.40, -0.53), (0.016, 0.03, 0.14)), "#9aa2ae", flat=True)
        rounded(kit, (0.53 + 0.032 * s, 0.395, -0.455), (0.05, 0.05, 0.035), "#e6e8eb", rows=9, n=24)
        rounded(kit, (0.53 + 0.10 * s, 0.24, -0.555), (0.022, 0.05, 0.08), "#c9ced6", rows=7, n=20)
        for r in range(4):
            kit.add("lit", *box((0.53 + 0.068 * s, 0.13 - 0.10 * r, -0.594), (0.08, 0.022, 0.002)), "#ffb95c" if r % 2 else "#8fe0a8", flat=True)
            for c in range(3):
                dial((0.53 + s * (0.035 + 0.035 * c), 0.09 - 0.10 * r, -0.595), 0.008, 0.016)
    # The other pilot's seat, and side shelves
    move = __import__("mathutils").Matrix.Translation
    # The left pilot's seat. The app draws it a second time on the right.
    seat(kit, "seat")
    for ob in kit.parts["seat"]:
        ob.data.transform(move((0.0, 0.08, FLOOR + 0.02)))
    # Wipers at rest, outside the glass
    for s in (-1, 1):
        kit.add("body", *box((0.53 + 0.26 * s, 1.155, -0.155), (0.44, 0.012, 0.014)), "#0d0f14", flat=True)
        kit.add("body", *box((0.53 + 0.16 * s, 1.165, -0.185), (0.018, 0.012, 0.075)), "#0d0f14", flat=True)
    for s in (-1, 1):
        rounded(kit, (DECK[0] + 1.06 * s, 0.12, -0.52), (0.26, 0.95, 0.10), "#525c6b", corner=8)
        kit.add("body", *spun([(-0.47, 0.016), (-0.44, 0.012), (-0.40, 0.014)], (DECK[0] + 1.0 * s, 0.30, 0), "z", 16), "#20242c", solid=True)
        rounded(kit, (DECK[0] + 1.0 * s, 0.30, -0.355), (0.042, 0.05, 0.12), "#20242c", corner=2.6)
    return kit


ROOMS = {"cabin": cabin, "cockpit": cockpit}
