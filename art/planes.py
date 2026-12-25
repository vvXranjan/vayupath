"""Five kinds of aircraft. General shapes, not exact copies, and no airline's paint."""

import numpy as np
from shapes import BELLY, DARK, GLASS, GREY, LINE, METAL, WHITE, Hull, Kit, Wing, box, ring_colours, spun


def tube(length, r, nose, tail, droop=0.26, up=0.62, height=1.0):
    """An airliner body: round, with a drooping nose and a tail that sweeps up."""
    s, h = [], length / 2
    for t in (0, 0.02, 0.06, 0.13, 0.22, 0.34, 0.5, 0.7, 0.86, 1):
        k = (1 - (1 - t) ** 1.9) ** 0.6 if t else 0.02
        s.append((h - nose * t, r * k, r * k * height, -droop * r * (1 - t) ** 1.7))
    for t in (0, 0.12, 0.27, 0.45, 0.63, 0.8, 0.93, 1):
        k = 1 - 0.93 * t**1.55
        s.append((-h + tail * (1 - t), r * k, r * k * height, up * r * t**1.5))
    return Hull(s)


def windows(kit, hull, first, last, angle, step=0.533, half=(0.115, 0.165), gaps=()):
    y = first
    while y > last:
        if not any(a > y > b for a, b in gaps):
            kit.both("body", *hull.oval(y, angle, *half), GLASS, flat=True)
        y -= step


def windscreen(kit, hull, nose, length, scale=1.0):
    """Three panes on each side, given as (metres behind the nose, angle)."""
    top = length / 2
    for pane in (
        [(1.55, 88.6), (1.62, 57), (2.42, 60), (2.42, 88.8)],
        [(1.68, 54), (2.0, 27), (2.78, 35), (2.48, 57)],
        [(2.12, 25), (2.62, 17), (3.35, 27), (2.88, 34)],
    ):
        corners = [(top - (d - 0.12) * nose / 5.2 * scale, a) for d, a in pane]
        pts, faces = hull.patch(corners, lift=0.028)
        kit.both("body", pts, faces, GLASS)


def door(kit, hull, y, low, high, width=0.8):
    for a, b in (((y, low), (y, high)), ((y - width, low), (y - width, high))):
        e = 0.018
        kit.both("body", *hull.patch([(a[0] + e, a[1]), (b[0] + e, b[1]), (b[0] - e, b[1]), (a[0] - e, a[1])]), LINE)
    for ang in (low, high):
        d = 0.7
        kit.both("body", *hull.patch([(y, ang), (y, ang + d), (y - width, ang + d), (y - width, ang)]), LINE)


def engine(kit, x, y, z, r, length, part="accent"):
    """A fan engine. y is the front of the cowling."""
    p = [(0, r * 0.80), (0.03 * length, r * 0.9), (0.10 * length, r * 0.975), (0.32 * length, r), (0.6 * length, r * 0.93), (0.82 * length, r * 0.76)]
    lip = [(0.16 * length, r * 0.76), (0.05 * length, r * 0.755), (0, r * 0.80), (0.03 * length, r * 0.9)]
    c = (x, y, z)
    back = lambda prof: [(-a, b) for a, b in prof]  # noqa: E731
    kit.both(part, *spun(back(p[1:]), c), METAL if part == "body" else WHITE)
    kit.both("body", *spun(back(lip), c), METAL)
    kit.both("body", *spun(back([(0.16 * length, r * 0.76), (0.161 * length, r * 0.28)]), c), DARK)
    kit.both("body", *spun(back([(0.02 * length, 0.01), (0.07 * length, r * 0.13), (0.161 * length, r * 0.28)]), c), GREY)
    # Fan blades: thin lighter wedges on the dark disc.
    n = 18
    for k in range(n):
        a, b = 2 * np.pi * k / n, 2 * np.pi * (k + 0.42) / n
        q = [(x + rr * np.cos(t), y - 0.157 * length, z + rr * np.sin(t)) for rr, t in
             ((r * 0.28, a), (r * 0.75, a + 0.1), (r * 0.75, b + 0.1), (r * 0.28, b))]
        kit.both("body", q, [(0, 1, 2, 3)[::-1]], "#6c7482", flat=True)
    kit.both("body", *spun(back([(0.82 * length, r * 0.76), (0.80 * length, r * 0.55)]), c), DARK)
    kit.both("body", *spun(back([(0.74 * length, r * 0.57), (0.9 * length, r * 0.5), (1.02 * length, r * 0.4)]), c), METAL)
    kit.both("body", *spun(back([(0.95 * length, r * 0.36), (1.1 * length, r * 0.2), (1.2 * length, 0.01)]), c), DARK)


