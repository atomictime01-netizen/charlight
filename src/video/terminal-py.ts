export const PY_PLAYER = String.raw`#!/usr/bin/env python3
"""
@TITLE@ as characters, for your terminal. Made with Charlight.

    python3 @BASE@.py              play on a loop (Ctrl+C stops it)
    python3 @BASE@.py --once       play once
    python3 @BASE@.py --no-color   leave the colours to your terminal
    python3 @BASE@.py --frame 12   print frame 12 as plain text

The picture is @COLS@ characters wide and @ROWS@ tall. A smaller window shows the
middle of it: make the window bigger or the text smaller to see it all.
Needs Python 3.6 or newer and nothing else. There is no sound.
"""
import base64, os, shutil, sys, time, zlib

COLS, ROWS = @COLS@, @ROWS@
FRAMES, FPS = @FRAMES@, @FPS@
GLYPHS = @GLYPHS@  # every character used; the first is a space
PALETTE = [@PALETTE@]  # the inks, as (red, green, blue)
BG = (@BG@)

//DATA//

RAW = zlib.decompress(base64.b64decode(DATA))
N = COLS * ROWS


def frames():
    """Each frame as (characters, inks): one number per cell, row by row.
    A frame is stored as what changed since the one before, so they come in order."""
    chars = inks = 0
    for i in range(FRAMES):
        chars ^= int.from_bytes(RAW[i * N:(i + 1) * N], "little")
        if len(PALETTE) > 1:
            inks ^= int.from_bytes(RAW[(FRAMES + i) * N:(FRAMES + i + 1) * N], "little")
        yield chars.to_bytes(N, "little"), inks.to_bytes(N, "little")


def code(rgb, ground, deep):
    """The escape code that sets the ink, or the paper behind it."""
    r, g, b = rgb
    kind = 48 if ground else 38
    if deep:
        return "\x1b[%d;2;%d;%d;%dm" % (kind, r, g, b)
    # older terminals have 256 colours: a 6x6x6 cube and 24 greys. Take the nearest.
    steps = (0, 95, 135, 175, 215, 255)
    near = [min(range(6), key=lambda i: abs(steps[i] - v)) for v in rgb]
    cube = 16 + 36 * near[0] + 6 * near[1] + near[2], [steps[i] for i in near]
    level = max(0, min(23, round(((r + g + b) / 3 - 8) / 10)))
    grey = 232 + level, [8 + 10 * level] * 3
    far = lambda c: sum((x - y) ** 2 for x, y in zip(c[1], rgb))
    return "\x1b[%d;5;%dm" % (kind, min(cube, grey, key=far)[0])


def picture(chars, inks, codes, size):
    """One frame as text, placed in the middle of the window."""
    wide, tall = min(COLS, size.columns), min(ROWS, size.lines)
    left, top = (COLS - wide) // 2, (ROWS - tall) // 2
    x, y = (size.columns - wide) // 2 + 1, (size.lines - tall) // 2 + 1
    out = []
    for row in range(tall):
        at = (top + row) * COLS + left
        out.append("\x1b[%d;%dH" % (y + row, x))
        if len(codes) < 2:
            out.append("".join(map(GLYPHS.__getitem__, chars[at:at + wide])))
            continue
        last = -1
        for glyph, ink in zip(chars[at:at + wide], inks[at:at + wide]):
            if glyph and ink != last:
                out.append(codes[ink])
                last = ink
            out.append(GLYPHS[glyph])
    return "".join(out)


def main():
    args = sys.argv[1:]
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if "--frame" in args:
        at = args.index("--frame") + 1
        want = int(args[at]) % FRAMES if at < len(args) and args[at].isdigit() else 0
        for i, (chars, _) in enumerate(frames()):
            if i == want:
                for row in range(ROWS):
                    print("".join(GLYPHS[c] for c in chars[row * COLS:(row + 1) * COLS]).rstrip())
                return
    colour = "--no-color" not in args and "NO_COLOR" not in os.environ
    deep = os.environ.get("COLORTERM", "") in ("truecolor", "24bit")
    codes = [code(c, False, deep) for c in PALETTE] if colour else []
    paper = code(BG, True, deep) + (codes[0] if len(codes) == 1 else "") if colour else ""
    if os.name == "nt":
        os.system("")  # turns on escape codes in the Windows console
    out = sys.stdout
    out.write("\x1b[?1049h\x1b[?25l")  # a separate screen, and no cursor
    try:
        size = None
        while True:
            start = time.perf_counter()
            for i, (chars, inks) in enumerate(frames()):
                wait = start + i / FPS - time.perf_counter()
                if wait < -1 / FPS and i + 1 < FRAMES:
                    continue  # running late, so skip this frame
                if wait > 0:
                    time.sleep(wait)
                now = shutil.get_terminal_size()
                if now != size:
                    size = now
                    out.write(paper + "\x1b[2J")
                out.write(paper + picture(chars, inks, codes, size))
                out.flush()
            if "--once" in args:
                break
            time.sleep(max(0, start + FRAMES / FPS - time.perf_counter()))
    except KeyboardInterrupt:
        pass
    finally:
        out.write("\x1b[0m\x1b[?25h\x1b[?1049l")
        out.flush()


main()
`;
