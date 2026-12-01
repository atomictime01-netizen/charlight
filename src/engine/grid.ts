/** A frame of characters: code points plus an RGBA colour per cell. */
export interface Grid { cols: number; rows: number; cp: Uint32Array; rgba: Uint8ClampedArray; /** optional colour behind each character */ back?: Uint8ClampedArray }

export const makeGrid = (cols: number, rows: number): Grid => ({
  cols, rows, cp: new Uint32Array(cols * rows), rgba: new Uint8ClampedArray(cols * rows * 4),
});

export const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Repeatable noise: the same cell always gets the same value. */
export const hash = (i: number, seed = 0): number => {
  let h = Math.imul(i + 1, 374761393) + Math.imul(seed + 7, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

export const setCell = (g: Grid, i: number, cp: number, r: number, gr: number, b: number, a = 255) => {
  g.cp[i] = cp;
  const j = i * 4;
  g.rgba[j] = r; g.rgba[j + 1] = gr; g.rgba[j + 2] = b; g.rgba[j + 3] = a;
};
