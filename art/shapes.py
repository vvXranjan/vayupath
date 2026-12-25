"""Building blocks for the models: lofted bodies, wings, engines and flat details.

Metres. Nose points to +y, right wing to +x, up is +z. The middle of the body is the origin.
"""

import bpy
import numpy as np
from scipy.interpolate import PchipInterpolator

WHITE, BELLY, GREY = "#f1f3f6", "#c9ced6", "#bcc3cc"
METAL, DARK, GLASS = "#d9dde2", "#4b525e", "#161c28"
LINE = "#838b98"


def rgb(c: str) -> tuple[float, float, float]:
    return tuple(int(c[i : i + 2], 16) / 255 for i in (1, 3, 5))


class Kit:
    """Collects the pieces of one model. Each piece belongs to a part: body, accent or disc."""

    def __init__(self) -> None:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        self.parts: dict[str, list] = {}

    def add(self, part, verts, faces, colour, smooth=40.0, flat=False, solid=False):
        if solid:
            # Turn every face outwards, whichever way round the piece was built.
            v = np.array(verts, float)
            v = v - v.mean(0)
            volume = sum(np.dot(v[f[0]], np.cross(v[f[i]], v[f[i + 1]])) for f in faces for i in range(1, len(f) - 1))
            if volume < 0:
                faces = [f[::-1] for f in faces]
        me = bpy.data.meshes.new(part)
        me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
        me.validate()
        col = me.color_attributes.new("Paint", "FLOAT_COLOR", "CORNER")
        given = isinstance(colour, str)
        for poly in me.polygons:
            c = rgb(colour) if given else rgb(colour[poly.index])
            for li in poly.loop_indices:
                col.data[li].color = (*c, 1.0)
        ob = bpy.data.objects.new(part, me)
        bpy.context.scene.collection.objects.link(ob)
        if flat:
            me.shade_flat()
        else:
            me.shade_smooth()
            me.set_sharp_from_angle(angle=np.radians(smooth))
        self.parts.setdefault(part, []).append(ob)
        return ob

    def both(self, part, verts, faces, colour, **kw):
        """The piece and its mirror image."""
        self.add(part, verts, faces, colour, **kw)
        v = np.array(verts, float) * [-1, 1, 1]
        self.add(part, v, [f[::-1] for f in faces], colour, **kw)


def grid(rows: int, cols: int, wrap=False):
    """Faces between neighbouring rows of points."""
    out = []
    for r in range(rows - 1):
        for c in range(cols if wrap else cols - 1):
            d = (c + 1) % cols
            a = r * cols
            out.append((a + c, a + d, a + cols + d, a + cols + c))
    return out


class Hull:
    """A body given by a few cross-sections: y, half width, half height, height of its middle."""

    def __init__(self, stations, sides=40, pinch=2.0):
        s = np.array(sorted(stations), float)
        self.y0, self.y1 = s[0, 0], s[-1, 0]
        self.f = [PchipInterpolator(s[:, 0], s[:, i]) for i in (1, 2, 3)]
        self.sides, self.pinch = sides, pinch

    def at(self, y, angle):
        """Point on the skin. The angle is 0 at the right side and 90 at the top."""
        w, h, z = (f(y) for f in self.f)
        a = np.radians(angle)
        c, s = np.cos(a), np.sin(a)
        p = 2 / self.pinch
        return np.array([w * np.sign(c) * abs(c) ** p, y, z + h * np.sign(s) * abs(s) ** p])

    def normal(self, y, angle):
        e = 0.02
        dy = self.at(min(y + e, self.y1), angle) - self.at(max(y - e, self.y0), angle)
        da = self.at(y, angle + 0.5) - self.at(y, angle - 0.5)
        n = np.cross(dy, da)
        n = n / (np.linalg.norm(n) or 1)
        out = self.at(y, angle) - np.array([0, y, float(self.f[2](y))])
        return n if n @ out >= 0 else -n

    def mesh(self, n=60, belly=-28.0, top=WHITE, under=BELLY):
        # Closer together at the ends, where the shape bends most.
        t = np.linspace(0, 1, n)
        ys = self.y1 + (self.y0 - self.y1) * (0.5 * t + 0.25 * (1 - np.cos(np.pi * t)))
        turn = np.linspace(0, 360, self.sides, endpoint=False)
        pts = [self.at(y, a) for y in ys for a in turn]
        faces = [f[::-1] for f in grid(n, self.sides, wrap=True)]
        mid = [(turn[i % self.sides] + 180 / self.sides) % 360 for i in range(len(faces))]
        low = [180 - belly < a < 360 + belly for a in mid]
        pts += [np.mean(pts[: self.sides], 0), np.mean(pts[-self.sides :], 0)]
        a, b, m = len(pts) - 2, len(pts) - 1, (n - 1) * self.sides
        faces += [(a, (i + 1) % self.sides, i)[::-1] for i in range(self.sides)]
        faces += [(b, m + i, m + (i + 1) % self.sides)[::-1] for i in range(self.sides)]
        return pts, faces, [under if x else top for x in low] + [top] * (2 * self.sides)

    def patch(self, outline, lift=0.025, fine=6):
        """A flat detail lying on the skin, such as a window. Corners are (y, angle)."""
        o = np.array(outline, float)
        rows, pts = fine + 1, []
        for i in range(rows):
            u = i / fine
            left, right = o[0] + (o[3] - o[0]) * u, o[1] + (o[2] - o[1]) * u
            for j in range(rows):
                y, a = left + (right - left) * j / fine
                pts.append(self.at(y, a) + self.normal(y, a) * lift)
        return pts, self._outward(pts, grid(rows, rows))

    def oval(self, y, angle, half_len, half_h, lift=0.025, n=10):
        """A rounded window."""
        r = float(self.f[1](y))
        pts = [self.at(y, angle) + self.normal(y, angle) * lift]
        for k in range(n):
            t = 2 * np.pi * k / n
            c, s = np.cos(t), np.sin(t)
            dy = half_len * np.sign(c) * abs(c) ** 0.7
            da = np.degrees(half_h * np.sign(s) * abs(s) ** 0.7 / r)
            pts.append(self.at(y + dy, angle + da) + self.normal(y + dy, angle + da) * lift)
        return pts, self._outward(pts, [(0, 1 + k, 1 + (k + 1) % n) for k in range(n)])

    @staticmethod
    def _outward(pts, faces):
        p = [np.array(pts[i]) for i in faces[0][:3]]
        n = np.cross(p[1] - p[0], p[2] - p[0])
        return faces if n[0] * p[0][0] + n[2] * p[0][2] >= 0 else [f[::-1] for f in faces]


