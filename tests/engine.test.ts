import { describe, expect, it } from 'vitest';
import { FONT_3x5, FONT_5x7, DEFAULT_CUSTOM, customFont, packDigit, unpackDigit } from '../src/engine/glyphs';
import { computeMask, fillText, placeGlyphs, type MaskLayout } from '../src/engine/mask';
import { formatClock, formatDuration, Stopwatch } from '../src/engine/time';
import { buildQuine } from '../src/engine/quine';
import { clipTime, pose, type Motion } from '../src/engine/motion';
import { applyIntro, type Intro } from '../src/engine/effects';
import { makeGrid, setCell } from '../src/engine/grid';
import { area, trace } from '../src/three/trace';

const L = (o: Partial<MaskLayout> = {}): MaskLayout => ({ cols: 63, rows: 9, cellAspect: 0.6, size: 1, gap: 1, offsetX: 0, offsetY: 0, stacked: false, ...o });
const show = (m: Uint8Array, cols: number) => Array.from({ length: m.length / cols }, (_, r) => [...m.slice(r * cols, (r + 1) * cols)].map((v) => (v ? '#' : '.')).join(''));
const digits = '0123456789'.split('');

describe('glyphs', () => {
  it.each([['3x5', FONT_3x5], ['5x7', FONT_5x7]] as const)('%s glyphs are rectangular and full height', (_, f) => {
    for (const [ch, g] of Object.entries(f.glyphs)) {
      expect(g.rows.length, ch).toBe(f.h);
      for (const r of g.rows) expect(r.length, ch).toBe(g.w);
    }
  });
  it('gives every digit the same width, so the clock never jumps', () => {
    for (const f of [FONT_3x5, FONT_5x7]) expect(new Set(digits.map((d) => f.glyphs[d].w)).size).toBe(1);
  });
  it('draws ten different digits', () => {
    for (const f of [FONT_3x5, FONT_5x7]) expect(new Set(digits.map((d) => f.glyphs[d].rows.join())).size).toBe(10);
  });
  it('round-trips custom digits and rejects junk', () => {
    const rows = FONT_5x7.glyphs['8'].rows;
    expect(unpackDigit(packDigit(rows))).toEqual(rows);
    expect(customFont('zzz').glyphs['3'].rows).toEqual(FONT_5x7.glyphs['3'].rows);
    expect(DEFAULT_CUSTOM).toHaveLength(90);
  });
});

describe('mask', () => {
  it('draws the exact bitmap at one cell per pixel', () => {
    const m = computeMask('12', L({ cols: 9, rows: 6, cellAspect: 1 }), FONT_3x5);
    expect(show(m, 9)).toEqual(expect.arrayContaining(['..#..###.', '.##....#.', '..#..###.', '..#..#...', '.###.###.']));
  });
  it('lights every glyph pixel exactly pw*ph cells', () => {
    const layout = L({ cols: 120, rows: 60 });
    const { pw, ph } = placeGlyphs('12:34:56', layout, FONT_3x5);
    const on = [...'12:34:56'].reduce((n, c) => n + FONT_3x5.glyphs[c].rows.join('').split('#').length - 1, 0);
    expect(computeMask('12:34:56', layout, FONT_3x5).reduce((a, b) => a + b, 0)).toBe(on * pw * ph);
  });
  it('never writes outside the grid, at any size or offset', () => {
    for (const cols of [8, 20, 63, 200]) for (const rows of [3, 9, 90]) for (const size of [0.1, 1]) for (const off of [-1, 0, 1]) for (const stacked of [true, false]) {
      const layout = L({ cols, rows, size, offsetX: off, offsetY: off, stacked });
      expect(computeMask('23:59:59', layout, FONT_5x7)).toHaveLength(cols * rows);
    }
  });
  it('keeps digit positions fixed as time changes', () => {
    const at = (t: string) => placeGlyphs(t, L(), FONT_3x5).items.map((i) => [i.x, i.y]);
    expect(at('11:11:11')).toEqual(at('08:08:08'));
  });
  it('stacks one group per line', () => {
    expect(new Set(placeGlyphs('12:34:56', L({ rows: 60, stacked: true }), FONT_3x5).items.map((i) => i.y)).size).toBe(3);
  });
  it('fills the grid with repeated text, and survives empty text', () => {
    expect(fillText('a b', 5, true).join('')).toBe('ababa');
    expect(fillText('a  b', 4, false).join('')).toBe('a ba');
    expect(fillText('', 3, true)).toHaveLength(3);
  });
});