def details(kit, wing, fairings=(0.22, 0.42, 0.62), size=1.0, both=True):
    """Control surfaces, spoilers, walkway lines and the pods under the flaps."""
    add = kit.both
    for line in (
        [(0.02, 0.76), (0.34, 0.76), (0.62, 0.77)], [(0.62, 0.77), (0.62, 1.0)], [(0.34, 0.76), (0.34, 1.0)],
        [(0.64, 0.74), (0.84, 0.74)], [(0.64, 0.74), (0.64, 0.99)], [(0.84, 0.74), (0.84, 0.99)],
        [(0.05, 0.13), (0.84, 0.15)],
        [(0.16, 0.62), (0.58, 0.62)], *[[(s, 0.62), (s, 0.76)] for s in (0.16, 0.245, 0.33, 0.415, 0.5, 0.58)],
    ):
        add("body", *wing.strip(line, 0.045 * size), LINE)
    for s in (0.3, 0.45, 0.6, 0.75):
        add("body", *wing.strip([(s, 0.02), (s, 0.13)], 0.03 * size), LINE)
    for s in fairings:
        q = wing.on(s, 0.8, under=True)
        ln = 1.55 * size
        pts, faces = spun([(ln * a, ln * b) for a, b in ((0.75, 0.005), (0.6, 0.06), (0.3, 0.105), (-0.2, 0.1), (-0.7, 0.05), (-0.95, 0.005))], (0, 0, 0), sides=10)
        pts = pts * [0.85, 1, 1.25] + q + [0, 0, 0.02]
        add("body", pts, faces, GREY)


