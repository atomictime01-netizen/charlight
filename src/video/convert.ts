import { makeGrid, setCell, type Grid } from '../engine/grid';
import type { FrameConverter, Levels } from './types';

const KR = 0.2126, KG = 0.7152, KB = 0.0722;
/** how far past a boundary, in steps, brightness must go before the character changes */
const HOLD = 1 / 3;
/** the same in brightness, for long ramps whose steps are finer than video noise */
const NOISE = 0.012;
/** average change of brightness between two frames that counts as a cut to another scene */
const CUT = 0.1;
/** outline strength, of 4 for black against white */
const EDGE = 1.4;
/** narrowest range measureLevels returns, so noise in a flat picture is not blown up */
const MIN_RANGE = 0.12;
/** smallest difference from the background, of 255, for a cell in its own colour */
const APART = 40;

const LINES = [0, 124, 47, 45, 92, 95]; // none | / - \ _
const FLAT = 3, LOW = 5;

/** 8x8 Bayer offsets, -0.5..0.5 of a step */
const BAYER = Float32Array.from({ length: 64 }, (_, i) => {
  let v = 0;
  for (let b = 0, x = i & 7, y = i >> 3; b < 3; b++) v = v * 4 + ((((x ^ y) >> b) & 1) * 2 + ((y >> b) & 1));
  return v / 64 - 0.5;
});

const unit = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Brightness of an sRGB colour, 0..1. */
export function luminance(r: number, g: number, b: number): number {
  return (r * KR + g * KG + b * KB) / 255;
}

/** Darkest and brightest brightness over some frames, leaving out the outer 2% so a few stray pixels do not decide. */
export function measureLevels(samples: { data: Uint8ClampedArray }[]): Levels {
  const hist = new Uint32Array(256);
  let total = 0;
  for (const { data } of samples) for (let j = 0; j + 3 < data.length; j += 4) {
    hist[Math.round(luminance(data[j], data[j + 1], data[j + 2]) * 255)]++;
    total++;
  }
  if (!total) return { lo: 0, hi: 1 };
  const at = (q: number) => { let n = 0; for (let i = 0; i < 256; i++) { n += hist[i]; if (n >= total * q) return i / 255; } return 1; };
  const lo = at(0.02), hi = at(0.98);
  if (hi - lo >= MIN_RANGE) return { lo, hi };
  const from = Math.min(1 - MIN_RANGE, Math.max(0, (lo + hi - MIN_RANGE) / 2));
  return { lo: from, hi: from + MIN_RANGE };
}

