import type { Grid } from '../engine/grid';

/** Longest and shortest clip the Video tab converts, in seconds. Longer videos are trimmed first. */
export const MAX_CLIP = 30, MIN_CLIP = 1;

export type RGB = [number, number, number];

/** A terminal's cells are about twice as tall as they are wide. */
export const TERMINAL_CELL = 0.5;
/** Widths, in characters, offered for the file that plays in a terminal. */
export const TERMINAL_WIDTHS = [60, 80, 100, 120, 160, 200] as const;

export interface VideoMeta {
  /** seconds */
  duration: number;
  /** as displayed, after any rotation stored in the file */
  width: number; height: number;
  fps: number;
  hasAudio: boolean;
  name: string;
}

/** One picture of the chosen clip. Call close() as soon as it has been drawn. */
export interface ClipFrame {
  /** seconds from the start of the chosen clip */
  t: number;
  image: CanvasImageSource;
  close(): void;
}

/** An opened video file. Nothing leaves the device. */
export interface VideoClip {
  meta: VideoMeta;
  file: File;
  /** For the live preview and the trimmer. The caller plays, pauses, mutes and seeks it. */
  el: HTMLVideoElement;
  /** true when frames() reads exact frames with a decoder, false when it falls back to seeking the element */
  exact: boolean;
  /**
   * The clip from start for length seconds, resampled to fps: exactly Math.round(length * fps) frames,
   * in order, frame i being the picture on screen at start + i / fps and carrying t = i / fps.
   * Times are matched with a millisecond to spare, because WebM rounds its own to whole milliseconds.
   * It ends early, without an error, if the clip is disposed meanwhile: abort the signal first.
   */
  frames(start: number, length: number, fps: number, signal: AbortSignal): AsyncGenerator<ClipFrame>;
  /** count pictures spread evenly over the whole video, each `height` pixels tall, for the trimmer's filmstrip */
  thumbnails(count: number, height: number): Promise<HTMLCanvasElement[]>;
  /** up to count pictures from [start, start + length], scaled to width x height, for measuring brightness. Which moments they show is not promised. */
  sample(start: number, length: number, count: number, width: number, height: number): Promise<ImageData[]>;
  dispose(): void;
}

/** Darkest and brightest brightness in the clip, 0..1, so dull footage still uses every character. Keep it the same for a whole clip. */
export interface Levels { lo: number; hi: number }

export interface ConvertOptions {
  cols: number; rows: number;
  /** shading characters, faint to heavy */
  ramp: string[];
  /** when set, cells are filled with these characters in reading order and brightness shows as colour instead */
  text: string[] | null;
  /** one ink, ink fading to a shadow ink, or the video's own colours */
  color: 'one' | 'gradient' | 'video';
  ink: RGB; ink2: RGB; bg: RGB;
  levels: Levels;
  /** 1 is unchanged */
  contrast: number;
  /** light background: dark parts of the picture get the heavy characters */
  invert: boolean;
  dither: boolean;
  /** draw outlines with / \ | _ */
  edges: boolean;
}

/** Turns pictures into character frames. Keeps the last frame so characters do not flicker between two neighbours. */
export interface FrameConverter {
  /** px is RGBA, cols x rows, row by row. The Grid is reused: it is only good until the next call. */
  convert(px: Uint8ClampedArray, o: ConvertOptions): Grid;
  /** forget the last frame, after a seek or a new clip */
  reset(): void;
}

export interface TrimRequest {
  clip: Pick<VideoClip, 'meta' | 'el' | 'thumbnails'>;
  /** current choice, seconds */
  start: number; length: number;
  /** longest and shortest clip allowed, seconds */
  max: number; min: number;
  /** false when the video is longer than max, so a part has to be chosen before going on */
  canCancel: boolean;
  /** closes the trimmer from outside, as if it had been cancelled */
  signal?: AbortSignal;
}
/** null when cancelled */
export type TrimResult = { start: number; length: number } | null;

export interface ClipExportJob {
  width: number; height: number; fps: number;
  /** seconds */
  length: number;
  prefer: 'mp4' | 'webm';
  /** from VideoClip.frames() */
  frames: AsyncIterable<ClipFrame>;
  /** paints the character version of this frame into the canvas */
  draw: (canvas: HTMLCanvasElement, frame: ClipFrame) => void | Promise<void>;
  /** the part of the original file whose sound should go into the result, or null for a silent clip */
  audio: { file: File; start: number; length: number } | null;
  onProgress: (p: number) => void;
  signal: AbortSignal;
}
export interface ClipExportResult {
  blob: Blob; ext: 'mp4' | 'webm';
  /** whether the result has sound */
  audio: boolean;
  /** a plain sentence for the user when sound was asked for but left out */
  audioNote?: string;
  /** true when it had to record in real time */
  live: boolean;
}
