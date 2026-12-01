import { hexToRgb } from '../engine/grid';
import { sizeOf, type AnimState } from '../state';
import { POS_SCALE, type Baked } from '../three/bake';
import { C_SOURCE } from './c';
import { JS_SOURCE } from './js';
import { PY_SOURCE } from './python';

export type Lang = 'python' | 'javascript' | 'c';
export const LANGS: readonly (readonly [Lang, string])[] = [['python', 'Python'], ['javascript', 'JavaScript'], ['c', 'C']];
export interface CodeFile {
  name: string;
  /** program text, then the object's data, then the line that starts it */
  head: string;
  data: string;
  tail: string;
  run: string;
}

export interface Scene { baked: Baked; a: AnimState; range: [number, number]; ramp: string[]; code: string; title: string }

const ascii = (s: string, esc: (cp: number) => string) =>
  [...s].map((ch) => { const c = ch.codePointAt(0)!; return c > 31 && c < 127 ? ch : esc(c); }).join('');
const pyStr = (s: string) => `"${ascii(s.replace(/\\/g, '\\\\').replace(/"/g, '\\"'), (c) => `\\U${c.toString(16).padStart(8, '0')}`)}"`;
const jsStr = (s: string) => `"${ascii(s.replace(/\\/g, '\\\\').replace(/"/g, '\\"'), (c) => `\\u{${c.toString(16)}}`)}"`;
const cStr = (s: string) => {
  let out = '';
  for (const b of new TextEncoder().encode(s)) out += b === 34 || b === 92 || b === 63 ? '\\' + String.fromCharCode(b) : b > 31 && b < 127 ? String.fromCharCode(b) : '\\' + b.toString(8).padStart(3, '0');
  return `"${out}"`;
};
/** Wide characters would push a terminal row out of line. */
const narrow = (s: string) => [...s].filter((ch) => ch.codePointAt(0)! < 0x1100 || (ch >= '─' && ch <= '▟')).join('');

