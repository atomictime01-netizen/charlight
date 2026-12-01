export const PY_SOURCE = String.raw`"""
@TITLE@, drawn with characters in your terminal.

Run it:  python @BASE@.py       (Python 3.8 or newer, nothing to install)
VS Code: open this file and press the Run button, top right.
Stop:    Ctrl+C
Tip:     make the terminal bigger for more detail.
"""
import base64
import math
import os
import shutil
import sys
import time
import zlib
from array import array

# ---- change these ----
COLS = @COLS@             # most characters across
ASPECT = @ASPECT@        # frame width / height
MOTION = "@MOTION@"      # tumble, spin, swing, bounce, float, pulse or still
TURNS = @TURNS@             # turns per loop
LOOP = @LOOP@              # seconds per loop
TURN, TILT, ZOOM = @YAW@, @PITCH@, @ZOOM@
LIGHT_SIDE, LIGHT_UP, CONTRAST = @LIGHT@, @LIGHTY@, @CONTRAST@
RAMP = @RAMP@   # faint to heavy
CODE = @CODE@             # when set, the object is drawn with this text instead
COLOR = "@COLOR@"         # one, gradient or object
INK, SHADE, BACK = (@INK@), (@SHADE@), (@BG@)
FPS = 30

# ---- about this object ----
SOFT = @SOFT@             # fade the ink as well as changing the character
DARKEST, BRIGHTEST = @LO@, @HI@
VERTS, TRIS, POSES, POSE_LOOPS = @VERTS@, @TRIS@, @FRAMES@, @POSE@
REACH, TALL = @REACH@, @TALL@
HAS_FACE_COLORS, FLAT_COLOR = bool(@FACE@), (@FLAT@)
HAS_PICTURE, PIC_W, PIC_H, PIC_N, PIC_C, PIC_LOOPS = bool(@UV@), @TEXW@, @TEXH@, @TEXN@, @TEXC@, @TEXLOOPS@
LUMA = (0.2126, 0.7152, 0.0722)


def load():
    """Unpacks the points, triangles, colours and picture at the bottom of this file."""
    raw = zlib.decompress(base64.b64decode(DATA))
    at = 0

    def take(kind, count):
        nonlocal at
        out = array(kind)
        size = count * out.itemsize
        out.frombytes(raw[at:at + size])
        if sys.byteorder == "big" and out.itemsize > 1:
            out.byteswap()
        at += size
        return out

    flat = take("h", POSES * VERTS * 3)
    poses = []
    for p in range(POSES):
        a = p * VERTS * 3
        poses.append([(flat[a + i * 3] / @SCALE@, flat[a + i * 3 + 1] / @SCALE@, flat[a + i * 3 + 2] / @SCALE@) for i in range(VERTS)])
    t = take("H", TRIS * 3)
    tris = [(t[i * 3], t[i * 3 + 1], t[i * 3 + 2]) for i in range(TRIS)]
    c = take("B", TRIS * 3) if HAS_FACE_COLORS else None
    colors = [(c[i * 3] / 255, c[i * 3 + 1] / 255, c[i * 3 + 2] / 255) for i in range(TRIS)] if c else [tuple(v / 255 for v in FLAT_COLOR)] * TRIS
    u = take("H", VERTS * 2) if HAS_PICTURE else None
    uvs = [(u[i * 2] / 65535, u[i * 2 + 1] / 65535) for i in range(VERTS)] if u else None
    picture = raw[at:] if HAS_PICTURE else b""
    return poses, tris, colors, uvs, picture


def normals(points, tris):
    """Which way the surface faces at each point."""
    sums = [[0.0, 0.0, 0.0] for _ in points]
    for a, b, c in tris:
        ax, ay, az = points[a]
        bx, by, bz = points[b]
        cx, cy, cz = points[c]
        ux, uy, uz = bx - ax, by - ay, bz - az
        vx, vy, vz = cx - ax, cy - ay, cz - az
        nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
        for i in (a, b, c):
            s = sums[i]
            s[0] += nx
            s[1] += ny
            s[2] += nz
    out = []
    for x, y, z in sums:
        n = math.sqrt(x * x + y * y + z * z) or 1
        out.append((x / n, y / n, z / n))
    return out


def pose(phase):
    """Rotation, height and size at a moment in the loop."""
    a = phase * TURNS * math.tau
    rx = ry = rz = y = 0.0
    s = 1.0
    if MOTION == "spin":
        ry = a
    elif MOTION == "tumble":
        rx, rz = a * 2, a
    elif MOTION == "swing":
        ry = math.sin(a) * 0.8
    elif MOTION == "bounce":
        ry, y = a, abs(math.sin(a)) * 0.45 - 0.22
    elif MOTION == "float":
        ry, rx, y = math.sin(a) * 0.35, math.cos(a) * 0.18, math.sin(a) * 0.08
    elif MOTION == "pulse":
        ry, s = a, 1 + math.sin(a * 2) * 0.08
    return rx, ry, rz, y, s


def mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def rot_x(t):
    c, s = math.cos(t), math.sin(t)
    return [[1, 0, 0], [0, c, -s], [0, s, c]]


def rot_y(t):
    c, s = math.cos(t), math.sin(t)
    return [[c, 0, s], [0, 1, 0], [-s, 0, c]]


def rot_z(t):
    c, s = math.cos(t), math.sin(t)
    return [[c, -s, 0], [s, c, 0], [0, 0, 1]]


def camera(aspect):
    """How far back to stand so the object always fits."""
    half = math.tan(math.radians(16))
    ball = 1.12 / math.sin(math.atan(half * min(1, aspect)))
    if MOTION == "tumble":
        return ball / ZOOM
    lean = abs(math.radians(TILT)) + (0.2 if MOTION == "float" else 0)
    tall = TALL * math.cos(lean) + REACH * math.sin(lean) + (0.08 if MOTION == "float" else 0.25 if MOTION == "bounce" else 0)
    grow = 1.08 if MOTION == "pulse" else 1
    upright = (max(tall * 1.1 / half, REACH * 1.1 / (half * aspect)) + REACH) * grow
    return min(ball * grow * (1.3 if MOTION == "bounce" else 1), upright) / ZOOM


def frame(model, norms, t, cols, rows):
    poses, tris, colors, uvs, picture = model
    phase = (t % LOOP) / LOOP
    rx, ry, rz, lift, size = pose(phase)
    rig = mul(rot_x(math.radians(TILT)), rot_y(math.radians(TURN)))
    m = mul(rig, mul(mul(rot_x(rx), rot_y(ry)), rot_z(rz)))
    tx, ty, tz = rig[0][1] * lift, rig[1][1] * lift, rig[2][1] * lift
    points, norm = poses[0], norms[0]
    if POSES > 1:  # the object's own animation, blended between saved poses
        f = (phase * POSE_LOOPS % 1) * POSES
        k = int(f) % POSES
        n, u = (k + 1) % POSES, f - int(f)
        norm = norms[k]
        points = [(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u) for a, b in zip(poses[k], poses[n])]

    aspect = cols * 0.5 / rows
    cam = camera(aspect)
    f = 1 / math.tan(math.radians(16))
    kx, ky = f / aspect * cols / 2, f * rows / 2
    az, el = math.radians(LIGHT_SIDE), math.radians(LIGHT_UP)
    lx, ly, lz = math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)
    (m00, m01, m02), (m10, m11, m12), (m20, m21, m22) = m

    # move every point into place and light it
    screen = []
    for (x, y, z), (nx, ny, nz) in zip(points, norm):
        vx = (m00 * x + m01 * y + m02 * z) * size + tx
        vy = (m10 * x + m11 * y + m12 * z) * size + ty
        d = cam - ((m20 * x + m21 * y + m22 * z) * size + tz)
        w = 1 / d if d > 0.05 else 0
        wx, wy, wz = m00 * nx + m01 * ny + m02 * nz, m10 * nx + m11 * ny + m12 * nz, m20 * nx + m21 * ny + m22 * nz
        a = wx * lx + wy * ly + wz * lz
        b = wx * 0.421 - wy * 0.337 + wz * 0.842
        front = 0.28 + 3 * (a if a > 0 else 0) + 0.35 * (b if b > 0 else 0)
        back = 0.28 + 3 * (-a if a < 0 else 0) + 0.35 * (-b if b < 0 else 0)
        screen.append((cols / 2 + vx * w * kx, rows / 2 - vy * w * ky, w, (front / math.pi) ** 0.4545, (back / math.pi) ** 0.4545))

    # fill triangles, keeping whatever is nearest
    count = cols * rows
    near = [0.0] * count
    who = [-1] * count
    glow = [0.0] * count
    spot = [(0.0, 0.0)] * count if uvs else None
    for ti, (a, b, c) in enumerate(tris):
        x0, y0, w0, f0, b0 = screen[a]
        x1, y1, w1, f1, b1 = screen[b]
        x2, y2, w2, f2, b2 = screen[c]
        if not (w0 and w1 and w2):
            continue
        area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
        if -1e-9 < area < 1e-9:
            continue
        if area > 0:  # seen from behind
            f0, f1, f2 = b0, b1, b2
        left, right = max(0, math.ceil(min(x0, x1, x2) - 0.5)), min(cols - 1, math.floor(max(x0, x1, x2) - 0.5))
        top, bottom = max(0, math.ceil(min(y0, y1, y2) - 0.5)), min(rows - 1, math.floor(max(y0, y1, y2) - 0.5))
        for r in range(top, bottom + 1):
            py = r + 0.5
            for q in range(left, right + 1):
                px = q + 0.5
                e1 = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / area
                if e1 < -1e-6:
                    continue
                e2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / area
                if e2 < -1e-6 or e1 + e2 > 1.000001:
                    continue
                e0 = 1 - e1 - e2
                w = e0 * w0 + e1 * w1 + e2 * w2
                i = r * cols + q
                if w > near[i]:
                    near[i], who[i], glow[i] = w, ti, e0 * f0 + e1 * f1 + e2 * f2
                    if uvs:
                        (u0, v0), (u1, v1), (u2, v2) = uvs[a], uvs[b], uvs[c]
                        spot[i] = ((e0 * w0 * u0 + e1 * w1 * u1 + e2 * w2 * u2) / w, (e0 * w0 * v0 + e1 * w1 * v1 + e2 * w2 * v2) / w)

    # turn brightness into characters
    page = int(phase * PIC_LOOPS % 1 * PIC_N) * PIC_W * PIC_H * PIC_C if HAS_PICTURE else 0
    span = (BRIGHTEST - DARKEST) or 1
    steps = len(RAMP)
    out = ["\x1b[H"]
    ink_now = None
    for i in range(count):
        if i and i % cols == 0:
            out.append("\r\n")
        if who[i] < 0:
            out.append(" ")
            continue
        if HAS_PICTURE:
            u, v = spot[i]
            j = page + (min(PIC_H - 1, max(0, int(v * PIC_H))) * PIC_W + min(PIC_W - 1, max(0, int(u * PIC_W)))) * PIC_C
            rgb = (picture[j] / 255, picture[j + 1] / 255, picture[j + 2] / 255) if PIC_C == 3 else (picture[j] / 255,) * 3
        else:
            g = glow[i]
            rgb = tuple(min(1, k * g) for k in colors[who[i]])
        v = (rgb[0] * LUMA[0] + rgb[1] * LUMA[1] + rgb[2] * LUMA[2] - DARKEST) / span
        v = min(1, max(0, v))
        if not HAS_PICTURE:
            v = v ** 1.6
        v = min(1, max(0, (v - 0.5) * CONTRAST + 0.5))
        fade = 1.0
        if CODE:
            ch, fade = CODE[i % len(CODE)], (28 + 227 * v) / 255
        elif HAS_PICTURE:  # pictures may go blank in the dark
            k = min(steps, int(v * (steps + 1)))
            if k == 0:
                out.append(" ")
                continue
            ch = RAMP[k - 1]
        else:
            ch = RAMP[min(steps - 1, int(v * steps))]
        if SOFT and not CODE:
            fade = (70 + 185 * v) / 255
        if COLOR == "object":
            big = max(max(rgb) * 255, 1)
            k = max(1, 70 / big)
            ink = tuple(min(255, x * 255 * k + 12) for x in rgb)
        elif COLOR == "gradient":
            ink = tuple(s + (n - s) * v for n, s in zip(INK, SHADE))
        else:
            ink = INK
        ink = tuple((int(b + (n - b) * fade) // 6) * 6 for n, b in zip(ink, BACK)) if fade < 1 or COLOR != "one" else ink
        if ink != ink_now:
            out.append("\x1b[38;2;%d;%d;%dm" % ink)
            ink_now = ink
        out.append(ch)
    return "".join(out)


def option(name, fallback):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else fallback


def screen_size():
    fixed = option("--size", "")
    if fixed:
        return tuple(int(v) for v in fixed.split("x"))
    wide, high = shutil.get_terminal_size((80, 24))
    rows = max(4, min(high - 1, round(COLS * 0.5 / ASPECT)))
    cols = max(8, min(wide - 1, COLS, round(rows * ASPECT * 2)))
    return cols, max(4, min(rows, round(cols * 0.5 / ASPECT)))


def main():
    if os.name == "nt":
        os.system("")  # switches on colours in older Windows terminals
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", newline="")
    model = load()
    norms = [normals(p, model[1]) for p in model[0]]
    limit = int(option("--frames", 0))  # 0 runs until Ctrl+C
    paper = "\x1b[48;2;%d;%d;%dm\x1b[38;2;%d;%d;%dm" % (BACK + INK)
    start, shown, last = time.perf_counter(), 0, None
    sys.stdout.write("\x1b[?25l")
    try:
        while True:
            size = screen_size()
            if size != last:
                sys.stdout.write(paper + "\x1b[2J")
                last = size
            now = shown / FPS if limit else time.perf_counter() - start
            began = time.perf_counter()
            sys.stdout.write(paper + frame(model, norms, now, *size))
            sys.stdout.flush()
            shown += 1
            if limit and shown >= limit:
                break
            time.sleep(max(0, 1 / FPS - (time.perf_counter() - began)))
    except KeyboardInterrupt:
        pass
    finally:
        sys.stdout.write("\x1b[0m\x1b[?25h\r\n")


# ---- the object: points, triangles, colours and picture, packed ----
//DATA//

if __name__ == "__main__":
    main()
`;
