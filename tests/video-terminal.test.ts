import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { makeGrid, setCell, type Grid } from '../src/engine/grid';
import { pickInks, terminalProgram, TerminalPacker } from '../src/video/terminal';

const COLS = 12, ROWS = 5, FRAMES = 7;
const RAMP = [...' .:-=+*#%@"\\░█'];
const INKS: [number, number, number][] = [[255, 0, 0], [0, 255, 0], [40, 80, 255], [250, 250, 250]];

/** A moving pattern that uses every character, a quote, a backslash and four far-apart colours. */
function frame(f: number): Grid {
  const g = makeGrid(COLS, ROWS);
  for (let i = 0; i < COLS * ROWS; i++) {
    const ch = RAMP[(i * 7 + f * 3) % RAMP.length], [r, gr, b] = INKS[(i + f) % INKS.length];
    if (ch !== ' ') setCell(g, i, ch.codePointAt(0)!, r, gr, b);
  }
  return g;
}
const text = (g: Grid) => Array.from({ length: g.rows }, (_, r) =>
  Array.from({ length: g.cols }, (_, c) => (g.cp[r * g.cols + c] ? String.fromCodePoint(g.cp[r * g.cols + c]) : ' ')).join('').trimEnd()).join('\n');

async function build(colour: boolean) {
  const p = new TerminalPacker(COLS, ROWS, 10, colour, [200, 210, 220], [10, 12, 14]);
  for (let f = 0; f < FRAMES; f++) p.add(frame(f));
  return p.finish();
}
const dir = mkdtempSync(join(tmpdir(), 'charlight-terminal-'));
const run = (cmd: string, file: string, args: string[], env: Record<string, string> = {}) =>
  execFileSync(cmd, [file, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: undefined, ...env } as NodeJS.ProcessEnv });

const has = (cmd: string) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

describe('terminal programs', () => {
  for (const [lang, cmd] of [['python', 'python3'], ['javascript', 'node']] as const) {
    const it = has(cmd) ? test : test.skip;
    it(`${lang}: prints every frame exactly`, async () => {
      const prog = terminalProgram(lang, await build(true), 'My "clip" \\ one.mp4');
      const file = join(dir, prog.name);
      writeFileSync(file, prog.text);
      expect(prog.name).toBe(lang === 'python' ? 'my_clip_one_terminal.py' : 'my_clip_one_terminal.mjs');
      for (const f of [0, 1, 4, FRAMES - 1]) expect(run(cmd, file, ['--frame', String(f)]).replace(/\n$/, '')).toBe(text(frame(f)));
    });

    it(`${lang}: plays once, in colour, and gives the terminal back`, async () => {
      const prog = terminalProgram(lang, await build(true), 'clip');
      const file = join(dir, `colour_${prog.name}`);
      writeFileSync(file, prog.text);
      const out = run(cmd, file, ['--once'], { COLORTERM: 'truecolor' });
      expect(out.startsWith('\x1b[?1049h\x1b[?25l')).toBe(true);
      expect(out.endsWith('\x1b[0m\x1b[?25h\x1b[?1049l')).toBe(true);
      for (const [r, g, b] of INKS) expect(out).toContain(`\x1b[38;2;${r >> 3 << 3 | r >> 5};${g >> 3 << 3 | g >> 5};${b >> 3 << 3 | b >> 5}m`);
      expect(out).toContain('\x1b[48;2;10;12;14m');
      // strip the escape codes and the last frame drawn is the last frame of the clip
      // with no window to measure, the players assume 80 by 24 and put the picture in the middle
      const first = `\x1b[${((24 - ROWS) >> 1) + 1};${((80 - COLS) >> 1) + 1}H`;
      expect(out).toContain(first);
      const last = out.slice(out.lastIndexOf(first)).replace(/\x1b\[\d+;\d+H/g, '\n').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');
      expect(last.split('\n').slice(1).map((l) => l.trimEnd()).join('\n')).toBe(text(frame(FRAMES - 1)));
      // older terminals get the 256-colour codes instead
      const plain = run(cmd, file, ['--once'], { COLORTERM: '' });
      expect(plain).toContain('\x1b[38;5;196m');
      expect(plain).not.toContain('38;2;');
      expect(run(cmd, file, ['--once', '--no-color'])).not.toMatch(/\x1b\[[34]8/);
    });

    it(`${lang}: one ink needs no colour data`, async () => {
      const clip = await build(false), prog = terminalProgram(lang, clip, 'clip');
      const file = join(dir, `one_${prog.name}`);
      writeFileSync(file, prog.text);
      expect(clip.palette).toEqual([[200, 210, 220]]);
      const out = run(cmd, file, ['--once'], { COLORTERM: 'truecolor' });
      expect(out.match(/\x1b\[38;2;/g)!.length).toBeLessThanOrEqual(FRAMES + 1);
      expect(run(cmd, file, ['--frame', '3']).replace(/\n$/, '')).toBe(text(frame(3)));
    });
  }

  test('turns characters a terminal cannot line up into #, and keeps at most 256', async () => {
    const p = new TerminalPacker(300, 1, 10, false, [255, 255, 255], [0, 0, 0]);
    const g = makeGrid(300, 1);
    for (let i = 0; i < 300; i++) setCell(g, i, i < 4 ? [0x4e2d, 0x1f600, 0x301, 0x200b][i] : 0x400 + i, 255, 255, 255);
    p.add(g);
    const clip = await p.finish();
    expect(clip.glyphs.length).toBeLessThanOrEqual(256);
    expect(clip.glyphs.slice(0, 2)).toEqual([' ', '#']);
    expect(clip.glyphs.every((ch) => [...ch].length === 1)).toBe(true);
  });

  test('picks inks close to the colours used', () => {
    const t = new Uint16Array(4000);
    for (let i = 0; i < t.length; i++) t[i] = i % 5 === 0 ? 0xffff : ((i % 32) << 10) | (((i * 7) % 32) << 5) | ((i * 13) % 32);
    const { palette, index } = pickInks([t], 64);
    expect(palette.length).toBeLessThanOrEqual(64);
    let worst = 0;
    for (const c of t) if (c !== 0xffff) {
      const want = [(c >> 10) & 31, (c >> 5) & 31, c & 31].map((v) => (v << 3) | (v >> 2)), got = palette[index[c]];
      worst = Math.max(worst, ...want.map((v, k) => Math.abs(v - got[k])));
    }
    expect(worst).toBeLessThan(80);
    expect(pickInks([new Uint16Array(10).fill(0xffff)], 64).palette).toEqual([]);
  });
});
