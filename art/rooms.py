"""The inside of the aircraft: a window seat and a flight deck.

Window seat: the middle of the glass is the origin and +x points outside.
Flight deck: the pilot's eyes are the origin and +y points ahead.
"""

import numpy as np
from shapes import Kit, box, grid, spun

WALL, REVEAL, SEAL = "#e4e2dd", "#f3f1ec", "#5c6470"
SEAT, CLOTH = "#2b3a5e", "#b0186a"
FRAME, SHELF, PANEL, BEZEL, KNOB = "#8a94a3", "#2a303c", "#59677a", "#171b23", "#c4cad3"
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


def cabin():
    global EYE
    EYE = np.array([-0.5, 0.0, 0.05])
    kit = Kit()

    def wall(u, v, out):
        # The wall leans in above and below the window, as the body is round.
        return np.array([-0.19 * v * v - 0.02 * v + out - 0.075, u, v])

    for k in range(-4, 5):
        y = k * PITCH
        half = PITCH / 2 - 0.0015
        holed(kit, wall, (y - half, y + half, -0.36, 0.36), (y - 0.165, y + 0.165, -0.24, 0.24),
              [(1.0, 0), (0.9, 0.012), (0.79, 0.06), (0.765, 0.068)], [WALL, REVEAL, REVEAL, SEAL])
        # The blind, pushed almost all the way up
        kit.add("body", *box((-0.008, y, 0.182), (0.004, 0.27, 0.05)), "#d3d0c9")
        kit.add("body", *box((-0.014, y, 0.160), (0.012, 0.07, 0.009)), "#bdbab3")
        for low, high in ((-1.25, -0.36), (0.36, 1.0)):
            pts = [wall(u, v, 0) for v in np.linspace(low, high, 14) for u in np.linspace(y - half, y + half, 8)]
            kit.add("body", pts, face_in(pts, grid(14, 8)), WALL)
    # Dark behind the gaps between panels
    pts = [wall(u, v, 0.006) for v in np.linspace(-1.25, 1, 20) for u in (-4.5 * PITCH, 4.5 * PITCH)]
    for k in range(-4, 4):
        c = (k + 0.5) * PITCH
        pts = [wall(u, v, 0.006) for v in np.linspace(-1.25, 1, 24) for u in (c - 0.03, c + 0.03)]
        kit.add("body", pts, face_in(pts, grid(24, 2)), "#9b988f")
    # Rail, and the seats in front and behind
    kit.add("body", *box((-0.17, 0, -0.62), (0.03, 9 * PITCH, 0.035)), "#b9b6af")
    for y in (0.72, -0.62):
        seat(kit, y)
    # Overhead: the bin and its light strip
    pts = [(x, u, z) for x, z in ((-0.24, 0.93), (-0.34, 0.9), (-0.5, 0.94), (-0.9, 1.1)) for u in np.linspace(-2.4, 2.4, 12)]
    kit.add("body", pts, face_in(pts, grid(4, 12)), "#dad8d3")
    return kit


def rounded(kit, centre, size, colour, corner=4.0, rows=11, n=36):
    """A soft block, like a cushion."""
    pts = []
    for k in range(rows):
        t = -1 + 2 * k / (rows - 1)
        r = max(0.0, 1 - abs(t) ** corner) ** (1 / corner)
        r = max(r, 0.02)
        for x, y in opening(1, 1, n, corner):
            pts.append((x * r * size[0] / 2 + centre[0], y * r * size[1] / 2 + centre[1], t * size[2] / 2 + centre[2]))
    kit.add("body", pts, grid(rows, n, wrap=True), colour, smooth=60, solid=True)


def seat(kit, y):
    rounded(kit, (-0.43, y, -0.5), (0.44, 0.13, 1.15), SEAT)
    rounded(kit, (-0.43, y - 0.012, 0.13), (0.34, 0.15, 0.3), SEAT, 3.2)
    rounded(kit, (-0.43, y - 0.012, 0.2), (0.3, 0.156, 0.18), CLOTH, 6)


# Panes of the windscreen: (left, right, bottom, top) in degrees from straight ahead.
PANES = [(-104, -66, -15, 24), (-61, -30, -13, 25), (-25.5, 25, -11.5, 26), (29.5, 58, -11.5, 25), (62, 84, -11, 22)]


