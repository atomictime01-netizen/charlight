import type { FontName } from './engine/glyphs';
import { DEFAULT_CUSTOM } from './engine/glyphs';
import type { Intro } from './engine/effects';
import type { Motion } from './engine/motion';

/** Frame presets. The keys are stored in share links, so never rename one. */
export const FRAMES = [
  ['9:16', 'Short', 1080, 1920], ['9:16-4k', 'Short 4K', 2160, 3840], ['4:5', 'Portrait post', 1080, 1350], ['3:4', 'Tall', 1440, 1920],
  ['1:1', 'Square', 1080, 1080], ['1:1-2k', 'Large square', 2160, 2160],
  ['4:3', 'Classic', 1440, 1080], ['3:2', 'Photo', 1920, 1280],
  ['16:9', 'Full HD', 1920, 1080], ['16:9-2k', 'QHD', 2560, 1440], ['16:9-4k', '4K', 3840, 2160],
  ['21:9', 'Cinema', 2560, 1080], ['21:9-2k', 'Ultrawide', 3440, 1440], ['32:9', 'Super ultrawide', 3840, 1080],
] as const;
export type Aspect = (typeof FRAMES)[number][0] | 'custom';
export const FRAME_MIN = 240, FRAME_MAX = 4096, MAX_COLS = 400;
/** Video needs even sizes. */
export const evenSize = (v: number) => Math.round(Math.min(FRAME_MAX, Math.max(FRAME_MIN, v)) / 2) * 2;
export interface Frame { aspect: Aspect; w: number; h: number }
export function sizeOf(f: Frame): [number, number] {
  const p = FRAMES.find((x) => x[0] === f.aspect);
  return p ? [p[2], p[3]] : [evenSize(f.w), evenSize(f.h)];
}
/** Very tall or wide frames would need millions of characters, so columns are limited to what stays smooth. */
export function fitCols(cols: number, f: Frame, cellAspect: number): number {
  const [W, H] = sizeOf(f);
  return fitColsTo(cols, W, H, cellAspect);
}
export const fitColsTo = (cols: number, W: number, H: number, cellAspect: number) =>
  Math.max(4, Math.min(cols, Math.floor(Math.sqrt((110_000 * W) / (H * cellAspect)))));
/** The Video tab can also take the shape of the video itself, drawn with its long side at Full HD so the characters stay sharp. */
export function videoSize(v: Pick<VideoState, 'aspect' | 'w' | 'h'>, source?: { width: number; height: number } | null): [number, number] {
  if (v.aspect !== 'match') return sizeOf(v as Frame);
  if (!source || !(source.width > 0 && source.height > 0)) return [1920, 1080];
  const k = 1920 / Math.max(source.width, source.height);
  return [evenSize(source.width * k), evenSize(source.height * k)];
}
export const MONO_FONTS = ['JetBrains Mono', 'IBM Plex Mono', 'Space Mono', 'VT323'] as const;
export const SHAPES = ['donut', 'sphere', 'cube', 'knot', 'gem', 'heart', 'star', 'helix', 'mug', 'rocket', 'robot'] as const;
export type Shape = (typeof SHAPES)[number];
export const RAMPS = {
  donut: '.,-~:;=!*#$@',
  fine: ".'`^,:;Il!i~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  digits: '1723456908',
  blocks: '░▒▓█',
  binary: '01',
} as const;