def airliner(length, r, half_span, wing_y, chords, engine_at, win, k, pinch_z=-0.6):
    kit = Kit()
    nose, tail = 2.7 * r, 7.0 * r
    hull = tube(length, r, nose, tail)
    v, f, c = hull.mesh(72)
    kit.add("body", v, f, c, solid=True)
    windscreen(kit, hull, nose, length)
    y0 = length / 2 - nose - 0.35 * r
    end = -length / 2 + tail * 0.72
    doors = (length / 2 - nose * 0.86, -length / 2 + tail * 0.66)
    for d in doors:
        door(kit, hull, d, -14, 42 if r < 2.5 else 34, 0.85)
    gaps = [(d + 0.35, d - 1.2) for d in doors]
    windows(kit, hull, y0, end, win, gaps=gaps)

    # Wing: front edge swept back, a bend at a third, and tips that curl up.
    root, kink, tip = chords
    x0, xk, xt = r * 0.55, half_span * 0.36, half_span * 0.955
    lead = lambda x: wing_y - (x - x0) * 0.56  # noqa: E731
    rise = lambda x: pinch_z * r + (x - x0) * 0.085 + 0.9 * k * (x / half_span) ** 2.4  # noqa: E731
    sec = [(x0, lead(x0), rise(x0), root, 0.145, 2), (xk, lead(xk), rise(xk), kink, 0.115, 5)]
    for a in (0.55, 0.78):
        x = half_span * a
        sec.append((x, lead(x), rise(x), kink + (tip - kink) * (x - xk) / (xt - xk), 0.105, 6))
    sec.append((xt, lead(xt), rise(xt), tip, 0.1, 9))
    wing = Wing(sec)
    kit.both("body", *wing.mesh(fine=4), solid=True)
    zt, yt = rise(xt), lead(xt)
    up = 1.15 * k
    curl = Wing([(xt, yt, zt, tip, 0.1, 9), (xt + 0.32 * up, yt - 0.25 * up, zt + 0.1 * up, tip * 0.9, 0.09, 32),
                 (xt + 0.62 * up, yt - 0.62 * up, zt + 0.42 * up, tip * 0.74, 0.085, 62),
                 (xt + 0.80 * up, yt - 1.1 * up, zt + 1.0 * up, tip * 0.56, 0.08, 78),
                 (xt + 0.95 * up, yt - 1.75 * up, zt + 1.95 * up, tip * 0.3, 0.08, 80)])
    kit.both("accent", *curl.mesh(WHITE, WHITE), solid=True)
    details(kit, wing, size=k)
    # Where wing and body meet
    bulge = Hull([(wing_y + 1.6 * k, 0.05, 0.05, -0.72 * r), (wing_y + 0.6 * k, r * 0.66, r * 0.3, -0.74 * r), (wing_y - 1.5 * k, r * 0.98, r * 0.46, -0.72 * r),
                  (wing_y - root * 0.75, r * 1.0, r * 0.47, -0.71 * r), (wing_y - root - 1.0 * k, r * 0.72, r * 0.34, -0.72 * r), (wing_y - root - 3.4 * k, 0.05, 0.05, -0.74 * r)])
    v, f, _ = bulge.mesh(26)
    kit.add("body", v, f, BELLY, solid=True)

    ex, er, el = engine_at
    ez = rise(ex) - er * 1.18
    ey = lead(ex) + el * 0.62
    engine(kit, ex, ey, ez, er, el)
    pylon = Wing([(ex, ey - el * 0.28, ez + er * 0.93, el * 0.92, 0.07, 90), (ex, lead(ex) - 0.1 * k, rise(ex) + 0.02, el * 0.75, 0.08, 90)])
    kit.both("body", *pylon.mesh(WHITE, WHITE), solid=True)

    back = -length / 2
    flat = Wing([(r * 0.12, back + 5.6 * k, 0.5 * r, 3.7 * k, 0.1, 5), (6.2 * k, back + 2.1 * k, 0.5 * r + 0.65 * k, 1.35 * k, 0.09, 6)])
    kit.both("body", *flat.mesh(), solid=True)
    kit.both("body", *flat.strip([(0.05, 0.68), (0.97, 0.68)], 0.035 * k), LINE)
    fin = Wing([(0, back + 9.6 * k, r * 0.86, 6.6 * k, 0.05, 90), (0, back + 7.5 * k, r * 0.98 + 0.8 * k, 5.2 * k, 0.09, 90), (0, back + 2.7 * k, r + 5.75 * k, 1.95 * k, 0.09, 90)])
    kit.add("accent", *fin.mesh(WHITE, WHITE), solid=True)
    return kit


def narrow():
    return airliner(37.6, 1.98, 17.9, 6.4, (6.6, 3.9, 1.55), (5.75, 1.26, 4.5), 20, 1.0)


def wide():
    return airliner(66.8, 2.98, 32.4, 11.6, (12.4, 7.2, 2.5), (10.6, 2.0, 7.4), 17, 1.72)


def blades(kit, part, centre, r, n, axis="y", chord=0.3):
    for k in range(n):
        a = 2 * np.pi * k / n
        c, s = np.cos(a), np.sin(a)
        q = []
        for rad, w in ((0.12 * r, 0.6), (0.4 * r, 1.0), (0.8 * r, 0.9), (r, 0.45)):
            for side in (1, -1):
                u, v = rad * c - side * w * chord / 2 * s, rad * s + side * w * chord / 2 * c
                q.append((u, side * w * chord * 0.22, v) if axis == "y" else (u, v, 0))
        f = [(0, 1, 3, 2), (2, 3, 5, 4), (4, 5, 7, 6)]
        v = np.array(q) + centre
        kit.add(part, v, f + [x[::-1] for x in f], "#3a404c", flat=True)


