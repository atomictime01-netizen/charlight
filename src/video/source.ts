import type { EncodedPacketSink, Input, InputVideoTrack, VideoSampleSink } from 'mediabunny';
import type { ClipFrame, VideoClip } from './types';

/**
 * Times in files are rounded, WebM's to whole milliseconds, so frame 2 of a 30 fps clip can be stamped 0.067
 * and would be missed at 2 / 30. Looking this many seconds later avoids a stutter of doubled and skipped frames.
 */
const ROUNDING = 0.001;
/** Thumbnails and samples decode exact pictures up to this many frames, then settle for the nearest keyframe. */
const EXACT_FRAMES = 1800;

const cancelled = () => new DOMException('Cancelled', 'AbortError');
const NAMES: Record<string, string> = { avc: 'H.264', hevc: 'H.265', vp8: 'VP8', vp9: 'VP9', av1: 'AV1' };

interface Decoder { sink: VideoSampleSink; keys: EncodedPacketSink; first: number; width: number; height: number }
interface Probe { input: Input; codec: string | null; fps: number; hasAudio: boolean; hasVideo: boolean; decoder: Decoder | null }

/** Opens a video for frame by frame reading. Rejects with a sentence that can be shown to the user. */
export async function openVideo(file: File): Promise<VideoClip> {
  const url = URL.createObjectURL(file);
  const el = document.createElement('video');
  const [loaded, probe] = await Promise.all([load(el, url).then(() => null, (e: Error) => e), inspect(file)]);
  const fail = (message: string): never => {
    unload(el); URL.revokeObjectURL(url); probe?.input.dispose();
    throw new Error(message);
  };
  const codec = probe?.codec ? ` (${NAMES[probe.codec] ?? probe.codec})` : '';
  if (probe && !probe.hasVideo) fail('That file has no picture in it.');
  if (loaded) fail(probe ? `This browser cannot play that kind of video${codec}. Try another browser or another file.` : loaded.message);
  if (!el.videoWidth) fail(probe ? `This browser cannot show the picture in that video${codec}. Try another browser or another file.` : 'That file has no picture this browser can show.');
  if (!(el.duration > 0) || !Number.isFinite(el.duration)) fail('That video is empty.');

  const decoder = probe?.decoder ?? null;
  const meta = {
    duration: el.duration, width: decoder?.width ?? el.videoWidth, height: decoder?.height ?? el.videoHeight,
    fps: probe?.fps ?? 30, hasAudio: probe?.hasAudio ?? elementHasAudio(el), name: file.name,
  };
  const gone = new AbortController();

  /** Upright pictures at rising times, by seeking a private element so the preview is left alone. */
  async function* seeked(times: Iterable<number>, signal: AbortSignal) {
    const v = document.createElement('video');
    try {
      await load(v, url, signal);
      for (const t of times) {
        await seek(v, t + ROUNDING, signal);
        if (signal.aborted) return;
        yield v;
      }
    } finally { unload(v); }
  }

  async function* frames(start: number, length: number, fps: number, signal: AbortSignal): AsyncGenerator<ClipFrame> {
    const count = Math.round(length * fps), pool: HTMLCanvasElement[] = [];
    const { width, height } = meta;
    /** A picture on a canvas that is used again once it has been closed. */
    const onCanvas = (t: number, paint: (c: CanvasRenderingContext2D) => void): ClipFrame => {
      const c = pool.pop() ?? makeCanvas(width, height);
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, width, height);
      paint(ctx);
      let open = true;
      return { t, image: c, close: () => { if (open) pool.push(c); open = false; } };
    };
    if (signal.aborted) throw cancelled();
    if (gone.signal.aborted) return;
    let i = 0;

    if (!decoder) {
      const either = new AbortController(), stop = () => either.abort();
      signal.addEventListener('abort', stop);
      gone.signal.addEventListener('abort', stop);
      try {
        for await (const v of seeked(range(count, (n) => start + n / fps), either.signal)) {
          yield onCanvas(i++ / fps, (c) => c.drawImage(v, 0, 0, width, height));
          if (either.signal.aborted) break;
        }
      } catch (e) {
        if (!either.signal.aborted) throw e;
      } finally {
        signal.removeEventListener('abort', stop);
        gone.signal.removeEventListener('abort', stop);
      }
      if (signal.aborted) throw cancelled();
      return;
    }

    const it = decoder.sink.samplesAtTimestamps(range(count, (n) => Math.max(decoder.first, start + n / fps + ROUNDING)));
    // ends the wait for the next picture too, which can be long when the last keyframe is far back
    const stop = () => void it.return();
    signal.addEventListener('abort', stop);
    try {
      for (; i < count; i++) {
        const s = (await it.next()).value;
        if (signal.aborted || gone.signal.aborted) { s?.close(); break; }
        if (!s) throw new Error('Part of that video could not be read.');
        const t = i / fps;
        let frame: ClipFrame;
        try {
          if (s.rotation || s.flip) frame = onCanvas(t, (c) => s.draw(c, 0, 0, width, height));
          else { const image = s.toVideoFrame(); frame = { t, image, close: () => image.close() }; }
        } finally { s.close(); }
        yield frame;
        if (signal.aborted || gone.signal.aborted) break;
      }
    } catch (e) {
      if (!signal.aborted && !gone.signal.aborted) throw e;
    } finally {
      signal.removeEventListener('abort', stop);
      await it.return();
    }
    if (signal.aborted) throw cancelled();
  }

  /**
   * count small pictures, each from the middle of its share of the range.
   * loose is for measuring, where which moments get looked at matters little: it settles for the keyframes
   * in the range, and so may return fewer pictures, in a fraction of the time.
   */
  async function pictures(from: number, length: number, count: number, width: number, height: number, read = false, loose = false) {
    const step = length / count, out: HTMLCanvasElement[] = [];
    let times = Array.from(range(count, (n) => from + (n + 0.5) * step));
    const add = (paint: (c: CanvasRenderingContext2D) => void) => {
      const c = makeCanvas(width, height), ctx = c.getContext('2d', { willReadFrequently: read })!;
      ctx.imageSmoothingQuality = 'high';
      paint(ctx);
      out.push(c);
    };
    try {
      if (decoder) {
        // a keyframe decodes on its own, so one close enough saves decoding everything up to the exact time
        const exact = length * meta.fps <= EXACT_FRAMES;
        let between = 0;
        times = await Promise.all(times.map(async (t) => {
          const at = Math.max(decoder.first, t + ROUNDING);
          const key = (await decoder.keys.getKeyPacket(at, { metadataOnly: true }))?.timestamp ?? at;
          if (loose) return key >= from - ROUNDING ? key : between++ ? NaN : at;
          return exact && (key < from || at - key > step / 2) ? at : key;
        }));
        if (loose) times = [...new Set(times.filter((t) => !Number.isNaN(t)))];
        for await (const s of decoder.sink.samplesAtTimestamps(times)) {
          if (!s) throw new Error('Part of that video could not be read.');
          try { add((c) => s.draw(c, 0, 0, width, height)); } finally { s.close(); }
        }
      } else for await (const v of seeked(times, gone.signal)) add((c) => c.drawImage(v, 0, 0, width, height));
    } catch (e) {
      if (!gone.signal.aborted) throw e;
    }
    if (gone.signal.aborted) throw cancelled();
    return out;
  }

  return {
    meta, file, el, exact: !!decoder, frames,
    thumbnails: (count, height) => pictures(0, meta.duration, count, Math.max(1, Math.round((height * meta.width) / meta.height)), height),
    sample: async (start, length, count, width, height) =>
      (await pictures(start, length, count, width, height, true, true)).map((c) => c.getContext('2d')!.getImageData(0, 0, width, height)),
    dispose() {
      if (gone.signal.aborted) return;
      gone.abort();
      unload(el);
      URL.revokeObjectURL(url);
      probe?.input.dispose();
    },
  };
}