const slug = (s: string) => s.replace(/\.[a-z0-9]{2,5}$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'object';
const num = (v: number) => String(Math.round(v * 10000) / 10000);

async function pack(b: Baked): Promise<{ text: string; bytes: number }> {
  const parts = [new Uint8Array(b.pos.buffer, b.pos.byteOffset, b.pos.byteLength), new Uint8Array(b.tris.buffer, b.tris.byteOffset, b.tris.byteLength)];
  if (b.faceColor) parts.push(b.faceColor);
  if (b.uv) parts.push(new Uint8Array(b.uv.buffer, b.uv.byteOffset, b.uv.byteLength));
  if (b.tex) parts.push(b.tex.data);
  const z = new Uint8Array(await new Response(new Blob(parts as BlobPart[]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  let bin = '';
  for (let i = 0; i < z.length; i += 8192) bin += String.fromCharCode(...z.subarray(i, i + 8192));
  const b64 = btoa(bin);
  return { text: b64.replace(/.{1,100}/g, '$&\n'), bytes: z.length };
}
const list = (d: ArrayLike<number>) => {
  const lines: string[] = [];
  for (let i = 0; i < d.length; i += 24) lines.push(Array.prototype.slice.call(d, i, i + 24).join(','));
  return lines.join(',\n');
};

/** Fills @NAME@ slots in a program. */
const fill = (src: string, vals: Record<string, string>) =>
  src.replace(/@([A-Z0-9_]+)@/g, (m, k: string) => vals[k] ?? m)
    // settings end up different widths, so tidy the gap before each note
    .replace(/^((?:const |static |#define )?[A-Z_]+\b.*?\S) {2,}((?:#|\/\/|\/\*) )/gm, '$1  $2');

export async function makeCode(lang: Lang, s: Scene): Promise<CodeFile> {
  const { a, baked: b } = s;
  const [W, H] = sizeOf(a);
  const base = slug(s.title);
  const ramp = s.ramp.filter((c) => narrow(c));
  if (!ramp.length) ramp.push('#');
  const code = a.fill === 'code' ? narrow(s.code.replace(/\s+/g, '')).slice(0, 6000) || '0' : '';
  const str = lang === 'python' ? pyStr : lang === 'javascript' ? jsStr : cStr;
  const rgb = (h: string) => hexToRgb(h).join(', ');
  const soft = a.fill === 'ramp' && (a.ramp === 'binary' || a.ramp === 'digits');
  // a long string in C has to be cut into pieces for some compilers
  const codeText = lang === 'c' ? (code.match(/.{1,90}/gsu) ?? ['']).map(cStr).join('\n    ') : str(code);
  const vals: Record<string, string> = {
    TITLE: s.title.replace(/[^\x20-\x7e]/g, '').replace(/[*/\\]/g, '') || 'object', BASE: base,
    COLS: String(Math.min(240, a.cols)), ASPECT: num(W / H), MOTION: a.motion, TURNS: String(a.turns), LOOP: num(a.duration),
    YAW: num(a.yaw), PITCH: num(a.pitch), ZOOM: num(a.zoom), LIGHT: num(a.light), LIGHTY: num(a.lightY), CONTRAST: num(a.contrast),
    RAMP: lang === 'c' ? ramp.map(cStr).join(', ') : str(ramp.join('')), RAMPN: String(ramp.length), CODE: codeText,
    CODELEN: String([...code].length), COLOR: a.color, INK: rgb(a.ink), SHADE: rgb(a.ink2), BG: rgb(a.bg),
    SOFT: lang === 'python' ? (soft ? 'True' : 'False') : lang === 'c' ? (soft ? '1' : '0') : String(soft),
    LO: num(s.range[0]), HI: num(s.range[1]), VERTS: String(b.verts), TRIS: String(b.tris.length / 3), FRAMES: String(b.frames),
    POSE: String(b.frames > 1 ? Math.max(1, Math.round((a.duration / b.clipSeconds) * a.clipSpeed)) : 1), SCALE: String(POS_SCALE),
    REACH: num(b.reach), TALL: num(b.tall), FACE: b.faceColor ? '1' : '0', FLAT: b.flatColor.join(', '),
    UV: b.uv ? '1' : '0', TEXW: String(b.tex?.w ?? 0), TEXH: String(b.tex?.h ?? 0), TEXN: String(b.tex?.frames ?? 0), TEXC: String(b.tex?.channels ?? 1),
    TEXLOOPS: String(b.tex && b.tex.frames > 1 ? Math.max(1, Math.round(a.duration / (b.tex.seconds || a.duration))) : 1),
  };
  if (lang === 'c') {
    const arr = (type: string, name: string, d: ArrayLike<number> | null) => `static const ${type} ${name}[] = {\n${d && d.length ? list(d) : '0'}};\n`;
    const data = arr('short', 'POS', b.pos) + arr('unsigned short', 'TRI', b.tris) + arr('unsigned char', 'FACE', b.faceColor) + arr('unsigned short', 'UV', b.uv) + arr('unsigned char', 'TEX', b.tex?.data ?? null);
    const [head, tail] = fill(C_SOURCE, vals).split('//DATA//\n');
    return { name: `${base}.c`, head, data, tail, run: /win/i.test(globalThis.navigator?.platform ?? '') ? `cl /O2 ${base}.c && ${base}` : `gcc ${base}.c -o ${base} -lm && ./${base}` };
  }
  const { text } = await pack(b);
  const [head, tail] = fill(lang === 'python' ? PY_SOURCE : JS_SOURCE, vals).split('//DATA//\n');
  return lang === 'python'
    ? { name: `${base}.py`, head, data: `DATA = """\n${text}"""\n`, tail, run: `python ${base}.py` }
    : { name: `${base}.mjs`, head, data: `const DATA = \`\n${text}\`;\n`, tail, run: `node ${base}.mjs` };
}