describe('time', () => {
  const at = (h: number, m: number, s: number) => new Date(2026, 0, 1, h, m, s);
  it('formats 24 h and 12 h, including midnight and noon', () => {
    const f = { h24: true, seconds: true, ampm: false };
    expect(formatClock(at(0, 5, 9), f)).toBe('00:05:09');
    expect(formatClock(at(23, 59, 59), f)).toBe('23:59:59');
    expect(formatClock(at(0, 0, 0), { h24: false, seconds: false, ampm: true })).toBe('12:00 AM');
    expect(formatClock(at(12, 0, 0), { h24: false, seconds: false, ampm: true })).toBe('12:00 PM');
    expect(formatClock(at(13, 7, 0), { h24: false, seconds: false, ampm: false })).toBe('01:07');
  });
  it('counts down so 00:00:00 only shows at the end', () => {
    expect(formatDuration(1, true)).toBe('00:00:01');
    expect(formatDuration(0, true)).toBe('00:00:00');
    expect(formatDuration(-500, true)).toBe('00:00:00');
    expect(formatDuration(3_661_000, false)).toBe('01:01:01');
    expect(formatDuration(1e12, false)).toBe('99:59:59');
  });
  it('stopwatch starts, pauses, resumes and resets', () => {
    let now = 1000;
    const s = new Stopwatch(() => now);
    s.start(); now += 2500; expect(s.elapsed).toBe(2500);
    s.pause(); now += 9000; expect(s.elapsed).toBe(2500);
    s.start(); s.start(); now += 500; expect(s.elapsed).toBe(3000);
    s.reset(); expect(s.elapsed).toBe(0); expect(s.running).toBe(false);
  });
});

