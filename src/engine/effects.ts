import { hash, makeGrid, setCell, type Grid } from './grid';

export type Intro = 'none' | 'type' | 'assemble' | 'dissolve' | 'rain' | 'code';
type Rgb = [number, number, number];
const ease = (p: number) => 1 - Math.pow(1 - p, 3);
const copy = (src: Grid, i: number, dst: Grid, k: number) => {
  dst.cp[k] = src.cp[i];
  for (let c = 0; c < 4; c++) dst.rgba[k * 4 + c] = src.rgba[i * 4 + c];
};

/** p runs 0 (hidden) to 1 (complete). Deterministic, so preview and export match. */
export function applyIntro(g: Grid, kind: Intro, p: number, code: string[], ink: Rgb): Grid {
  if (kind === 'none' || p >= 1) return g;
  const out = makeGrid(g.cols, g.rows);
  const n = g.cp.length;
  if (kind === 'code') return terminal(out, p, code, ink);
  if (kind === 'type') {
    const upto = Math.floor(p * n);
    for (let i = 0; i < upto; i++) copy(g, i, out, i);
    if (upto < n) setCell(out, upto, 0x2588, ...ink);
  } else if (kind === 'dissolve') {
    for (let i = 0; i < n; i++) if (hash(i) < p) copy(g, i, out, i);
  } else if (kind === 'assemble') {
    const q = 1 - ease(p);
    for (let i = 0; i < n; i++) {
      if (!g.cp[i]) continue;
      const c = i % g.cols, r = (i / g.cols) | 0;
      const ang = hash(i, 1) * Math.PI * 2, d = (0.4 + hash(i, 2)) * q;
      const nc = Math.round(c + Math.cos(ang) * d * g.cols * 0.7);
      const nr = Math.round(r + Math.sin(ang) * d * g.rows * 0.7);
      if (nc >= 0 && nc < g.cols && nr >= 0 && nr < g.rows) copy(g, i, out, nr * g.cols + nc);
    }
  } else if (kind === 'rain') {
    for (let c = 0; c < g.cols; c++) {
      const head = Math.floor((p * 1.7 - hash(c) * 0.7) * g.rows);
      for (let r = 0; r < g.rows; r++) {
        const i = r * g.cols + c;
        if (r < head) copy(g, i, out, i);
        else if (r === head) setCell(out, i, 33 + Math.floor(hash(i, 3) * 93), ...ink);
      }
    }
  }
  return out;
}

/** Types the source, compiles it, runs it, then hands over to the object. */
function terminal(out: Grid, p: number, code: string[], ink: Rgb): Grid {
  const { cols, rows } = out;
  const padX = Math.max(1, Math.round(cols * 0.05)), padY = Math.max(1, Math.round(rows * 0.06));
  const w = cols - padX * 2, h = rows - padY * 2;
  const wrap = (lines: string[]) => lines.flatMap((l) => {
    const parts: string[] = [];
    let s = l.replace(/\t/g, '  ');
    do { parts.push(s.slice(0, w)); s = s.slice(w); } while (s);
    return parts;
  });
  const sub = (a: number, b: number) => Math.min(1, Math.max(0, (p - a) / (b - a)));
  let text: string;
  if (p < 0.66) {
    const all = wrap(code).join('\n');
    text = all.slice(0, Math.floor(all.length * sub(0, 0.64)));
  } else {
    const c1 = 'gcc shape.c -o shape', c2 = './shape';
    text = '$ ' + c1.slice(0, Math.ceil(c1.length * sub(0.68, 0.82)));
    if (p >= 0.85) text += '\n$ ' + c2.slice(0, Math.ceil(c2.length * sub(0.87, 0.95)));
  }
  const shown = text.split('\n').slice(-h);
  shown.forEach((line, r) => {
    const faint = /^\s*(\/\/|#|\/\*)/.test(line);
    for (let c = 0; c < Math.min(line.length, w); c++) {
      if (line[c] === ' ') continue;
      setCell(out, (r + padY) * cols + c + padX, line.codePointAt(c)!, ...ink, faint ? 120 : 225);
    }
  });
  const last = shown[shown.length - 1] ?? '';
  const cc = Math.min(last.length, w - 1) + padX, cr = Math.max(0, shown.length - 1) + padY;
  if (cr < rows) setCell(out, cr * cols + cc, 0x2588, ...ink);
  return out;
}
