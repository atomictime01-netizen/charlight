import type { Grid } from '../engine/grid';
import { JS_PLAYER } from './terminal-js';
import { PY_PLAYER } from './terminal-py';
import type { RGB } from './types';

export type TerminalLang = 'python' | 'javascript';
/** More inks than this would put a colour change before nearly every character. */
const INKS = 64;

export interface TerminalClip {
  cols: number; rows: number; frames: number; fps: number;
  /** every character used, as one string each; the first is a space */
  glyphs: string[];
  palette: RGB[]; bg: RGB;
  /** frames as differences from the one before, compressed, as base64 */
  data: string;
}

/** Characters two cells wide, or that take no cell at all, would push a terminal row out of line. */
const fits = (cp: number) => (cp < 0x300 && cp !== 0xad) || (cp >= 0x370 && cp < 0x1100 && !(cp >= 0x483 && cp <= 0x489) && !(cp >= 0x591 && cp <= 0x7ff)) || (cp >= 0x2010 && cp <= 0x2027) || (cp >= 0x2190 && cp <= 0x259f);

/** Collects the frames of a clip and turns them into what the terminal players read. */
export class TerminalPacker {
  private chars: Uint8Array[] = [];
  /** colour of each cell as five bits a channel, or 0xffff where there is no character */
  private tints: Uint16Array[] = [];
  private ids = new Map<number, number>([[32, 0]]);
  private glyphs = [' '];

  constructor(private cols: number, private rows: number, private fps: number, private colour: boolean, private ink: RGB, private bg: RGB) {}

  private id(cp: number): number {
    if (cp <= 32 || cp === 0xa0) return 0;
    if (!fits(cp)) cp = 35;
    let id = this.ids.get(cp);
    if (id !== undefined) return id;
    // one byte a cell leaves room for 255 characters; the rest become #
    if (this.glyphs.length >= (cp === 35 ? 256 : 255)) return this.id(35);
    id = this.glyphs.length;
    this.glyphs.push(String.fromCodePoint(cp));
    this.ids.set(cp, id);
    return id;
  }

  add(g: Grid) {
    const n = this.cols * this.rows;
    if (g.cols !== this.cols || g.rows !== this.rows) throw new Error('A frame came in the wrong size.');
    const chars = new Uint8Array(n), tints = this.colour ? new Uint16Array(n) : null;
    for (let i = 0; i < n; i++) {
      const id = chars[i] = g.rgba[i * 4 + 3] ? this.id(g.cp[i]) : 0;
      if (tints) tints[i] = id ? ((g.rgba[i * 4] >> 3) << 10) | ((g.rgba[i * 4 + 1] >> 3) << 5) | (g.rgba[i * 4 + 2] >> 3) : 0xffff;
    }
    this.chars.push(chars);
    if (tints) this.tints.push(tints);
  }