def airfoil(thick: float, n=14):
    """Upper then lower surface from the back edge round the front. Chord runs from 0 to 1."""
    x = 0.5 * (1 - np.cos(np.linspace(0, np.pi, n)))
    t = 5 * thick * (0.2969 * np.sqrt(x) - 0.126 * x - 0.3516 * x**2 + 0.2843 * x**3 - 0.1036 * x**4)
    camber = 0.06 * x * (1 - x)
    up = np.c_[x, camber + t][::-1]
    lo = np.c_[x, camber - t][1:-1]
    return np.r_[up, lo], n


class Wing:
    """Sections from root to tip: x, front edge y, z, chord, thickness, cant (0 flat, 90 upright)."""

    def __init__(self, sections, n=14):
        self.s = np.array(sections, float)
        self.n = n

    def section(self, row):
        x, y, z, chord, thick, cant = row
        shape, _ = airfoil(thick, self.n)
        a = np.radians(cant)
        return np.c_[x - shape[:, 1] * chord * np.sin(a), y - shape[:, 0] * chord, z + shape[:, 1] * chord * np.cos(a)]

    def mesh(self, skin=GREY, edge=METAL, fine=3):
        rows = [self.s[0]]
        for a, b in zip(self.s, self.s[1:]):
            rows += [a + (b - a) * k / fine for k in range(1, fine + 1)]
        rings = [self.section(r) for r in rows]
        m = len(rings[0])
        pts = np.concatenate(rings)
        faces = grid(len(rows), m, wrap=True)
        front = {self.n - 1 + d for d in (-3, -2, -1, 0, 1, 2)}
        colours = [edge if (i % m) in front else skin for i in range(len(faces))]
        tip = (len(rows) - 1) * m
        for k in range(self.n - 1):
            a, b = tip + k, tip + k + 1
            c, d = tip + (m - k) % m, tip + (m - k - 1) % m
            faces.append((a, b, d, c) if a != c else (a, b, d))
            colours.append(skin)
        return pts, faces, colours

    def on(self, span: float, chord: float, lift=0.012, under=False):
        """A point on the top (or bottom) skin. Span and chord both run from 0 to 1."""
        xs = self.s[:, 0]
        x = xs[0] + (xs[-1] - xs[0]) * span
        row = [x] + [np.interp(x, xs, self.s[:, i]) for i in range(1, 6)]
        shape, n = airfoil(row[4], self.n)
        if under:
            lo = np.r_[shape[n - 1 : n], shape[n:], shape[:1]]
            z = np.interp(chord, lo[:, 0], lo[:, 1])
            lift = -lift
        else:
            up = shape[:n][::-1]
            z = np.interp(chord, up[:, 0], up[:, 1])
        return np.array([x, row[1] - chord * row[3], row[2] + z * row[3] + lift])

    def strip(self, points, width=0.035, lift=0.03):
        """A thin painted line through points given as (span, chord)."""
        p = [self.on(s, c, lift) for (s0, c0), (s1, c1) in zip(points, points[1:])
             for s, c in [(s0 + (s1 - s0) * k / 5, c0 + (c1 - c0) * k / 5) for k in range(5)]]
        p.append(self.on(*points[-1], lift))
        p = np.array(p)
        d = np.gradient(p, axis=0)
        side = np.c_[-d[:, 1], d[:, 0], np.zeros(len(d))]
        side /= np.linalg.norm(side, axis=1)[:, None]
        pts = np.stack([p + side * width / 2, p - side * width / 2], 1).reshape(-1, 3)
        faces = [f if np.cross(pts[f[1]] - pts[f[0]], pts[f[2]] - pts[f[0]])[2] > 0 else f[::-1]
                 for f in grid(len(p), 2)]
        return pts, faces


def spun(profile, centre, axis="y", sides=32):
    """A shape turned on a lathe. The profile is (along, radius), front to back."""
    prof = np.array(profile, float)
    pts = []
    for along, r in prof:
        for k in range(sides):
            a = 2 * np.pi * k / sides
            c, s = r * np.cos(a), r * np.sin(a)
            pts.append({"y": (c, along, s), "z": (c, s, along), "x": (along, c, s)}[axis])
    faces = grid(len(prof), sides, wrap=True)
    if axis != "y":
        faces = [f[::-1] for f in faces]
    return np.array(pts) + np.array(centre), [f[::-1] for f in faces]


def ring_colours(colours, sides=32):
    return [c for c in colours for _ in range(sides)]


def box(centre, size):
    c, h = np.array(centre, float), np.array(size, float) / 2
    v = [c + h * [x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return v, f