export interface ClockState {
  mode: 'clock' | 'countdown' | 'stopwatch';
  minutes: number; secs: number;
  source: 'site' | 'donut' | 'css' | 'custom' | 'quine';
  text: string; dense: boolean;
  h24: boolean; seconds: boolean; ampm: boolean; blink: boolean;
  aspect: Aspect; w: number; h: number; cols: number; glyph: FontName; custom: string;
  size: number; gap: number; offsetX: number; offsetY: number; stacked: boolean;
  lit: string; lit2: string; dim: string; bg: string; glow: number; backing: number; font: string; bold: boolean;
  clip: number;
}
export interface AnimState {
  source: 'shape' | 'text' | 'file';
  shape: Shape; word: string; depth: number;
  aspect: Aspect; w: number; h: number; cols: number;
  fill: 'ramp' | 'code'; ramp: keyof typeof RAMPS | 'custom'; chars: string;
  codeSource: 'site' | 'donut' | 'css' | 'custom'; code: string;
  motion: Motion; turns: number; duration: number; yaw: number; pitch: number; zoom: number;
  clipIndex: number; clipSpeed: number;
  intro: Intro; introLen: number; outro: boolean;
  color: 'one' | 'gradient' | 'object'; ink: string; ink2: string; bg: string; glow: number;
  light: number; lightY: number; contrast: number; edges: boolean;
  font: string; bold: boolean;
}
/** How a video is drawn. The video itself and the part chosen from it never go into a link. */
export interface VideoState {
  aspect: Aspect | 'match'; w: number; h: number;
  /** when the frame is not the video's shape: fill it and lose the edges, or show it all with space around */
  crop: 'fill' | 'fit';
  cols: number;
  fill: 'ramp' | 'code'; ramp: keyof typeof RAMPS | 'custom'; chars: string;
  codeSource: 'site' | 'donut' | 'css' | 'custom'; code: string;
  color: 'one' | 'gradient' | 'video'; ink: string; ink2: string; bg: string; glow: number;
  contrast: number; invert: boolean; dither: boolean; edges: boolean;
  font: string; bold: boolean;
  /** keep the video's sound in the export */
  sound: boolean;
}
export interface State { tab: 'clock' | 'anim' | 'video'; clock: ClockState; anim: AnimState; video: VideoState }

export const DEFAULTS: State = {
  tab: 'clock',
  clock: {
    mode: 'clock', minutes: 5, secs: 0, source: 'site', text: '', dense: true,
    h24: true, seconds: true, ampm: false, blink: false, aspect: '16:9', w: 1920, h: 1080, cols: 126, glyph: '5x7', custom: DEFAULT_CUSTOM,
    size: 1, gap: 1, offsetX: 0, offsetY: 0, stacked: false,
    lit: '#fff4d6', lit2: '#ffb454', dim: '#3a414d', bg: '#0d0f12', glow: 0.35, backing: 0.22, font: 'JetBrains Mono', bold: true, clip: 10,
  },
  anim: {
    source: 'shape', shape: 'donut', word: 'HELLO', depth: 0.25, aspect: '16:9', w: 1920, h: 1080, cols: 120,
    fill: 'ramp', ramp: 'donut', chars: '.:oO0@', codeSource: 'donut', code: '',
    motion: 'tumble', turns: 1, duration: 8, yaw: 0, pitch: 0, zoom: 1, clipIndex: 0, clipSpeed: 1,
    intro: 'none', introLen: 2, outro: false,
    color: 'one', ink: '#f4f6f8', ink2: '#6ea8ff', bg: '#0d0f12', glow: 0.25,
    light: -25, lightY: 30, contrast: 1, edges: false, font: 'JetBrains Mono', bold: false,
  },
  video: {
    aspect: 'match', w: 1920, h: 1080, crop: 'fill', cols: 160,
    fill: 'ramp', ramp: 'donut', chars: '.:oO0@', codeSource: 'donut', code: '',
    color: 'one', ink: '#f4f6f8', ink2: '#6ea8ff', bg: '#0d0f12', glow: 0.2,
    contrast: 1, invert: false, dither: false, edges: false, font: 'JetBrains Mono', bold: true, sound: true,
  },
};

type Rule = (v: unknown) => boolean;
const num = (a: number, b: number): Rule => (v) => typeof v === 'number' && Number.isFinite(v) && v >= a && v <= b;
const int = (a: number, b: number): Rule => (v) => num(a, b)(v) && Number.isInteger(v);
const one = (...o: readonly unknown[]): Rule => (v) => o.includes(v);
const hex: Rule = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const bool: Rule = (v) => typeof v === 'boolean';
const str = (n: number): Rule => (v) => typeof v === 'string' && v.length <= n;
const aspect = one(...FRAMES.map((f) => f[0]), 'custom');
const side: Rule = (v) => int(FRAME_MIN, FRAME_MAX)(v) && (v as number) % 2 === 0;
const MAX_TEXT = 6000;