/** What the file says about itself, and a decoder for it if this browser has one. null if the container is unknown. */
async function inspect(file: File): Promise<Probe | null> {
  let input: Input | undefined;
  try {
    const mb = await import('mediabunny');
    input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    const probe: Probe = {
      input, codec: track && await track.getCodec(), fps: 30, hasVideo: !!track,
      hasAudio: !!(await input.getPrimaryAudioTrack()), decoder: null,
    };
    if (!track) return probe;
    try {
      const rate = await track.computeFrameRateMetrics();
      if (rate.probedPacketCount > 1 && rate.bestGuessFrameRate > 0 && rate.bestGuessFrameRate <= 480) probe.fps = rate.bestGuessFrameRate;
      if (await track.canDecode()) probe.decoder = await tryDecoder(track, mb);
    } catch { /* seek the element instead */ }
    return probe;
  } catch {
    input?.dispose();
    return null;
  }
}

/** Browsers sometimes claim codecs they then fail on, so the first picture has to come out before this is trusted. */
async function tryDecoder(track: InputVideoTrack, mb: typeof import('mediabunny')): Promise<Decoder | null> {
  const sink = new mb.VideoSampleSink(track), first = await track.getFirstTimestamp();
  const s = await sink.getSample(first);
  if (!s) return null;
  s.close();
  return { sink, keys: new mb.EncodedPacketSink(track), first, width: await track.getDisplayWidth(), height: await track.getDisplayHeight() };
}

