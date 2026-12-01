import type { Grid } from './grid';

const advance = new Map<string, number>();
/** Character width as a share of font size. Assumes 0.6 until the font has loaded. */
export function charAspect(font: string): number {
  const hit = advance.get(font);
  if (hit) return hit;
  if (!document.fonts.check(`16px "${font}"`)) return 0.6;
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `100px "${font}", monospace`;
  const a = ctx.measureText('M').width / 100;
  const safe = a > 0.2 && a < 1.2 ? a : 0.6;
  advance.set(font, safe);
  return safe;
}

export interface PaintOptions { bg: string; glow: number; font: string; weight: number }
const mk = () => document.createElement('canvas');

/** Draws a Grid. Glyphs are stamped from an atlas in white, then tinted by a tiny colour image in one draw. */
export class Painter {
  private atlas = mk();
  private slots = new Map<number, number>();
  private atlasKey = '';
  private layer = mk();
  private tint = mk();
  private blur = mk();
  private back = mk();
  private sw = 0; private sh = 0; private pad = 0; private ch = 0;
  private readonly per = 16;
  private fontCss = '';

  paint(target: HTMLCanvasElement, g: Grid, o: PaintOptions) {
    const W = target.width, H = target.height;
    const ctx = target.getContext('2d')!;
    const asp = charAspect(o.font);
    const cw = Math.min(W / g.cols, (H / g.rows) * asp);
    const ch = cw / asp;
    const ox = (W - cw * g.cols) / 2, oy = (H - ch * g.rows) / 2;
    this.prepare(cw, ch, o);

    const L = this.layer;
    if (L.width !== W || L.height !== H) { L.width = W; L.height = H; }
    const lx = L.getContext('2d')!;
    lx.globalCompositeOperation = 'source-over';
    lx.clearRect(0, 0, W, H);
    for (let r = 0, i = 0; r < g.rows; r++) {
      const y = Math.round(oy + r * ch) - this.pad;
      for (let c = 0; c < g.cols; c++, i++) {
        const cp = g.cp[i];
        if (cp <= 32 || g.rgba[i * 4 + 3] === 0) continue;
        const s = this.slot(cp);
        lx.drawImage(this.atlas, (s % this.per) * this.sw, ((s / this.per) | 0) * this.sh, this.sw, this.sh,
          Math.round(ox + c * cw) - this.pad, y, this.sw, this.sh);
      }
    }
    const T = this.tint;
    if (T.width !== g.cols || T.height !== g.rows) { T.width = g.cols; T.height = g.rows; }
    T.getContext('2d')!.putImageData(new ImageData(g.rgba as Uint8ClampedArray<ArrayBuffer>, g.cols, g.rows), 0, 0);
    lx.globalCompositeOperation = 'source-in';
    lx.imageSmoothingEnabled = false;
    lx.drawImage(T, ox, oy, cw * g.cols, ch * g.rows);

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = o.bg;
    ctx.fillRect(0, 0, W, H);
    if (g.back) {
      const k = this.back;
      if (k.width !== g.cols || k.height !== g.rows) { k.width = g.cols; k.height = g.rows; }
      k.getContext('2d')!.putImageData(new ImageData(g.back as Uint8ClampedArray<ArrayBuffer>, g.cols, g.rows), 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(k, ox, oy, cw * g.cols, ch * g.rows);
    }
    if (o.glow > 0) {
      // shrink and stretch back: a blur that works in every browser
      const B = this.blur;
      const bw = Math.max(8, Math.round(W / 14)), bh = Math.max(8, Math.round(H / 14));
      if (B.width !== bw || B.height !== bh) { B.width = bw; B.height = bh; }
      const bx = B.getContext('2d')!;
      bx.clearRect(0, 0, bw, bh);
      bx.imageSmoothingQuality = 'high';
      bx.drawImage(L, 0, 0, bw, bh);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, o.glow);
      ctx.drawImage(B, 0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
    ctx.drawImage(L, 0, 0);
  }

  private prepare(cw: number, ch: number, o: PaintOptions) {
    const ready = document.fonts.check(`16px "${o.font}"`);
    const key = `${cw.toFixed(3)}|${ch.toFixed(3)}|${o.font}|${o.weight}|${ready}`;
    if (key === this.atlasKey) return;
    this.atlasKey = key;
    this.slots.clear();
    this.pad = Math.ceil(cw * 0.15);
    this.sw = Math.ceil(cw) + this.pad * 2;
    this.sh = Math.ceil(ch) + this.pad * 2;
    this.ch = ch;
    this.fontCss = `${o.weight} ${ch}px "${o.font}", monospace`;
    this.atlas.width = this.sw * this.per;
    this.atlas.height = this.sh * 8;
  }

  private slot(cp: number): number {
    const known = this.slots.get(cp);
    if (known !== undefined) return known;
    const s = this.slots.size;
    const row = (s / this.per) | 0;
    if ((row + 1) * this.sh > this.atlas.height) {
      const keep = mk();
      keep.width = this.atlas.width; keep.height = this.atlas.height;
      keep.getContext('2d')!.drawImage(this.atlas, 0, 0);
      this.atlas.height = keep.height * 2;
      this.atlas.getContext('2d')!.drawImage(keep, 0, 0);
    }
    const a = this.atlas.getContext('2d')!;
    const x = (s % this.per) * this.sw, y = row * this.sh;
    a.save();
    a.beginPath(); a.rect(x, y, this.sw, this.sh); a.clip();
    a.font = this.fontCss;
    a.fillStyle = '#fff';
    a.textAlign = 'center';
    a.textBaseline = 'middle';
    a.fillText(String.fromCodePoint(cp), x + this.sw / 2, y + this.pad + this.ch * 0.53);
    a.restore();
    this.slots.set(cp, s);
    return s;
  }
}

/** Orders characters from faint to heavy by the ink they actually put down. */
export function sortByInk(chars: string, font: string): string {
  const c = mk(); c.width = c.height = 32;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.font = `24px "${font}", monospace`; x.textAlign = 'center'; x.textBaseline = 'middle';
  const ink = (ch: string) => {
    x.clearRect(0, 0, 32, 32);
    x.fillText(ch, 16, 16);
    const d = x.getImageData(0, 0, 32, 32).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) n += d[i];
    return n;
  };
  return [...new Set([...chars])].filter((ch) => ch.trim()).map((ch) => [ch, ink(ch)] as const)
    .sort((a, b) => a[1] - b[1]).map((e) => e[0]).join('');
}
