import { describe, expect, it } from 'vitest';
import { createConverter, luminance, measureLevels } from '../src/video/convert';
import type { ConvertOptions, RGB } from '../src/video/types';
import type { Grid } from '../src/engine/grid';

const RAMP = [...'.:-=+*#%@'];
const O = (o: Partial<ConvertOptions> = {}): ConvertOptions => ({
  cols: 10, rows: 1, ramp: RAMP, text: null, color: 'one', ink: [255, 176, 0], ink2: [40, 0, 80], bg: [0, 0, 0],
  levels: { lo: 0, hi: 1 }, contrast: 1, invert: false, dither: false, edges: false, ...o,
});
const rgb = (cells: RGB[]) => new Uint8ClampedArray(cells.flatMap((c) => [...c, 255]));
/** grey picture from brightness 0..255 per cell */
const grey = (v: number[]) => rgb(v.map((x) => [x, x, x]));
const pic = (cols: number, rows: number, f: (c: number, r: number) => number) => grey(Array.from({ length: cols * rows }, (_, i) => f(i % cols, (i / cols) | 0)));
const flat = (v: number, n = 10) => grey(Array(n).fill(v));
const str = (g: Grid) => Array.from(g.cp, (c) => (c ? String.fromCodePoint(c) : ' ')).join('');
const lines = (g: Grid) => str(g).match(new RegExp(`.{${g.cols}}`, 'g'))!;
const at = (g: Grid, i = 0) => [...g.rgba.slice(i * 4, i * 4 + 4)];
const once = (px: Uint8ClampedArray, o: ConvertOptions) => createConverter().convert(px, o);
const grad = grey(Array.from({ length: 10 }, (_, i) => Math.round((i * 255) / 9)));

describe('brightness to characters', () => {
  it('runs a gradient up the whole ramp, blank for black', () => {
    expect(str(once(grad, O()))).toBe(' .:-=+*#%@');
  });
  it('stretches dull footage to the full ramp', () => {
    const dull = grey(Array.from({ length: 10 }, (_, i) => 100 + i * 5));
    expect(new Set(str(once(dull, O()))).size).toBeLessThan(4);
    expect(str(once(dull, O({ levels: { lo: 100 / 255, hi: 145 / 255 } })))).toBe(' .:-=+*#%@');
  });
  it('survives levels that are equal or the wrong way round', () => {
    for (const levels of [{ lo: 0.5, hi: 0.5 }, { lo: 0.8, hi: 0.2 }]) expect(str(once(grad, O({ levels })))).toBe(' .:-=+*#%@');
  });
  it('inverts', () => {
    const s = str(once(grad, O({ invert: true })));
    expect(s[0]).toBe('@');
    expect(s[9]).toBe(' ');
    expect(once(flat(255), O({ invert: true })).cp.every((c) => c === 0)).toBe(true);
  });
  it('contrast pushes away from the middle, and 0 flattens', () => {
    const px = grey([90, 165]), o = { cols: 2 };
    const rank = (s: string) => [...s].map((c) => RAMP.indexOf(c));
    const [a, b] = rank(str(once(px, O(o)))), [c, d] = rank(str(once(px, O({ ...o, contrast: 2 }))));
    expect(c).toBeLessThan(a);
    expect(d).toBeGreaterThan(b);
    expect(new Set(str(once(grad, O({ contrast: 0 })))).size).toBe(1);
  });
  it('draws nothing with an empty ramp', () => {
    for (const dither of [false, true]) expect(once(grad, O({ ramp: [], dither })).cp.every((c) => c === 0)).toBe(true);
  });
  it('keeps characters outside the basic plane whole', () => {
    expect(once(flat(255), O({ ramp: ['.', '😀'] })).cp[0]).toBe(0x1f600);
  });
});

describe('text mode', () => {
  const text = [...'abc'];
  it('writes the text in reading order, whatever the brightness', () => {
    expect(lines(once(pic(4, 2, (c) => 80 + c * 50), O({ cols: 4, rows: 2, text })))).toEqual(['abca', 'bcab']);
  });
  it('keeps its place across dark cells', () => {
    expect(str(once(grey([255, 0, 255, 255]), O({ cols: 4, text })))).toBe('a ca');
  });
  it('shows brightness as a fade from the background', () => {
    const g = once(grey([128, 255]), O({ cols: 2, text, bg: [0, 0, 100] }));
    expect(at(g, 1)).toEqual([255, 176, 0, 255]);
    expect(at(g, 0)).toEqual([128, 88, 50, 255]);
  });
  it('fades the picture\'s own colour back to what it was', () => {
    const g = once(rgb([[128, 128, 128], [0, 0, 255]]), O({ cols: 2, text, color: 'video' }));
    expect(at(g)).toEqual([128, 128, 128, 255]);
    expect(at(g, 1)[2]).toBeGreaterThan(at(g, 1)[0]);
  });
  it('ignores edges and falls back to the ramp when the text is empty', () => {
    const px = pic(6, 5, (c) => (c < 3 ? 100 : 255));
    expect(str(once(px, O({ cols: 6, rows: 5, text, edges: true })))).toBe('abc'.repeat(10));
    expect(str(once(grad, O({ text: [] })))).toBe(' .:-=+*#%@');
  });
});