describe('quine', () => {
  const fmts = [{ h24: true, seconds: true, ampm: false }, { h24: false, seconds: true, ampm: true }, { h24: true, seconds: false, ampm: false }];
  for (const fmt of fmts) for (const stacked of [false, true]) for (const font of [FONT_3x5, FONT_5x7]) for (const aspect of [16 / 9, 9 / 16, 1]) {
    it(`shows its own source, masked like the app (${JSON.stringify(fmt)} stacked=${stacked} h=${font.h} ${aspect.toFixed(2)})`, () => {
      const q = buildQuine({ aspect, font, fmt, layout: { cellAspect: 0.6, size: 1, gap: 1, offsetX: 0, offsetY: 0, stacked }, colors: { bg: '#000000', dim: '#333333', lit: '#ffffff' } });
      const pre = { style: {} as Record<string, string>, innerHTML: '' };
      const doc = { body: { style: {} }, querySelector: () => pre };
      const now = new Date(2026, 0, 1, 13, 24, 56);
      class Fixed extends Date { constructor() { super(now); } }
      new Function('document', 'setInterval', 'Date', q.source)(doc, () => 0, Fixed);
      const plain = pre.innerHTML.replace(/<[^>]+>/g, '').replace(/\n/g, '').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
      expect(plain).toBe(q.source);
      const lit: number[] = [];
      let i = 0, on = false;
      for (const t of pre.innerHTML.match(/<b [^>]+>|<\/b>|&lt;|&amp;|[\s\S]/g)!) {
        if (t.startsWith('<b')) on = true; else if (t === '</b>') on = false;
        else if (t !== '\n') { if (on) lit.push(i); i++; }
      }
      const mask = computeMask(formatClock(now, fmt), q.layout, font);
      expect(lit).toEqual([...mask].flatMap((v, k) => (v && k < q.source.length ? [k] : [])));
      expect(lit.length).toBeGreaterThan(20);
    });
  }

  it('fills its grid exactly and never cuts a digit, whatever the layout', () => {
    const run = (source: string) => {
      const pre = { style: {} as Record<string, string>, innerHTML: '' };
      class Fixed extends Date { constructor() { super(2026, 0, 1, 23, 58, 8); } }
      new Function('document', 'setInterval', 'Date', source)({ body: { style: {} }, querySelector: () => pre }, () => 0, Fixed);
      return pre.innerHTML;
    };
    let built = 0;
    for (const mode of ['clock', 'countdown', 'stopwatch'] as const) for (const font of [FONT_3x5, FONT_5x7]) for (const stacked of [false, true])
      for (const fmt of mode === 'clock' ? fmts : [fmts[0]]) for (const aspect of [16 / 9, 9 / 16, 1, 4, 0.25, 17, 1 / 17])
        for (const size of [1, 0.5, 0.1]) for (const gap of [0, 0.5, 1, 4]) for (const off of [0, -1, 1]) for (const cellAspect of [0.6, 0.5]) {
          const tag = JSON.stringify({ mode, h: font.h, stacked, fmt, aspect, size, gap, off, cellAspect });
          const q = buildQuine({ aspect, font, fmt, mode, total: 90_000, layout: { cellAspect, size, gap, offsetX: off, offsetY: off, stacked }, colors: { bg: '#000000', dim: '#333333', lit: '#ffffff' } });
          built++;
          expect(q.source.length, tag).toBe(q.layout.cols * q.layout.rows);
          expect(/\s/.test(q.source.slice(q.source.lastIndexOf('setInterval'))), tag).toBe(false);
          const html = run(q.source);
          expect(html.replace(/<[^>]+>/g, '').replace(/\n/g, '').replace(/&lt;/g, '<').replace(/&amp;/g, '&'), tag).toBe(q.source);
          const text = mode === 'clock' ? formatClock(new Date(2026, 0, 1, 23, 58, 8), fmt) : formatDuration(mode === 'countdown' ? 90_000 : 0, mode === 'countdown');
          const p = placeGlyphs(text, q.layout, font);
          const whole = p.items.reduce((n, i) => n + font.glyphs[i.ch].rows.join('').split('#').length - 1, 0) * p.pw * p.ph;
          expect(computeMask(text, q.layout, font).reduce((n, v) => n + v, 0), tag).toBe(whole);
          expect(html.split('<b ').length - 1, tag).toBe(whole);
        }
    expect(built).toBeGreaterThan(5000);
  }, 30_000);

  // The timers count from the moment the program starts, so the test moves its clock by hand.
  const total = 65_000;
  for (const mode of ['countdown', 'stopwatch'] as const) for (const stacked of [false, true]) for (const font of [FONT_3x5, FONT_5x7]) {
    it(`${mode} shows its own source and the time since it started (stacked=${stacked} h=${font.h})`, () => {
      const q = buildQuine({ aspect: 16 / 9, font, fmt: fmts[0], mode, total, layout: { cellAspect: 0.6, size: 1, gap: 1, offsetX: 0, offsetY: 0, stacked }, colors: { bg: '#000000', dim: '#333333', lit: '#ffffff' } });
      const pre = { style: {} as Record<string, string>, innerHTML: '' };
      const doc = { body: { style: {} }, querySelector: () => pre };
      let now = 1_700_000_000_000, tick = () => {};
      class Fixed extends Date { constructor() { super(now); } }
      new Function('document', 'setInterval', 'Date', q.source)(doc, (f: () => void) => { tick = f; return 0; }, Fixed);
      const start = now;
      const litAt = (elapsed: number) => {
        now = start + elapsed; tick();
        expect(pre.innerHTML.replace(/<[^>]+>/g, '').replace(/\n/g, '').replace(/&lt;/g, '<').replace(/&amp;/g, '&')).toBe(q.source);
        const lit: number[] = [];
        let i = 0, on = false;
        for (const t of pre.innerHTML.match(/<b [^>]+>|<\/b>|&lt;|&amp;|[\s\S]/g)!) {
          if (t.startsWith('<b')) on = true; else if (t === '</b>') on = false;
          else if (t !== '\n') { if (on) lit.push(i); i++; }
        }
        return lit;
      };
      const want = (text: string) => [...computeMask(text, q.layout, font)].flatMap((v, k) => (v && k < q.source.length ? [k] : []));
      for (const el of [0, 1, 999, 1000, 1001, 59_999, 60_000, 64_001, 64_999, 3_599_999, 3_600_000, 86_400_000, 400_000_000]) {
        if (mode === 'countdown' && el >= total) continue;
        const text = formatDuration(mode === 'countdown' ? total - el : el, mode === 'countdown');
        expect(litAt(el), `${el} ms`).toEqual(want(text));
        expect(litAt(el).length).toBeGreaterThan(20);
      }
      if (mode === 'countdown') { // finished: 00:00:00 flashes for six seconds, then stays
        expect(litAt(total)).toEqual(want('00:00:00'));
        expect(litAt(total + 399)).toEqual(want('00:00:00'));
        expect(litAt(total + 400)).toEqual([]);
        expect(litAt(total + 799)).toEqual([]);
        expect(litAt(total + 800)).toEqual(want('00:00:00'));
        expect(litAt(total + 5599)).toEqual([]);
        expect(litAt(total + 6000)).toEqual(want('00:00:00'));
      }
    });
  }
});

