import { hexToRgb, type Grid } from '../engine/grid';
import { charAspect, sortByInk } from '../engine/painter';
import { RAMPS, fitColsTo, type VideoState } from '../state';
import { createConverter } from './convert';
import type { Levels } from './types';

const mk = () => document.createElement('canvas');

/** A picture's size as it is shown, whatever kind of picture it is. */
export function pictureSize(image: CanvasImageSource): [number, number] {
  const i = image as { displayWidth?: number; displayHeight?: number; videoWidth?: number; videoHeight?: number; width?: number | { baseVal: { value: number } }; height?: number | { baseVal: { value: number } } };
  if (i.displayWidth) return [i.displayWidth, i.displayHeight!];
  if (i.videoWidth) return [i.videoWidth, i.videoHeight!];
  return [typeof i.width === 'number' ? i.width : 0, typeof i.height === 'number' ? i.height : 0];
}

/** How many characters a frame holds, by the same rule the preview and the export both use. */
export function gridSize(v: Pick<VideoState, 'cols' | 'font'>, W: number, H: number): [number, number] {
  const asp = charAspect(v.font), cols = fitColsTo(v.cols, W, H, asp);
  return [cols, Math.max(1, Math.round((H / W) * cols * asp))];
}

/**
 * Shrinks a picture to one pixel per character and hands it to the converter.
 * The preview and each export get their own, because the converter remembers the frame before.
 */
export class VideoFramer {
  private conv = createConverter();
  private small = mk();
  private mid = mk();
  private ramp: [string, string[]] = ['', []];
  private text: [string, string[]] = ['', []];

  /** After a jump in time, so the frame before does not hold characters back. */
  reset() { this.conv.reset(); }

  /** size sets the number of characters across and down, for a terminal, whose cells are a different shape. */
  grid(image: CanvasImageSource, v: VideoState, W: number, H: number, levels: Levels, code: string, size?: [number, number]): Grid | null {
    const [iw, ih] = pictureSize(image);
    if (!(iw > 0 && ih > 0)) return null;
    const [cols, rows] = size ?? gridSize(v, W, H);
    const frame = W / H, pic = iw / ih, same = Math.abs(frame / pic - 1) < 0.01;
    let sx = 0, sy = 0, sw = iw, sh = ih, dx = 0, dy = 0, dw = cols, dh = rows;
    if (!same && v.crop === 'fill' && v.aspect !== 'match') {
      if (pic > frame) { sw = ih * frame; sx = (iw - sw) / 2; } else { sh = iw / frame; sy = (ih - sh) / 2; }
    } else if (!same) {
      if (pic > frame) { dh = Math.max(1, Math.round((rows * frame) / pic)); dy = (rows - dh) >> 1; } else { dw = Math.max(1, Math.round((cols * pic) / frame)); dx = (cols - dw) >> 1; }
    }
    const s = this.small;
    if (s.width !== cols || s.height !== rows) { s.width = cols; s.height = rows; }
    const x = s.getContext('2d', { willReadFrequently: true })!;
    x.fillStyle = '#000';
    x.fillRect(0, 0, cols, rows);
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    if (sw > dw * 2 && sh > dh * 2) {
      // one plain resize from Full HD to a few dozen pixels skips most of the picture and shimmers, so halve the last step
      const m = this.mid;
      if (m.width !== dw * 2 || m.height !== dh * 2) { m.width = dw * 2; m.height = dh * 2; }
      const mx = m.getContext('2d')!;
      mx.imageSmoothingEnabled = true;
      mx.imageSmoothingQuality = 'high';
      mx.clearRect(0, 0, m.width, m.height); // or a see-through video would leave trails
      mx.drawImage(image, sx, sy, sw, sh, 0, 0, m.width, m.height);
      x.drawImage(m, 0, 0, m.width, m.height, dx, dy, dw, dh);
    } else x.drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh);

    const raw = v.ramp === 'custom' ? v.chars : RAMPS[v.ramp];
    const sorted = v.ramp === 'custom' || v.ramp === 'digits', rampKey = `${raw}|${sorted ? v.font : ''}`;
    if (this.ramp[0] !== rampKey) this.ramp = [rampKey, [...(sorted ? sortByInk(raw, v.font) || '.' : raw)]];
    if (v.fill === 'code' && this.text[0] !== code) { const t = [...code.replace(/\s+/g, '')]; this.text = [code, t.length ? t : ['0']]; }

    const g = this.conv.convert(x.getImageData(0, 0, cols, rows).data, {
      cols, rows, ramp: this.ramp[1], text: v.fill === 'code' ? this.text[1] : null,
      color: v.color, ink: hexToRgb(v.ink), ink2: hexToRgb(v.ink2), bg: hexToRgb(v.bg),
      levels, contrast: v.contrast, invert: v.invert, dither: v.dither && v.fill === 'ramp', edges: v.edges && v.fill === 'ramp',
    });
    if (dw < cols || dh < rows) {
      // the space around a picture shown whole stays empty, even when light and dark are swapped
      for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++) if (c < dx || c >= dx + dw || r < dy || r >= dy + dh) g.cp[i] = 0;
    }
    return g;
  }
}