def disc(kit, centre, r, axis="y", colour="#8d95a3"):
    pts, faces = spun([(0, 0.08 * r), (0.004, r)], centre, axis, 40)
    kit.add("disc", pts, faces + [f[::-1] for f in faces], colour, flat=True)


def prop():
    """High wing and two propellers, like the ATR and Dash 8."""
    kit = Kit()
    length, r = 27.2, 1.43
    hull = tube(length, r, 4.3, 9.6, droop=0.18, up=0.7)
    v, f, c = hull.mesh(64)
    kit.add("body", v, f, c, solid=True)
    windscreen(kit, hull, 4.3, length, 0.94)
    door(kit, hull, length / 2 - 3.9, -20, 48, 0.75)
    door(kit, hull, -6.6, -20, 48, 0.75)
    windows(kit, hull, 8.2, -6.0, 18, 0.76)
    wing = Wing([(0, 2.1, 1.5, 2.7, 0.17, 0), (4.9, 2.1, 1.5, 2.7, 0.165, 0), (13.2, 1.62, 1.75, 1.55, 0.13, 2)])
    kit.both("body", *wing.mesh(fine=4), solid=True)
    for line in ([(0.06, 0.72), (0.66, 0.72), (0.97, 0.72)], [(0.66, 0.72), (0.66, 1)], [(0.36, 0.72), (0.36, 1)], [(0.05, 0.12), (0.97, 0.12)]):
        kit.both("body", *wing.strip(line, 0.04), LINE)
    tip = Wing([(13.2, 1.62, 1.75, 1.55, 0.13, 2), (13.5, 1.35, 1.77, 0.95, 0.1, 20)])
    kit.both("accent", *tip.mesh(WHITE, WHITE), solid=True)
    saddle = Hull([(3.6, 0.05, 0.05, 1.25), (2.6, 0.75, 0.32, 1.3), (0.8, 0.98, 0.42, 1.32), (-0.9, 0.8, 0.34, 1.28), (-3.0, 0.05, 0.05, 1.15)])
    v, f, _ = saddle.mesh(20)
    kit.add("body", v, f, WHITE, solid=True)
    pod = Hull([(4.55, 0.2, 0.2, 1.18), (4.2, 0.38, 0.42, 1.15), (3.2, 0.47, 0.62, 1.08), (1.4, 0.48, 0.66, 1.08), (0.2, 0.4, 0.42, 1.14), (-1.0, 0.06, 0.08, 1.3)], sides=24, pinch=2.5)
    v, f, _ = pod.mesh(28)
    kit.both("accent", np.array(v) + [4.05, 0, 0], f, WHITE, solid=True)
    for s in (1, -1):
        at = np.array([4.05 * s, 4.72, 1.18])
        kit.add("body", *spun([(0.42, 0.01), (0.3, 0.13), (0, 0.23), (-0.18, 0.24)], at, sides=20), METAL)
        disc(kit, at, 1.96)
    # Wheel housings on the belly
    side = Hull([(2.2, 0.05, 0.05, -1.0), (1.4, 0.5, 0.36, -1.02), (-1.4, 0.5, 0.36, -1.02), (-2.8, 0.05, 0.05, -0.95)], sides=20)
    v, f, _ = side.mesh(18)
    kit.both("body", np.array(v) + [1.05, 0, 0], f, BELLY, solid=True)
    b = -length / 2
    fin = Wing([(0, b + 6.4, 1.2, 5.6, 0.04, 90), (0, b + 4.6, 2.0, 3.6, 0.1, 90), (0, b + 2.5, 5.4, 2.3, 0.1, 90)])
    kit.add("accent", *fin.mesh(WHITE, WHITE), solid=True)
    flat = Wing([(0, b + 2.6, 5.35, 2.0, 0.11, 0), (3.7, b + 2.2, 5.4, 1.1, 0.1, 0)])
    kit.both("body", *flat.mesh(), solid=True)
    return kit


