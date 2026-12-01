import type { GlyphFont } from './glyphs';

export interface MaskLayout {
  cols: number;
  rows: number;
  /** cell width divided by cell height, so glyph pixels can stay square */
  cellAspect: number;
  /** 0..1 share of the largest size that fits */
  size: number;
  /** gap between glyphs, in glyph pixels */
  gap: number;
  /** -1..1, moves the digits towards an edge */
  offsetX: number;
  offsetY: number;
  /** one group (HH, MM, SS) per line */
  stacked: boolean;
}

export interface Placement { ch: string; x: number; y: number }
export interface Placed { pw: number; ph: number; items: Placement[] }

const linesOf = (text: string, stacked: boolean) =>
  stacked ? text.split(/[: ]/).filter(Boolean) : [text];
const widthIn = (font: GlyphFont, gap: number) => (s: string) =>
  [...s].reduce((n, ch, i) => n + (font.glyphs[ch]?.w ?? 0) + (i ? gap : 0), 0);

/** Fewest columns and rows that show the whole time without cutting a digit. */
export function minGrid(text: string, l: Pick<MaskLayout, 'gap' | 'stacked'>, font: GlyphFont) {
  const lines = linesOf(text, l.stacked);
  const h = lines.length * font.h + (lines.length - 1) * (l.stacked ? Math.max(1, l.gap) : 0);
  return { cols: Math.ceil(Math.max(...lines.map(widthIn(font, l.gap)))) + 2, rows: Math.ceil(h) };
}

/** Decides where every glyph goes. Pure: same input, same placement. */
export function placeGlyphs(text: string, l: MaskLayout, font: GlyphFont): Placed {
  const lines = linesOf(text, l.stacked);
  const widthOf = widthIn(font, l.gap);
  const unitsW = Math.max(1, ...lines.map(widthOf));
  const lineGap = l.stacked ? Math.max(1, l.gap) : 0;
  const unitsH = lines.length * font.h + (lines.length - 1) * lineGap;
  const phFor = (pw: number) => Math.max(1, Math.round(pw * l.cellAspect));
  const margin = 0.94;

  let max = Math.max(1, Math.floor((l.cols * margin) / unitsW));
  while (max > 1 && unitsH * phFor(max) > l.rows * margin) max--;
  const pw = Math.max(1, Math.round(max * l.size));
  const ph = phFor(pw);

  const freeY = Math.max(0, l.rows - Math.round(unitsH * ph));
  let y = Math.round((freeY / 2) * (1 + l.offsetY));
  const items: Placement[] = [];
  for (const line of lines) {
    const freeX = Math.max(0, l.cols - Math.round(widthOf(line) * pw));
    const x0 = Math.round((freeX / 2) * (1 + l.offsetX));
    let ux = 0;
    for (const ch of line) {
      const g = font.glyphs[ch];
      if (!g) continue;
      items.push({ ch, x: x0 + Math.round(ux * pw), y });
      ux += g.w + l.gap;
    }
    y += Math.round((font.h + lineGap) * ph);
  }
  return { pw, ph, items };
}

/** 1 where a character should be lit, 0 where it stays dim. */
export function computeMask(text: string, l: MaskLayout, font: GlyphFont): Uint8Array {
  const mask = new Uint8Array(l.cols * l.rows);
  const { pw, ph, items } = placeGlyphs(text, l, font);
  for (const { ch, x, y } of items) {
    const g = font.glyphs[ch];
    for (let gy = 0; gy < g.h * ph; gy++) {
      const row = y + gy;
      if (row < 0 || row >= l.rows) continue;
      const bits = g.rows[Math.floor(gy / ph)];
      for (let gx = 0; gx < g.w * pw; gx++) {
        const col = x + gx;
        if (col < 0 || col >= l.cols) continue;
        if (bits[Math.floor(gx / pw)] === '#') mask[row * l.cols + col] = 1;
      }
    }
  }
  return mask;
}

/** Repeats the text until it fills the grid. Spaces are dropped when dense, so digits have no holes. */
export function fillText(text: string, count: number, dense: boolean): string[] {
  const src = [...(dense ? text.replace(/\s+/g, '') : text.replace(/\s+/g, ' '))];
  if (!src.length) return new Array(count).fill('0');
  const out = new Array<string>(count);
  for (let i = 0; i < count; i++) out[i] = src[i % src.length];
  return out;
}
