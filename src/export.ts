export interface ExportJob {
  width: number; height: number; fps: number; seconds: number;
  prefer: 'mp4' | 'webm';
  /** draws frame i into the canvas */
  draw: (canvas: HTMLCanvasElement, i: number, t: number) => Promise<void> | void;
  onProgress: (p: number) => void;
  signal: AbortSignal;
}
export interface ExportResult { blob: Blob; ext: 'mp4' | 'webm'; live: boolean }

/** Encodes frame by frame, so a slow computer takes longer but never drops frames. */
export async function exportVideo(job: ExportJob): Promise<ExportResult> {
  const canvas = document.createElement('canvas');
  canvas.width = job.width; canvas.height = job.height;
  const frames = Math.round(job.fps * job.seconds);
  if (typeof VideoEncoder === 'undefined') return recordLive(job, canvas, frames);

  const mb = await import('mediabunny');
  const opts = { width: job.width, height: job.height };
  const mp4 = await mb.getFirstEncodableVideoCodec(['avc', 'hevc'], opts);
  const webm = await mb.getFirstEncodableVideoCodec(['vp9', 'vp8', 'av1'], opts);
  const useMp4 = job.prefer === 'mp4' ? !!mp4 : !webm && !!mp4;
  const codec = useMp4 ? mp4 : webm;
  if (!codec) return recordLive(job, canvas, frames);

  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: useMp4 ? new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) : new mb.WebMOutputFormat(), target });
  // text is all hard edges, so it needs far more bits than camera footage
  const bitrate = Math.min(80_000_000, Math.round(job.width * job.height * job.fps * 0.22));
  const source = new mb.CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 1 });
  output.addVideoTrack(source, { frameRate: job.fps });
  await output.start();
  try {
    for (let i = 0; i < frames; i++) {
      if (job.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      await job.draw(canvas, i, i / job.fps);
      await source.add(i / job.fps, 1 / job.fps);
      job.onProgress((i + 1) / frames);
      if (i % 4 === 0) await new Promise((r) => setTimeout(r)); // keep the page responsive
    }
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  }
  return { blob: new Blob([target.buffer!], { type: useMp4 ? 'video/mp4' : 'video/webm' }), ext: useMp4 ? 'mp4' : 'webm', live: false };
}

/** Older browsers: record in real time instead. */
async function recordLive(job: ExportJob, canvas: HTMLCanvasElement, frames: number): Promise<ExportResult> {
  if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) throw new Error('This browser cannot export video. Try Chrome, Edge, Firefox or Safari 16.4+.');
  const type = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error('This browser cannot export video. Try Chrome, Edge, Firefox or Safari 16.4+.');
  await job.draw(canvas, 0, 0);
  const rec = new MediaRecorder(canvas.captureStream(job.fps), { mimeType: type, videoBitsPerSecond: 16_000_000 });
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  const stopped = new Promise<void>((r) => { rec.onstop = () => r(); });
  rec.start();
  const begin = performance.now();
  try {
    for (let i = 0; i < frames; ) {
      if (job.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      await job.draw(canvas, i, i / job.fps);
      job.onProgress((i + 1) / frames);
      await new Promise((r) => requestAnimationFrame(r));
      i = Math.max(i + 1, Math.floor(((performance.now() - begin) / 1000) * job.fps));
    }
  } finally { rec.stop(); await stopped; }
  return { blob: new Blob(parts, { type }), ext: type.includes('mp4') ? 'mp4' : 'webm', live: true };
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}