def bizjet():
    """Two engines at the back and a high tail."""
    kit = Kit()
    length, r = 19.2, 1.12
    hull = tube(length, r, 3.7, 7.2, droop=0.3, up=0.5)
    v, f, c = hull.mesh(64)
    kit.add("body", v, f, c, solid=True)
    windscreen(kit, hull, 3.7, length, 1.12)
    door(kit, hull, 5.0, -35, 55, 0.75)
    windows(kit, hull, 3.6, -2.4, 18, 0.95, (0.21, 0.2))
    wing = Wing([(0.5, 1.6, -0.78, 4.3, 0.12, 2), (3.0, 0.3, -0.62, 2.7, 0.11, 3), (8.6, -2.5, -0.2, 1.05, 0.1, 6)])
    kit.both("body", *wing.mesh(fine=4), solid=True)
    details(kit, wing, (), 0.7)
    curl = Wing([(8.6, -2.5, -0.2, 1.05, 0.1, 6), (8.9, -2.75, -0.08, 0.9, 0.09, 45), (9.1, -3.2, 0.45, 0.65, 0.08, 78), (9.2, -3.7, 1.0, 0.4, 0.08, 80)])
    kit.both("accent", *curl.mesh(WHITE, WHITE), solid=True)
    engine(kit, 1.72, -2.7, 0.5, 0.62, 2.7)
    kit.both("body", *box((1.15, -4.0, 0.5), (0.8, 1.7, 0.14)), WHITE)
    b = -length / 2
    fin = Wing([(0, b + 5.6, 0.7, 4.9, 0.05, 90), (0, b + 4.0, 1.4, 3.3, 0.09, 90), (0, b + 1.6, 3.9, 2.0, 0.09, 90)])
    kit.add("accent", *fin.mesh(WHITE, WHITE), solid=True)
    flat = Wing([(0, b + 1.7, 3.85, 1.8, 0.1, 0), (3.5, b + 0.2, 3.85, 0.8, 0.09, 0)])
    kit.both("body", *flat.mesh(), solid=True)
    return kit


def heli():
    """A light twin helicopter."""
    kit = Kit()
    cabin = Hull([(3.2, 0.08, 0.06, -0.45), (2.95, 0.5, 0.42, -0.4), (2.2, 0.88, 0.8, -0.18), (1.0, 1.0, 1.0, 0), (-0.8, 1.0, 1.02, 0.02), (-2.0, 0.78, 0.8, 0.2), (-3.0, 0.4, 0.42, 0.5), (-3.6, 0.27, 0.3, 0.6)], sides=36, pinch=2.4)
    v, f, _ = cabin.mesh(44)
    kit.add("body", v, f, WHITE, solid=True)
    for pane in ([(2.9, 87), (2.85, 12), (1.75, 26), (1.75, 87)], [(1.6, 52), (1.6, -8), (0.55, -8), (0.55, 52)], [(0.4, 48), (0.4, -4), (-0.75, -4), (-0.75, 48)]):
        kit.both("body", *cabin.patch(pane, 0.015, 8), GLASS)
    boom = Hull([(-3.0, 0.3, 0.32, 0.58), (-6.6, 0.17, 0.19, 0.78), (-7.0, 0.05, 0.05, 0.8)], sides=20)
    v, f, _ = boom.mesh(14)
    kit.add("accent", v, f, WHITE, solid=True)
    top = Hull([(1.0, 0.05, 0.04, 1.02), (0.5, 0.42, 0.24, 1.12), (-0.8, 0.55, 0.36, 1.15), (-2.2, 0.45, 0.3, 1.05), (-2.9, 0.05, 0.05, 0.92)], sides=24, pinch=2.6)
    v, f, _ = top.mesh(20)
    kit.add("accent", v, f, WHITE, solid=True)
    kit.both("body", *spun([(0, 0.12), (-0.5, 0.13)], (0.36, -2.2, 1.2), sides=14), DARK)
    kit.add("body", *spun([(0.3, 0.1), (-0.3, 0.13)], (0, -0.4, 1.68), "z", 14), DARK)
    hub = np.array([0, -0.4, 1.98])
    blades(kit, "disc", hub, 5.1, 4, "z", 0.3)
    disc(kit, hub, 5.1, "z")
    fin = Wing([(0, -6.2, 0.55, 0.95, 0.1, 90), (0, -6.75, 1.95, 0.6, 0.1, 90)])
    kit.add("accent", *fin.mesh(WHITE, WHITE), solid=True)
    disc(kit, np.array([0.28, -6.95, 1.3]), 0.95, "x")
    flat = Wing([(0, -5.6, 0.75, 0.6, 0.1, 0), (1.25, -5.65, 0.75, 0.45, 0.1, 0)])
    kit.both("body", *flat.mesh(), solid=True)
    # Skids
    rail = Hull([(2.3, 0.04, 0.04, -1.45), (1.9, 0.05, 0.05, -1.6), (-1.6, 0.05, 0.05, -1.6), (-1.7, 0.04, 0.04, -1.6)], sides=10)
    v, f, _ = rail.mesh(14)
    kit.both("body", np.array(v) + [1.05, 0, 0], f, DARK, solid=True)
    for y in (1.2, -1.0):
        leg = np.array([(0.55, y, -0.85), (1.05, y, -1.6)])
        w = 0.045
        p = [q + np.array(o) for q in leg for o in ((0, w, w), (0, w, -w), (0, -w, -w), (0, -w, w))]
        kit.both("body", p, [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], DARK, solid=True)
    return kit