const RULES: { clock: Record<keyof ClockState, Rule>; anim: Record<keyof AnimState, Rule>; video: Record<keyof VideoState, Rule> } = {
  clock: {
    mode: one('clock', 'countdown', 'stopwatch'), minutes: int(0, 5999), secs: int(0, 59),
    source: one('site', 'donut', 'css', 'custom', 'quine'), text: str(MAX_TEXT), dense: bool,
    h24: bool, seconds: bool, ampm: bool, blink: bool, aspect, w: side, h: side, cols: int(20, MAX_COLS), glyph: one('3x5', '5x7', 'custom'),
    custom: (v) => typeof v === 'string' && /^[0-9a-f]{90}$/.test(v),
    size: num(0.1, 1), gap: num(0, 4), offsetX: num(-1, 1), offsetY: num(-1, 1), stacked: bool,
    lit: hex, lit2: hex, dim: hex, bg: hex, glow: num(0, 1), backing: num(0, 1), font: one(...MONO_FONTS), bold: bool, clip: int(2, 30),
  },
  anim: {
    source: one('shape', 'text', 'file'), shape: one(...SHAPES), word: str(60), depth: num(0.05, 1), aspect, w: side, h: side, cols: int(20, MAX_COLS),
    fill: one('ramp', 'code'), ramp: one(...Object.keys(RAMPS), 'custom'), chars: str(100),
    codeSource: one('site', 'donut', 'css', 'custom'), code: str(MAX_TEXT),
    motion: one('spin', 'tumble', 'swing', 'bounce', 'float', 'pulse', 'still'), turns: int(1, 6), duration: int(2, 20),
    yaw: num(-180, 180), pitch: num(-90, 90), zoom: num(0.3, 3), clipIndex: int(0, 200), clipSpeed: num(0.25, 4),
    intro: one('none', 'type', 'assemble', 'dissolve', 'rain', 'code'), introLen: num(0.5, 8), outro: bool,
    color: one('one', 'gradient', 'object'), ink: hex, ink2: hex, bg: hex, glow: num(0, 1),
    light: num(-180, 180), lightY: num(-80, 80), contrast: num(0.4, 2.5), edges: bool, font: one(...MONO_FONTS), bold: bool,
  },
  video: {
    aspect: (v) => v === 'match' || aspect(v), w: side, h: side, crop: one('fill', 'fit'), cols: int(20, MAX_COLS),
    fill: one('ramp', 'code'), ramp: one(...Object.keys(RAMPS), 'custom'), chars: str(100),
    codeSource: one('site', 'donut', 'css', 'custom'), code: str(MAX_TEXT),
    color: one('one', 'gradient', 'video'), ink: hex, ink2: hex, bg: hex, glow: num(0, 1),
    contrast: num(0.4, 2.5), invert: bool, dither: bool, edges: bool, font: one(...MONO_FONTS), bold: bool, sound: bool,
  },
};

/** Only differences from the defaults go into the link. */
export function encode(s: State): { hash: string; trimmed: boolean } {
  const out: Record<string, unknown> = { t: s.tab };
  let trimmed = false;
  for (const part of ['clock', 'anim', 'video'] as const) {
    const diff: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s[part])) {
      if (v === (DEFAULTS[part] as unknown as Record<string, unknown>)[k]) continue;
      if (!(RULES[part] as Record<string, Rule>)[k](v)) { trimmed = true; continue; }
      diff[k] = v;
    }
    if (Object.keys(diff).length) out[part] = diff;
  }
  const bytes = new TextEncoder().encode(JSON.stringify(out));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return { hash: btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), trimmed };
}

/** Links come from strangers, so every value is checked and anything odd is ignored. */
export function decode(hash: string): State {
  const s: State = structuredClone(DEFAULTS);
  try {
    const bin = atob(hash.replace(/^#/, '').replace(/-/g, '+').replace(/_/g, '/'));
    const raw = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    if (raw.t === 'anim' || raw.t === 'video') s.tab = raw.t;
    for (const part of ['clock', 'anim', 'video'] as const) {
      const src = raw[part];
      if (!src || typeof src !== 'object') continue;
      for (const [k, rule] of Object.entries(RULES[part])) {
        if (Object.hasOwn(src, k) && (rule as Rule)(src[k])) (s[part] as unknown as Record<string, unknown>)[k] = src[k];
      }
    }
    if (s.anim.source === 'file') s.anim.source = 'shape'; // files never travel in a link
  } catch { /* not one of our links */ }
  return s;
}