  async finish(): Promise<TerminalClip> {
    const { cols, rows, fps } = this, n = cols * rows, frames = this.chars.length;
    if (!frames) throw new Error('There were no frames to save.');
    const { palette, index } = this.colour ? pickInks(this.tints, INKS) : { palette: [this.ink], index: null };
    const many = palette.length > 1 && index;
    const raw = new Uint8Array(n * frames * (many ? 2 : 1));
    for (let f = 0; f < frames; f++) {
      const now = this.chars[f], was = f ? this.chars[f - 1] : null;
      for (let i = 0, o = f * n; i < n; i++) raw[o + i] = was ? now[i] ^ was[i] : now[i];
    }
    if (many) {
      // an empty cell keeps the ink it had, so that it costs nothing to store
      const now = new Uint8Array(n), was = new Uint8Array(n);
      for (let f = 0; f < frames; f++) {
        const t = this.tints[f];
        for (let i = 0, o = (frames + f) * n; i < n; i++) {
          if (t[i] !== 0xffff) now[i] = index[t[i]];
          raw[o + i] = now[i] ^ was[i];
        }
        was.set(now);
      }
    }
    const z = new Uint8Array(await new Response(new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
    let bin = '';
    for (let i = 0; i < z.length; i += 8192) bin += String.fromCharCode(...z.subarray(i, i + 8192));
    return { cols, rows, frames, fps, glyphs: this.glyphs, palette: palette.length ? palette : [this.ink], bg: this.bg, data: btoa(bin) };
  }
}

/** Chooses up to `most` inks that cover the colours used, and says which one stands for each colour. */
export function pickInks(tints: Uint16Array[], most: number): { palette: RGB[]; index: Uint8Array } {
  const count = new Uint32Array(32768);
  for (const t of tints) for (let i = 0; i < t.length; i++) if (t[i] !== 0xffff) count[t[i]]++;
  const all: number[] = [];
  for (let c = 0; c < 32768; c++) if (count[c]) all.push(c);
  const part = (c: number, ch: number) => (c >> (10 - 5 * ch)) & 31;
  type Box = { list: number[]; ch: number; span: number; weight: number };
  const box = (list: number[]): Box => {
    let ch = 0, span = -1, weight = 0;
    for (let k = 0; k < 3; k++) {
      let lo = 31, hi = 0;
      for (const c of list) { const v = part(c, k); if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi - lo > span) { span = hi - lo; ch = k; }
    }
    for (const c of list) weight += count[c];
    return { list, ch, span, weight };
  };
  // median cut: keep halving the group of colours that is both wide and common
  const boxes = all.length ? [box(all)] : [];
  while (boxes.length < most) {
    let pick = -1, score = 0;
    boxes.forEach((b, i) => { const s = b.span * Math.sqrt(b.weight); if (b.list.length > 1 && s > score) { score = s; pick = i; } });
    if (pick < 0) break;
    const b = boxes[pick], list = b.list.sort((x, y) => part(x, b.ch) - part(y, b.ch));
    let cut = 1, run = 0;
    for (let i = 0; i < list.length - 1; i++) { run += count[list[i]]; cut = i + 1; if (run >= b.weight / 2) break; }
    boxes.splice(pick, 1, box(list.slice(0, cut)), box(list.slice(cut)));
  }
  const index = new Uint8Array(32768);
  const palette = boxes.map((b, i): RGB => {
    const sum = [0, 0, 0];
    for (const c of b.list) { index[c] = i; for (let k = 0; k < 3; k++) { const v = part(c, k); sum[k] += ((v << 3) | (v >> 2)) * count[c]; } }
    return [Math.round(sum[0] / b.weight), Math.round(sum[1] / b.weight), Math.round(sum[2] / b.weight)];
  });
  return { palette, index };
}

const quoted = (s: string, esc: (cp: number) => string) =>
  `"${[...s].map((ch) => { const c = ch.codePointAt(0)!; return ch === '\\' || ch === '"' ? '\\' + ch : c > 31 && c < 127 ? ch : esc(c); }).join('')}"`;
const slug = (s: string) => s.replace(/\.[a-z0-9]{2,5}$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'video';

/** A single file that plays the clip in a terminal. */
export function terminalProgram(lang: TerminalLang, clip: TerminalClip, title: string): { name: string; text: string; run: string } {
  const py = lang === 'python', base = `${slug(title)}_terminal`;
  const vals: Record<string, string> = {
    TITLE: title.replace(/[^\x20-\x7e]/g, '').replace(/[*/\\"]/g, '').trim() || 'A video', BASE: base,
    COLS: String(clip.cols), ROWS: String(clip.rows), FRAMES: String(clip.frames), FPS: String(clip.fps),
    GLYPHS: quoted(clip.glyphs.join(''), (c) => (py ? `\\U${c.toString(16).padStart(8, '0')}` : `\\u{${c.toString(16)}}`)),
    PALETTE: clip.palette.map((c) => (py ? `(${c.join(', ')})` : `[${c.join(', ')}]`)).join(', '),
    BG: clip.bg.join(', '),
  };
  const lines = clip.data.replace(/.{1,100}/g, '$&\n');
  const data = py ? `DATA = """\n${lines}"""\n` : `const DATA = \`\n${lines}\`;\n`;
  const text = (py ? PY_PLAYER : JS_PLAYER).replace(/@([A-Z]+)@/g, (m, k: string) => vals[k] ?? m).replace('//DATA//\n', () => data);
  return py ? { name: `${base}.py`, text, run: `python3 ${base}.py` } : { name: `${base}.mjs`, text, run: `node ${base}.mjs` };
}