def wheels(kit, stand, r, main, nose_y, top, tandem=0.0, nose_top=None):
    """Legs and tyres. stand is how far below the middle of the body the ground is."""
    def tyre(x, y, rad, w):
        prof = [(-w, rad * 0.62), (-w, rad * 0.9), (-w * 0.6, rad), (w * 0.6, rad), (w, rad * 0.9), (w, rad * 0.62)]
        kit.add("gear", *spun(prof, (x, y, rad - stand), "x", 24), "#1d2026", solid=True)
        for s in (-1, 1):
            kit.add("gear", *spun([(s * w * 0.8, rad * 0.62), (s * w * 0.55, 0.01)], (x, y, rad - stand), "x", 16), "#c9ced6")

    def leg(x, y, rad, up, w):
        low = rad - stand
        kit.add("gear", *spun([(low, w), (low + (up - low) * 0.45, w), (low + (up - low) * 0.46, w * 1.5), (up, w * 1.5)], (x, y, 0), "z", 14), "#d5d9df")

    x, y = main
    for s in (-1, 1):
        for dy in ((-tandem, tandem) if tandem else (0,)):
            for dx in (-1, 1):
                tyre(s * x + dx * r * 0.5, y + dy, r, r * 0.3)
        if tandem:
            kit.add("gear", *box((s * x, y, r - stand), (0.22, 2 * tandem + 0.4, 0.24)), "#aeb4bd", flat=True)
        leg(s * x, y, r, top, r * 0.22)
    small = r * 0.68
    for dx in (-1, 1):
        tyre(dx * small * 0.5, nose_y, small, small * 0.28)
    leg(0, nose_y, small, nose_top if nose_top is not None else top, small * 0.22)


GEAR = {
    "narrow": (4.15, 0.6, (3.8, -0.9), 13.0, -1.0, 0.0, -1.7),
    "wide": (6.05, 0.7, (5.3, -2.0), 25.5, -1.4, 0.78, -2.6),
    "prop": (2.35, 0.43, (2.05, -0.4), 9.6, -1.2, 0.0, -1.2),
    "bizjet": (2.0, 0.34, (1.7, -1.7), 6.6, -0.75, 0.0, -0.95),
}

KINDS = {"narrow": narrow, "wide": wide, "prop": prop, "bizjet": bizjet, "heli": heli}