/** Turns pictures into characters. The Grid is reused: it is valid until the next convert(), so paint or copy it first. */
export function createConverter(): FrameConverter {
  let out: Grid = makeGrid(0, 0);
  let lum = new Float32Array(0), step = new Uint16Array(0), line = new Uint8Array(0);
  let gx = new Float32Array(0), gy = new Float32Array(0), mag = new Float32Array(0);
  let fresh = true, key = '';

  /** Fills gx, gy and mag. Cells that had a line count for more, so lines do not blink. */
  const slopes = (cols: number, rows: number, keep: boolean) => {
    mag.fill(0);
    for (let r = 1; r < rows - 1; r++) for (let c = 1, i = r * cols + 1; c < cols - 1; c++, i++) {
      const a = lum[i - cols - 1], b = lum[i - cols + 1], d = lum[i + cols - 1], e = lum[i + cols + 1];
      const x = b + 2 * lum[i + 1] + e - a - 2 * lum[i - 1] - d;
      const y = d + 2 * lum[i + cols] + e - a - 2 * lum[i - cols] - b;
      gx[i] = x; gy[i] = y;
      mag[i] = Math.sqrt(x * x + y * y) * (keep && line[i] ? 1.25 : 1);
    }
  };

  /** Index into LINES. Of the cells across an outline only the strongest gets a line, the heavier one if they tie. */
  const lineAt = (i: number, cols: number, was: number): number => {
    const m = mag[i];
    if (m < EDGE) return 0;
    const x = gx[i], y = gy[i], ax = Math.abs(x), ay = Math.abs(y);
    const h = ax > ay * 0.414 ? Math.sign(x) : 0, w = ay > ax * 0.414 ? Math.sign(y) * cols : 0;
    const p = h || w, q = w || h; // towards the heavier side, both ways on a diagonal
    if (Math.max(mag[i + p], mag[i + q]) >= m * 0.9 || Math.max(mag[i - p], mag[i - q]) * 0.9 > m) return 0;
    // cells are taller than wide, so straighten the angle first
    const ang = ((Math.atan2(y * 0.6, x) * 4) / Math.PI + 4) % 4; // in eighths of a turn: 0 | 1 / 2 - 3 \
    let dir = (Math.round(ang) % 4) + 1;
    if (was) {
      const old = was === LOW ? FLAT : was, off = Math.abs(ang - (old - 1));
      if (Math.min(off, 4 - off) < 0.62) dir = old;
    }
    if (dir !== FLAT) return dir;
    const below = Math.abs(lum[i + cols] - lum[i]) - Math.abs(lum[i] - lum[i - cols]);
    return below > (was === LOW ? 0.05 : 0.15) ? LOW : FLAT;
  };

  return {
    reset() { fresh = true; },
    convert(px, o) {
      const { cols, rows, ink, ink2, bg, contrast } = o;
      const n = cols * rows, steps = o.ramp.length, bands = steps + 1;
      const text = o.text?.length ? o.text : null;
      if (out.cols !== cols || out.rows !== rows) {
        out = makeGrid(cols, rows);
        lum = new Float32Array(n); step = new Uint16Array(n); line = new Uint8Array(n);
        gx = new Float32Array(n); gy = new Float32Array(n); mag = new Float32Array(n);
        fresh = true;
      } else out.cp.fill(0);
      // a changed setting starts over too, so a paused picture looks the same as the exported one
      const now = [o.levels.lo, o.levels.hi, contrast, o.invert, o.dither, o.edges, steps, !!text].join();
      if (now !== key) { key = now; fresh = true; }

      const ok = o.levels.hi > o.levels.lo;
      const lo = ok ? o.levels.lo : 0, span = ok ? o.levels.hi - lo : 1;
      let moved = 0;
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        let v = unit((luminance(px[j], px[j + 1], px[j + 2]) - lo) / span);
        v = unit((v - 0.5) * contrast + 0.5);
        if (o.invert) v = 1 - v;
        moved += Math.abs(v - lum[i]);
        lum[i] = v;
      }
      const keep = !fresh && moved <= CUT * n;
      fresh = false;

      const edges = o.edges && !text;
      if (edges) slopes(cols, rows, keep);
      const hold = Math.max(HOLD, NOISE * bands);
      const light = luminance(bg[0], bg[1], bg[2]) > 0.5;

      for (let i = 0, j = 0; i < n; i++, j += 4) {
        const v = lum[i];
        let cp: number;
        if (text) {
          if (v < 0.03) continue;
          cp = text[i % text.length].codePointAt(0) ?? 0;
        } else {
          const p = v * bands + (o.dither ? BAYER[(((i / cols) & 7) << 3) | (i % cols & 7)] : 0);
          let k = step[i];
          // the first character lets go sooner, or long ramps would leave trails on black
          if (!keep || p < k - (k === 1 ? HOLD : hold) || p >= k + 1 + hold) step[i] = k = Math.min(steps, Math.max(0, Math.floor(p)));
          cp = k ? o.ramp[k - 1].codePointAt(0) ?? 0 : 0;
          if (edges) {
            const l = line[i] = lineAt(i, cols, keep ? line[i] : 0);
            if (l) cp = LINES[l];
          }
        }
        if (!cp) continue;

        let r = ink[0], g = ink[1], b = ink[2];
        if (o.color === 'gradient') {
          r = ink2[0] + (r - ink2[0]) * v; g = ink2[1] + (g - ink2[1]) * v; b = ink2[2] + (b - ink2[2]) * v;
        } else if (o.color === 'video') {
          r = px[j]; g = px[j + 1]; b = px[j + 2];
          if (light) { r = 255 - r; g = 255 - g; b = 255 - b; } // on a light background, darken by the same rule
          const m = Math.max(r, g, b);
          // the fade below brings brightness back for text, so start from the full colour there
          const mul = text ? 255 / Math.max(m, 32) : Math.max(1, 70 / Math.max(m, 1));
          const add = text ? Math.max(0, 255 - m * (255 / 32)) : 12;
          r = Math.min(255, r * mul + add); g = Math.min(255, g * mul + add); b = Math.min(255, b * mul + add);
          if (light) { r = 255 - r; g = 255 - g; b = 255 - b; }
          if (!text && Math.max(Math.abs(r - bg[0]), Math.abs(g - bg[1]), Math.abs(b - bg[2])) < APART) {
            const off = luminance(r - bg[0], g - bg[1], b - bg[2]) * 255;
            const by = (light ? -APART : APART) - off;
            r += by; g += by; b += by;
          }
        }
        if (text) { r = bg[0] + (r - bg[0]) * v; g = bg[1] + (g - bg[1]) * v; b = bg[2] + (b - bg[2]) * v; }
        setCell(out, i, cp, r, g, b);
      }
      return out;
    },
  };
}