describe('colour', () => {
  it('one ink stays at full strength', () => {
    const g = once(grad, O());
    for (let i = 1; i < 10; i++) expect(at(g, i)).toEqual([255, 176, 0, 255]);
  });
  it('gradient goes from the shadow ink to the ink', () => {
    const g = once(grey([64, 128, 255]), O({ cols: 3, color: 'gradient' }));
    expect(at(g, 2)).toEqual([255, 176, 0, 255]);
    expect(at(g, 0)[0]).toBeLessThan(at(g, 1)[0]);
    expect(at(g, 0)[2]).toBeGreaterThan(at(g, 1)[2]);
  });
  it('video keeps the hue and lifts dark cells', () => {
    const g = once(rgb([[200, 40, 40], [35, 0, 0]]), O({ cols: 2, color: 'video', levels: { lo: 0, hi: 0.05 } }));
    expect(at(g, 0)).toEqual([212, 52, 52, 255]);
    expect(at(g, 1)).toEqual([82, 12, 12, 255]);
  });
  it.each([[[255, 255, 255], true], [[128, 128, 128], false], [[120, 120, 120], false], [[0, 0, 0], false]] as [RGB, boolean][])('video never vanishes into %j', (bg, invert) => {
    for (let v = 0; v < 256; v++) {
      const g = once(flat(v, 1), O({ cols: 1, color: 'video', bg, invert }));
      if (g.cp[0]) expect(Math.abs(at(g)[0] - bg[0]), String(v)).toBeGreaterThanOrEqual(39);
    }
  });
});

describe('flicker', () => {
  // ten bands: the boundary between steps 4 and 5 is at 127.5
  it('holds a character through noise around a boundary', () => {
    const c = createConverter(), first = str(c.convert(flat(127), O()));
    for (const v of [128, 126, 131, 127, 134, 125]) expect(str(c.convert(flat(v), O()))).toBe(first);
    expect(str(once(flat(134), O()))).not.toBe(first);
  });
  it('follows a clear move of one step', () => {
    const c = createConverter();
    c.convert(flat(127), O());
    expect(str(c.convert(flat(140), O()))).toBe(str(once(flat(140), O())));
  });
  it('forgets after reset and after a changed setting', () => {
    const c = createConverter(), first = str(c.convert(flat(127), O()));
    c.reset();
    const next = str(c.convert(flat(128), O()));
    expect(next).not.toBe(first);
    c.convert(flat(127), O({ contrast: 1.01 }));
    expect(str(c.convert(flat(128), O()))).toBe(next);
  });
  it('leaves nothing of the old scene after a cut', () => {
    const c = createConverter(), next = flat(128);
    c.convert(grad, O());
    expect(str(c.convert(next, O()))).toBe(str(once(next, O())));
  });
  it('holds long ramps too, and still clears to blank', () => {
    const ramp = Array.from({ length: 68 }, (_, i) => String.fromCodePoint(200 + i)), c = createConverter();
    const o = O({ ramp, dither: true, cols: 8, rows: 8 }), first = str(c.convert(flat(127, 64), o));
    for (const v of [129, 125, 127]) expect(str(c.convert(flat(v, 64), o))).toBe(first);
    for (let v = 127; v >= 0; v--) c.convert(flat(v, 64), o);
    expect(c.convert(flat(0, 64), o).cp.every((x) => x === 0)).toBe(true);
  });
});

describe('dithering', () => {
  const o = O({ cols: 16, rows: 16, dither: true });
  it('mixes two neighbouring steps evenly on a grey between them, the same way every time', () => {
    const px = flat(127.5, 256), c = createConverter(), s = str(c.convert(px, o));
    expect([...new Set(s)].sort()).toEqual([RAMP[3], RAMP[4]].sort());
    const share = [...s].filter((x) => x === RAMP[4]).length / 256;
    expect(share).toBeGreaterThan(0.4);
    expect(share).toBeLessThan(0.6);
    expect(str(c.convert(px, o))).toBe(s);
    c.reset();
    expect(str(c.convert(px, o))).toBe(s);
  });
  it('uses 64 different thresholds, none of which touch black or white', () => {
    const counts = new Set(Array.from({ length: 26 }, (_, i) => [...str(once(flat(115 + i, 256), o))].filter((x) => x === RAMP[4]).length));
    expect(counts.size).toBeGreaterThan(16);
    expect(str(once(flat(0, 256), o)).trim()).toBe('');
    expect(new Set(str(once(flat(255, 256), o)))).toEqual(new Set(['@']));
  });
  it('stays put under noise', () => {
    const c = createConverter(), s = str(c.convert(flat(127, 256), o));
    // cells whose threshold is right here may hold either step, but must not move
    for (const v of [129, 125, 128]) expect(str(c.convert(flat(v, 256), o))).toBe(s);
  });
});