/** Waits until the first picture can be drawn and the length is known. */
async function load(v: HTMLVideoElement, url: string, signal?: AbortSignal) {
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  await new Promise<void>((ok, no) => {
    // iPhones hold back the picture until something plays
    const nudge = setTimeout(() => void v.play().then(() => v.pause(), () => {}), 1500);
    const slow = setTimeout(() => end(() => no(new Error('That video took too long to open.'))), 20_000);
    const end = (then: () => void) => {
      clearTimeout(nudge); clearTimeout(slow);
      v.onloadeddata = v.onerror = null;
      signal?.removeEventListener('abort', abort);
      then();
    };
    const abort = () => end(() => no(cancelled()));
    v.onloadeddata = () => end(ok);
    v.onerror = () => end(() => no(new Error('This browser cannot play that file as a video.')));
    signal?.addEventListener('abort', abort);
    v.src = url;
    v.load();
  });
  v.pause();
  if (v.duration === Infinity) {
    // browser recordings do not store their length; going past the end makes the browser work it out
    await seek(v, 1e7, signal);
    await seek(v, 0, signal);
  } else if (v.currentTime) await seek(v, 0, signal);
}

/** Goes to t and waits until its picture is the one that would be drawn. Also returns when aborted. */
function seek(v: HTMLVideoElement, t: number, signal?: AbortSignal) {
  const to = v.duration === Infinity ? t : Math.max(0, Math.min(v.duration - ROUNDING, t));
  if (signal?.aborted || (Math.abs(v.currentTime - to) < 1e-4 && v.readyState >= 2)) return Promise.resolve();
  return new Promise<void>((ok, no) => {
    let arrived = false, id = 0, shown = !('requestVideoFrameCallback' in v);
    const end = (then: () => void) => {
      clearTimeout(timer);
      v.removeEventListener('seeked', onSeeked);
      signal?.removeEventListener('abort', abort);
      if (id) v.cancelVideoFrameCallback(id);
      then();
    };
    const abort = () => end(ok);
    const onSeeked = () => {
      arrived = true;
      if (shown) { end(ok); return; }
      // no callback comes when the picture is the same one as before
      clearTimeout(timer);
      timer = setTimeout(abort, 100);
    };
    let timer = setTimeout(() => end(() => no(new Error('The browser stopped reading that video.'))), 10_000);
    if (!shown) id = v.requestVideoFrameCallback(() => { shown = true; if (arrived) end(ok); });
    v.addEventListener('seeked', onSeeked);
    signal?.addEventListener('abort', abort);
    v.currentTime = to;
  });
}

function unload(v: HTMLVideoElement) {
  v.pause();
  v.removeAttribute('src');
  v.load();
}

/** Only asked when the container could not be read; no browser has a standard way to tell. */
function elementHasAudio(v: HTMLVideoElement) {
  const x = v as unknown as { mozHasAudio?: boolean; webkitAudioDecodedByteCount?: number; audioTracks?: { length: number } };
  return !!(x.mozHasAudio || x.webkitAudioDecodedByteCount || x.audioTracks?.length);
}

function* range(count: number, at: (i: number) => number) {
  for (let i = 0; i < count; i++) yield at(i);
}

function makeCanvas(width: number, height: number) {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  return c;
}
