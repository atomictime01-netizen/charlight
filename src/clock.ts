import { getFont } from './engine/glyphs';
import { hexToRgb, makeGrid, setCell, type Grid } from './engine/grid';
import { computeMask, fillText, minGrid, placeGlyphs, type MaskLayout } from './engine/mask';
import { charAspect } from './engine/painter';
import { buildQuine, widestText, type Quine } from './engine/quine';
import { formatClock, formatDuration } from './engine/time';
import { sample, type SampleName } from './samples';
import { fitCols, sizeOf, type ClockState } from './state';

export const countdownTotal = (c: ClockState) => (c.minutes * 60 + c.secs) * 1000;

/** What the digits should read. elapsed only matters for the two timers. */
export function clockText(c: ClockState, now: Date, elapsed: number): string {
  if (c.mode === 'countdown') return formatDuration(countdownTotal(c) - elapsed, true);
  if (c.mode === 'stopwatch') return formatDuration(elapsed, false);
  return formatClock(now, c);
}

export function quineFor(c: ClockState): Quine {
  const [W, H] = sizeOf(c);
  return buildQuine({
    aspect: W / H, font: getFont(c.glyph, c.custom), fmt: c, mode: c.mode, total: countdownTotal(c),
    layout: { cellAspect: charAspect(c.font), size: c.size, gap: c.gap, offsetX: c.offsetX, offsetY: c.offsetY, stacked: c.stacked },
    colors: { bg: c.bg, dim: c.dim, lit: c.lit },
  });
}

let quineKey = '';
let quineHit: Quine;
function cachedQuine(c: ClockState): Quine {
  const key = JSON.stringify(c) + charAspect(c.font);
  if (key !== quineKey) { quineKey = key; quineHit = quineFor(c); }
  return quineHit;
}

/** False when the size setting cannot change anything: a quine's grid is usually so coarse that digits are already as small as they go. */
export function sizeMatters(c: ClockState): boolean {
  if (c.source !== 'quine') return true;
  return placeGlyphs(widestText({ mode: c.mode, fmt: c }), { ...cachedQuine(c).layout, size: 1 }, getFont(c.glyph, c.custom)).pw > 1;
}

/** Builds one clock frame. hide: 'colon' for the blinking separator, 'all' for the finished-timer flash. */
export function clockFrame(c: ClockState, text: string, hide: '' | 'colon' | 'all' = ''): Grid {
  const font = getFont(c.glyph, c.custom);
  const [W, H] = sizeOf(c);
  const asp = charAspect(c.font);
  let layout: MaskLayout;
  let chars: string[];
  if (c.source === 'quine') {
    const q = cachedQuine(c);
    layout = q.layout;
    chars = [...q.source];
  } else {
    const min = minGrid(text, c, font);
    const rowsFor = (n: number) => Math.round((H / W) * n * asp);
    let cols = Math.max(fitCols(c.cols, c, asp), min.cols);
    while (rowsFor(cols) < min.rows) cols++;
    const rows = rowsFor(cols);
    layout = { cols, rows, cellAspect: asp, size: c.size, gap: c.gap, offsetX: c.offsetX, offsetY: c.offsetY, stacked: c.stacked };
    chars = fillText(sample(c.source as SampleName, c.text), cols * rows, c.dense);
  }
  const mask = hide === 'all' ? new Uint8Array(layout.cols * layout.rows)
    : computeMask(hide === 'colon' && !c.stacked ? text.replace(/:/g, ' ') : text, layout, font);
  const g = makeGrid(layout.cols, layout.rows);
  const a = hexToRgb(c.lit), b = c.source === 'quine' ? a : hexToRgb(c.lit2), d = hexToRgb(c.dim);
  let top = layout.rows, bottom = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) { const r = (i / layout.cols) | 0; if (r < top) top = r; if (r > bottom) bottom = r; }
  const span = Math.max(1, bottom - top);
  if (c.backing > 0) g.back = new Uint8ClampedArray(g.rgba.length);
  for (let i = 0; i < g.cp.length; i++) {
    const ch = chars[i];
    if (!ch) continue;
    if (mask[i]) {
      const k = (((i / layout.cols) | 0) - top) / span;
      setCell(g, i, ch.codePointAt(0)!, a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
      g.back?.set([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, c.backing * 255], i * 4);
    } else setCell(g, i, ch.codePointAt(0)!, d[0], d[1], d[2]);
  }
  return g;
}

/** Which part of the time to hide right now, if any. */
export function hiddenPart(c: ClockState, ms: number, elapsed: number): '' | 'colon' | 'all' {
  if (c.mode === 'countdown') {
    const over = elapsed - countdownTotal(c);
    if (over >= 0 && over < 6000 && elapsed > 0 && Math.floor(over / 400) % 2 === 1) return 'all';
  }
  return c.blink && c.source !== 'quine' && Math.floor(ms / 500) % 2 === 1 ? 'colon' : ''; // the quine draws itself and has no blink
}
