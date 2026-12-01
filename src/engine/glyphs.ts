export interface Glyph { w: number; h: number; rows: string[] }
export interface GlyphFont { h: number; glyphs: Record<string, Glyph> }

const parse = (src: Record<string, string>): GlyphFont => {
  const glyphs: Record<string, Glyph> = {};
  for (const [ch, s] of Object.entries(src)) {
    const rows = s.split('/');
    glyphs[ch] = { w: rows[0].length, h: rows.length, rows };
  }
  const h = glyphs['0'].h;
  glyphs[' '] = { w: 1, h, rows: new Array(h).fill('.') };
  return { h, glyphs };
};

export const FONT_3x5 = parse({
  '0': '###/#.#/#.#/#.#/###', '1': '.#./##./.#./.#./###', '2': '###/..#/###/#../###',
  '3': '###/..#/###/..#/###', '4': '#.#/#.#/###/..#/..#', '5': '###/#../###/..#/###',
  '6': '###/#../###/#.#/###', '7': '###/..#/..#/..#/..#', '8': '###/#.#/###/#.#/###',
  '9': '###/#.#/###/..#/###', ':': './#/./#/.', A: '###/#.#/###/#.#/#.#', P: '###/#.#/###/#../#..',
  M: '#.#/###/###/#.#/#.#',
});

export const FONT_5x7 = parse({
  '0': '.###./#...#/#..##/#.#.#/##..#/#...#/.###.', '1': '..#../.##../..#../..#../..#../..#../.###.',
  '2': '.###./#...#/....#/...#./..#../.#.../#####', '3': '#####/...#./..#../...#./....#/#...#/.###.',
  '4': '...#./..##./.#.#./#..#./#####/...#./...#.', '5': '#####/#..../####./....#/....#/#...#/.###.',
  '6': '..##./.#.../#..../####./#...#/#...#/.###.', '7': '#####/....#/...#./..#../.#.../.#.../.#...',
  '8': '.###./#...#/#...#/.###./#...#/#...#/.###.', '9': '.###./#...#/#...#/.####/....#/...#./.##..',
  ':': '././#/./#/./.', A: '.###./#...#/#...#/#####/#...#/#...#/#...#', P: '####./#...#/#...#/####./#..../#..../#....',
  M: '#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#',
});

/** Custom fonts are ten 5x7 digits, packed as 9 hex chars (35 bits) each. */
export const packDigit = (rows: string[]): string => {
  let n = 0n;
  for (const r of rows) for (const c of r) n = (n << 1n) | (c === '#' ? 1n : 0n);
  return n.toString(16).padStart(9, '0');
};
export const unpackDigit = (hex: string): string[] => {
  const bits = BigInt('0x' + hex).toString(2).padStart(35, '0').slice(-35);
  return Array.from({ length: 7 }, (_, r) => bits.slice(r * 5, r * 5 + 5).replace(/1/g, '#').replace(/0/g, '.'));
};
export const DEFAULT_CUSTOM = Array.from({ length: 10 }, (_, d) => packDigit(FONT_5x7.glyphs[String(d)].rows)).join('');
export const customFont = (packed: string): GlyphFont => {
  const p = /^[0-9a-f]{90}$/.test(packed) ? packed : DEFAULT_CUSTOM;
  const glyphs = { ...FONT_5x7.glyphs };
  for (let d = 0; d < 10; d++) glyphs[String(d)] = { w: 5, h: 7, rows: unpackDigit(p.slice(d * 9, d * 9 + 9)) };
  return { h: 7, glyphs };
};

export type FontName = '3x5' | '5x7' | 'custom';
export const getFont = (name: FontName, custom: string): GlyphFont =>
  name === '3x5' ? FONT_3x5 : name === '5x7' ? FONT_5x7 : customFont(custom);