def cockpit():
    global EYE
    EYE = np.zeros(3)
    kit = Kit()

    def shell(az, el, out):
        a, e = np.radians(az), np.radians(el)
        # Flatter in front than a ball, and wider on the co-pilot's side.
        r = (1.02 + 0.10 * np.sin(a) + 0.12 * np.cos(2 * a) + out) / (1 + 0.45 * np.sin(max(e, 0)))
        return np.array([r * np.sin(a) * np.cos(e), r * np.cos(a) * np.cos(e), r * np.sin(e)])

    cuts = [-112, -63.5, -27.8, 27.3, 60, 92]
    for (l, r, b, t), c0, c1 in zip(PANES, cuts, cuts[1:]):
        holed(kit, shell, (c0, c1, -22, 34), (l, r, b, t), [(1.0, 0), (0.985, 0.012), (0.97, 0.05), (0.955, 0.055)],
              [FRAME, "#a2abb8", "#6f7988", "#30353f"], n=72, corner=9)
    pts = [shell(a, e, 0) for e in np.linspace(34, 80, 8) for a in np.linspace(-112, 92, 40)]
    kit.add("body", pts, face_in(pts, grid(8, 40)), "#7c8695")
    pts = [shell(a, e, 0) for e in np.linspace(-70, -22, 8) for a in np.linspace(-112, 92, 40)]
    kit.add("body", pts, face_in(pts, grid(8, 40)), "#6c7685")
    # Overhead switches
    for i in range(5):
        for j in range(4):
            p = shell(-12 + 9 * i, 40 + 5.5 * j, -0.02)
            kit.add("body", *box(p, (0.05, 0.018, 0.022)), KNOB if (i + j) % 3 else "#3a4150")

    # The shelf over the instruments: a soft edge towards the pilot
    prof = [(1.12, -0.255), (0.98, -0.205), (0.80, -0.182), (0.70, -0.180), (0.665, -0.187), (0.652, -0.203), (0.66, -0.218), (0.70, -0.224)]
    xs = np.linspace(-0.62, 1.35, 30)
    pts = [(x, y - 0.10 * max(0, abs(x - 0.36) - 0.62) ** 1.5, z) for y, z in prof for x in xs]
    kit.add("body", pts, face_in(pts, grid(len(prof), 30)), SHELF, smooth=60)
    # The panel under it, leaning back
    def panel(x, h, out=0.0):
        lean = np.radians(14)
        return np.array([x, 0.715 + h * np.sin(lean) - out * np.cos(lean), -0.215 - h * np.cos(lean) + out * np.sin(lean)])
    pts = [panel(x, h) for h in np.linspace(0, 0.62, 10) for x in np.linspace(-0.62, 1.35, 24)]
    kit.add("body", pts, face_in(pts, grid(10, 24)), PANEL)
    for i, x in enumerate((-0.155, 0.095, 0.36, 0.625, 0.875)):
        w, h0, h1 = 0.113, 0.022, 0.248
        a, b = w + 0.011, 0.011
        ring_o = [(x - a, h0 - b), (x + a, h0 - b), (x + a, h1 + b), (x - a, h1 + b)]
        ring_i = [(x - w, h0), (x + w, h0), (x + w, h1), (x - w, h1)]
        lift = 0.009
        pts = [panel(*p) for p in ring_o] + [panel(*p, lift) for p in ring_o] + [panel(*p, lift) for p in ring_i] + [panel(*p, 0.004) for p in ring_i]
        f = [(r * 4 + k, r * 4 + (k + 1) % 4, r * 4 + 4 + (k + 1) % 4, r * 4 + 4 + k) for r in range(3) for k in range(4)]
        kit.add("body", pts, face_in(pts, f), BEZEL, flat=True)
        # The glass is its own part. The app draws the instruments on it.
        kit.add(f"screen{i}", [panel(*p, 0.004) for p in ring_i], face_in([panel(*p, 0.004) for p in ring_i], [(0, 1, 2, 3)]), "#0a0d14", flat=True)
        for k in range(6):
            kit.add("body", *box(panel(x - 0.09 + 0.036 * k, h1 + 0.03, 0.006), (0.02, 0.012, 0.01)), KNOB)
    # Row of dials along the shelf edge
    for k in range(9):
        kit.add("body", *spun([(-0.016, 0.001), (-0.0155, 0.0075), (0.004, 0.0085)], (0.13 + 0.055 * k, 0.652, -0.203), sides=16),
                KNOB if k % 2 else "#454d5c", solid=True)
    return kit


ROOMS = {"cabin": cabin, "cockpit": cockpit}
