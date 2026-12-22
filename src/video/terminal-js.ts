export const JS_PLAYER = String.raw`#!/usr/bin/env node
/*
 * @TITLE@ as characters, for your terminal. Made with Charlight.
 *
 *     node @BASE@.mjs              play on a loop (Ctrl+C stops it)
 *     node @BASE@.mjs --once       play once
 *     node @BASE@.mjs --no-color   leave the colours to your terminal
 *     node @BASE@.mjs --frame 12   print frame 12 as plain text
 *
 * The picture is @COLS@ characters wide and @ROWS@ tall. A smaller window shows the
 * middle of it: make the window bigger or the text smaller to see it all.
 * Needs Node.js 16 or newer and nothing else. There is no sound.
 */
import { inflateSync } from 'node:zlib';

const COLS = @COLS@, ROWS = @ROWS@;
const FRAMES = @FRAMES@, FPS = @FPS@;
const GLYPHS = Array.from(@GLYPHS@); // every character used; the first is a space
const PALETTE = [@PALETTE@]; // the inks, as [red, green, blue]
const BG = [@BG@];

//DATA//

const RAW = inflateSync(Buffer.from(DATA, 'base64'));
const N = COLS * ROWS;
/** The frame on screen: one number per cell, row by row. */
const chars = new Uint8Array(N), inks = new Uint8Array(N);

/** Moves chars and inks on to frame i. A frame is stored as what changed since the one before, so go in order. */
function step(i) {
  if (i === 0) { chars.fill(0); inks.fill(0); }
  for (let k = 0, a = i * N; k < N; k++) chars[k] ^= RAW[a + k];
  if (PALETTE.length > 1) for (let k = 0, a = (FRAMES + i) * N; k < N; k++) inks[k] ^= RAW[a + k];
}

/** The escape code that sets the ink, or the paper behind it. */
function code(rgb, ground, deep) {
  const kind = ground ? 48 : 38;
  if (deep) return '\x1b[' + kind + ';2;' + rgb.join(';') + 'm';
  // older terminals have 256 colours: a 6x6x6 cube and 24 greys. Take the nearest.
  const steps = [0, 95, 135, 175, 215, 255];
  const near = rgb.map((v) => steps.reduce((best, s, i) => (Math.abs(s - v) < Math.abs(steps[best] - v) ? i : best), 0));
  const level = Math.max(0, Math.min(23, Math.round(((rgb[0] + rgb[1] + rgb[2]) / 3 - 8) / 10)));
  const far = (c) => c.reduce((sum, v, i) => sum + (v - rgb[i]) ** 2, 0);
  const cube = far(near.map((i) => steps[i])) <= far([8 + 10 * level, 8 + 10 * level, 8 + 10 * level]);
  return '\x1b[' + kind + ';5;' + (cube ? 16 + 36 * near[0] + 6 * near[1] + near[2] : 232 + level) + 'm';
}

/** The frame as text, placed in the middle of the window. */
function picture(codes, columns, lines) {
  const wide = Math.min(COLS, columns), tall = Math.min(ROWS, lines);
  const left = (COLS - wide) >> 1, top = (ROWS - tall) >> 1;
  const x = ((columns - wide) >> 1) + 1, y = ((lines - tall) >> 1) + 1;
  let out = '';
  for (let row = 0; row < tall; row++) {
    out += '\x1b[' + (y + row) + ';' + x + 'H';
    let last = -1;
    for (let k = 0, at = (top + row) * COLS + left; k < wide; k++, at++) {
      if (codes.length > 1 && chars[at] && inks[at] !== last) { last = inks[at]; out += codes[last]; }
      out += GLYPHS[chars[at]];
    }
  }
  return out;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function main() {
  const args = process.argv.slice(2), out = process.stdout;
  if (args.includes('--frame')) {
    const want = (parseInt(args[args.indexOf('--frame') + 1], 10) || 0) % FRAMES;
    for (let i = 0; i <= want; i++) step(i);
    for (let row = 0; row < ROWS; row++) console.log(Array.from(chars.subarray(row * COLS, (row + 1) * COLS), (c) => GLYPHS[c]).join('').trimEnd());
    return;
  }
  const colour = !args.includes('--no-color') && !('NO_COLOR' in process.env);
  const deep = ['truecolor', '24bit'].includes(process.env.COLORTERM || '');
  const codes = colour ? PALETTE.map((c) => code(c, false, deep)) : [];
  const paper = colour ? code(BG, true, deep) + (codes.length === 1 ? codes[0] : '') : '';
  const restore = () => out.write('\x1b[0m\x1b[?25h\x1b[?1049l');
  process.on('SIGINT', () => { restore(); process.exit(0); });
  out.write('\x1b[?1049h\x1b[?25l'); // a separate screen, and no cursor
  let size = '';
  for (;;) {
    const start = performance.now();
    for (let i = 0; i < FRAMES; i++) {
      step(i);
      const wait = start + (i * 1000) / FPS - performance.now();
      if (wait < -1000 / FPS && i + 1 < FRAMES) continue; // running late, so skip this frame
      if (wait > 0) await sleep(wait);
      const columns = out.columns || 80, lines = out.rows || 24;
      if (size !== columns + 'x' + lines) { size = columns + 'x' + lines; out.write(paper + '\x1b[2J'); }
      out.write(paper + picture(codes, columns, lines));
    }
    if (args.includes('--once')) break;
    await sleep(Math.max(0, start + (FRAMES * 1000) / FPS - performance.now()));
  }
  restore();
}

main();
`;