describe('edges', () => {
  const N = 9, o = O({ cols: N, rows: N, edges: true });
  const inner = (g: Grid) => lines(g).slice(2, -2).map((l) => l.slice(2, -2)).join('');
  const count = (s: string, ch: string) => s.split(ch).length - 1;
  const only = (s: string, ch: string) => [...'|/-\\_'].every((x) => (x === ch ? count(s, x) > 0 : count(s, x) === 0));
  // a ramp without line characters, so every one found is an outline
  const p = { ...o, ramp: [...'.:*#@'] };
  it.each([
    ['|', (c: number, _r: number) => c >= 4], ['|', (c: number) => c < 4],
    ['-', (_c: number, r: number) => r >= 4], ['_', (_c: number, r: number) => r < 4],
    ['/', (c: number, r: number) => c + r >= 8], ['/', (c: number, r: number) => c + r <= 8],
    ['\\', (c: number, r: number) => c >= r], ['\\', (c: number, r: number) => c <= r],
  ])('draws %s once along the outline (case %#)', (ch, lit) => {
    const px = pic(N, N, (c, r) => (lit(c, r) ? 255 : 0)), s = inner(once(px, p));
    expect(only(s, ch), s).toBe(true);
    expect(count(s, ch)).toBe(5);
    expect(inner(once(px, { ...p, edges: false })), 'off').not.toContain(ch);
  });
  it('leaves flat and gently shaded areas alone', () => {
    expect(inner(once(pic(N, N, (c) => c * 20), p))).not.toMatch(/[|/\\_-]/);
  });
  it('does not blink when the outline is near the limit', () => {
    const c = createConverter(), mk = (v: number) => pic(N, N, (x) => (x >= 4 ? 100 + v : 100));
    expect(inner(c.convert(mk(92), p))).toContain('|');
    expect(inner(c.convert(mk(86), p))).toContain('|');
    expect(inner(once(mk(86), p))).not.toContain('|');
  });
});

describe('levels', () => {
  it('finds the range of dull footage and ignores stray pixels', () => {
    const v = Array.from({ length: 1000 }, (_, i) => 80 + (i % 81));
    v[0] = 0; v[1] = 255;
    const { lo, hi } = measureLevels([{ data: grey(v) }, { data: grey(v) }]);
    expect(lo * 255).toBeGreaterThanOrEqual(79);
    expect(lo * 255).toBeLessThan(85);
    expect(hi * 255).toBeGreaterThan(155);
    expect(hi * 255).toBeLessThanOrEqual(161);
  });
  it('gives flat and empty input a usable range', () => {
    for (const s of [[], [{ data: new Uint8ClampedArray(0) }], ...[0, 1, 128, 254, 255].map((v) => [{ data: flat(v) }])]) {
      const { lo, hi } = measureLevels(s);
      expect(hi - lo).toBeGreaterThan(0.1);
      expect(lo).toBeGreaterThanOrEqual(0);
      expect(hi).toBeLessThanOrEqual(1);
    }
  });
  it('weighs green over red over blue', () => {
    expect(luminance(255, 255, 255)).toBeCloseTo(1);
    expect(luminance(0, 0, 0)).toBe(0);
    expect(luminance(0, 255, 0)).toBeGreaterThan(luminance(255, 0, 0));
    expect(luminance(255, 0, 0)).toBeGreaterThan(luminance(0, 0, 255));
  });
});

describe('size', () => {
  it('starts over when the size changes, down to a single cell', () => {
    const c = createConverter();
    for (const [cols, rows] of [[10, 1], [40, 20], [20, 40], [1, 1], [2, 2]]) {
      const o = O({ cols, rows, edges: true, dither: true }), px = pic(cols, rows, (x) => (x * 37) % 256), g = c.convert(px, o);
      expect([g.cols, g.rows, g.cp.length, g.rgba.length]).toEqual([cols, rows, cols * rows, cols * rows * 4]);
      expect(str(g)).toBe(str(once(px, o)));
    }
  });
  it('clears cells left over from the last frame', () => {
    const c = createConverter();
    c.convert(flat(255), O());
    expect(str(c.convert(flat(0), O())).trim()).toBe('');
  });
});