describe('motion', () => {
  it.each(['spin', 'tumble', 'swing', 'bounce', 'float', 'pulse', 'still'] as Motion[])('%s loops without a jump', (m) => {
    for (const turns of [1, 2, 3]) {
      const a = pose(m, 0, turns), b = pose(m, 1, turns);
      for (const k of ['rx', 'ry', 'rz'] as const) { expect(Math.cos(a[k])).toBeCloseTo(Math.cos(b[k])); expect(Math.sin(a[k])).toBeCloseTo(Math.sin(b[k])); }
      expect(a.y).toBeCloseTo(b.y); expect(a.s).toBeCloseTo(b.s);
    }
  });
  it('fits whole repeats of a model animation', () => {
    expect(clipTime(0, 6, 1.1, 1)).toBe(0);
    expect(clipTime(1, 6, 1.1, 1)).toBeCloseTo(0);
    expect(clipTime(0.5, 6, 0, 1)).toBe(0);
  });
});

describe('intros', () => {
  const g = makeGrid(20, 10);
  for (let i = 0; i < 200; i++) setCell(g, i, 65, 255, 255, 255);
  const count = (x: typeof g) => x.cp.reduce((n, c) => n + (c ? 1 : 0), 0);
  it.each(['type', 'assemble', 'dissolve', 'rain', 'code'] as Intro[])('%s ends on the finished frame and is deterministic', (k) => {
    expect(applyIntro(g, k, 1, ['int main(){}'], [255, 255, 255])).toBe(g);
    expect(applyIntro(g, k, 0.4, ['int main(){}'], [255, 255, 255])).toEqual(applyIntro(g, k, 0.4, ['int main(){}'], [255, 255, 255]));
  });
  it('type, dissolve and rain reveal progressively', () => {
    for (const k of ['type', 'dissolve', 'rain'] as Intro[]) expect(count(applyIntro(g, k, 0.8, [], [1, 1, 1]))).toBeGreaterThan(count(applyIntro(g, k, 0.2, [], [1, 1, 1])));
  });
});

describe('trace', () => {
  const field = (w: number, h: number, f: (x: number, y: number) => boolean) => Float32Array.from({ length: w * h }, (_, i) => (f(i % w, (i / w) | 0) ? 1 : 0));
  it('finds a ring as one outline with one hole', () => {
    const o = trace(field(40, 40, (x, y) => { const d = Math.hypot(x - 20, y - 20); return d < 16 && d > 7; }), 40, 40);
    expect(o).toHaveLength(1); expect(o[0].holes).toHaveLength(1);
    expect(Math.abs(area(o[0].outer))).toBeGreaterThan(700);
    expect(Math.abs(area(o[0].outer))).toBeLessThan(900);
  });
  it('closes shapes that touch the border', () => expect(trace(field(10, 10, () => true), 10, 10)).toHaveLength(1));
  it('keeps an island inside a hole', () => {
    const o = trace(field(60, 60, (x, y) => { const d = Math.hypot(x - 30, y - 30); return (d < 25 && d > 18) || d < 8; }), 60, 60);
    expect(o).toHaveLength(2);
    expect(o.reduce((n, s) => n + s.holes.length, 0)).toBe(1);
  });
  it('handles diagonal-touching pixels and empty input', () => {
    expect(trace(field(12, 12, (x, y) => (x < 6) === (y < 6)), 12, 12).length).toBe(2);
    expect(trace(field(5, 5, () => false), 5, 5)).toEqual([]);
  });
});
