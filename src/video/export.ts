import type { AudioCodec, EncodedPacket, InputAudioTrack } from 'mediabunny';
import type { ClipExportJob, ClipExportResult } from './types';

type Mediabunny = typeof import('mediabunny');
interface SoundPacket { packet: EncodedPacket; meta?: EncodedAudioChunkMetadata }
/** Encoded sound, timed from the start of the clip. A little of it may lie before 0: decoder warm-up that players skip. */
interface Sound { codec: AudioCodec; packets: SoundPacket[] }

const NO_SOUND = 'This browser could not copy the sound, so the clip is silent.';
const CANNOT = 'This browser cannot export video. Try Chrome, Edge, Firefox or Safari 16.4+.';

/** Converts a clip frame by frame, so a slow computer takes longer but never drops frames, and keeps the original sound. */
export async function exportClip(job: ClipExportJob): Promise<ClipExportResult> {
  stopIfAborted(job);
  const canvas = document.createElement('canvas');
  canvas.width = job.width; canvas.height = job.height;
  if (typeof VideoEncoder === 'undefined') return recordLive(job, canvas);

  const mb = await import('mediabunny');
  // text is all hard edges, so it needs far more bits than camera footage
  const bitrate = Math.min(80_000_000, Math.round(job.width * job.height * job.fps * 0.22));
  const opts = { width: job.width, height: job.height };
  const mp4 = await mb.getFirstEncodableVideoCodec(['avc', 'hevc'], opts);
  const webm = await mb.getFirstEncodableVideoCodec(['vp9', 'vp8', 'av1'], opts);
  const useMp4 = job.prefer === 'mp4' ? !!mp4 : !webm && !!mp4;
  const codec = useMp4 ? mp4 : webm;
  if (!codec) return recordLive(job, canvas);

  // Compressed sound for a whole clip is about 1 MB, so it is made ready first: if it fails, it fails before the video starts.
  let sound: Sound | null = null, audioNote: string | undefined;
  if (job.audio) {
    try { ({ sound, note: audioNote } = await readSound(mb, job.audio, useMp4, job.signal)); }
    catch (e) { if (!job.signal.aborted) console.warn('Sound left out of the export', e); audioNote = NO_SOUND; }
  }
  stopIfAborted(job);

  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: useMp4 ? new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) : new mb.WebMOutputFormat(), target });
  const video = new mb.CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 });
  output.addVideoTrack(video, { frameRate: job.fps });
  const audio = sound && new mb.EncodedAudioPacketSource(sound.codec);
  if (audio) output.addAudioTrack(audio);

  let fed = 0;
  /** Adds the sound up to t, so sound and picture are stored side by side. */
  const feed = async (t: number) => {
    if (!sound || !audio) return;
    try {
      for (; fed < sound.packets.length && sound.packets[fed].packet.timestamp <= t; fed++) await audio.add(sound.packets[fed].packet, sound.packets[fed].meta);
      if (fed < sound.packets.length) return;
    } catch (e) {
      console.warn('Sound stopped during the export', e);
      audioNote = fed ? 'Part of the sound could not be copied, so it stops early.' : NO_SOUND;
    }
    sound = null;
    audio.close();
  };

  try {
    await output.start();
    const total = Math.round(job.length * job.fps);
    let done = 0;
    for await (const frame of job.frames) {
      try {
        stopIfAborted(job);
        await job.draw(canvas, frame);
        await feed(frame.t + 0.1);
        await video.add(frame.t, 1 / job.fps);
      } finally { frame.close(); }
      job.onProgress(Math.min(1, ++done / total));
      if (done % 4 === 1) await new Promise((r) => setTimeout(r)); // keep the page responsive
    }
    stopIfAborted(job);
    if (done < total) throw new Error('The video stopped before the clip was finished.');
    await feed(Infinity);
    await output.finalize();
    stopIfAborted(job);
  } catch (e) {
    await output.cancel().catch(() => {});
    stopIfAborted(job);
    throw e;
  }
  return {
    blob: new Blob([target.buffer!], { type: useMp4 ? 'video/mp4' : 'video/webm' }), ext: useMp4 ? 'mp4' : 'webm',
    audio: fed > 0, audioNote, live: false,
  };
}

function stopIfAborted(job: ClipExportJob) {
  if (job.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
}

/**
 * The chosen part of the file's sound, ready to store. MP4 wants AAC, the only sound QuickTime, phones and chat apps
 * all play, so anything else is re-encoded when the browser can and copied as it is when it cannot.
 */
async function readSound(mb: Mediabunny, part: NonNullable<ClipExportJob['audio']>, mp4: boolean, signal: AbortSignal): Promise<{ sound: Sound | null; note?: string }> {
  const input = new mb.Input({ source: new mb.BlobSource(part.file), formats: mb.ALL_FORMATS });
  try {
    // some phones add a second, spatial sound track in a codec nothing else reads
    const track = await input.getPrimaryAudioTrack({ filter: async (t) => (await t.getCodec()) !== null });
    if (!track) return { sound: null, note: await input.getPrimaryAudioTrack() ? NO_SOUND : undefined };
    const from = (await track.getCodec())!;
    const copy: AudioCodec[] = mp4 ? ['aac'] : ['opus', 'vorbis'];
    const spare: AudioCodec[] = mp4 ? ['opus', 'mp3', 'flac'] : [];
    const { start, length } = part;
    let sound: Sound | null = null;
    if (copy.includes(from)) sound = await copySound(mb, track, from, start, length, mp4, signal);
    else {
      sound = await encodeSound(mb, track, mp4 ? 'aac' : 'opus', start, length, signal).catch((e) => { console.warn('Could not re-encode the sound', e); return null; });
      if (!sound && spare.includes(from)) sound = await copySound(mb, track, from, start, length, mp4, signal);
      else if (!sound && mp4) sound = await encodeSound(mb, track, 'opus', start, length, signal);
    }
    if (!sound) return { sound, note: NO_SOUND };
    if (!sound.packets.length) return { sound: null, note: 'The original video has no sound in this part.' };
    if (sound.codec === 'opus') matchPreSkip(sound.packets[0]);
    return { sound };
  } finally { input.dispose(); }
}

/**
 * Takes the packets as they are. Decoders need a run-up, so copying begins a little before the clip and those packets get
 * times below 0: MP4 hides them with an edit list and WebM with CodecDelay. Vorbis in WebM has no such thing and starts at 0.
 */
async function copySound(mb: Mediabunny, track: InputAudioTrack, codec: AudioCodec, start: number, length: number, mp4: boolean, signal: AbortSignal): Promise<Sound> {
  const sink = new mb.EncodedPacketSink(track);
  const lead = mp4 || codec === 'opus';
  // the library asks for 0.4 s of Opus, but WebM players count the run-up in the clip's length; 0.08 is the Opus standard's own advice
  const runUp = !lead ? 0 : mp4 ? (await track.getPreRollDuration()) ?? 0 : 0.08;
  const first = await sink.getPacket(start - runUp) ?? await sink.getFirstPacket();
  const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
  const packets: SoundPacket[] = [];
  if (first) for await (const p of sink.packets(first)) {
    if (signal.aborted) break;
    const t = p.timestamp - start;
    if (t + p.duration / 2 >= length) break; // whole packets only, so the end is right to within half of one
    if (!lead && t < 0) continue;
    // slice, or every packet would keep a large piece of the file in memory
    packets.push({ packet: p.clone({ data: p.data.slice(), timestamp: t }), meta: { decoderConfig } });
  }
  // nothing but run-up: the sound ends before the clip begins
  const last = packets.at(-1)?.packet;
  return { codec, packets: last && last.timestamp + last.duration > 0 ? packets : [] };
}

/** Decodes and encodes again. null when this browser cannot. More than two channels are mixed down to stereo. */
async function encodeSound(mb: Mediabunny, track: InputAudioTrack, codec: 'aac' | 'opus', start: number, length: number, signal: AbortSignal): Promise<Sound | null> {
  if (!(await track.canDecode())) return null;
  const numberOfChannels = Math.min(2, await track.getNumberOfChannels());
  const sampleRate = codec === 'aac' && (await track.getSampleRate()) === 44100 ? 44100 : 48000;
  // Windows encodes AAC only at 96, 128, 160 or 192 kbit/s
  const quality = new mb.Quality({ bitrate: numberOfChannels === 1 ? 96_000 : 160_000 });
  if (!(await mb.canEncodeAudio(codec, { numberOfChannels, sampleRate, quality }))) return null;

  const packets: SoundPacket[] = [];
  const source = new mb.AudioSampleSource({ codec, quality, transform: { numberOfChannels, sampleRate }, onEncodedPacket: (packet, meta) => { packets.push({ packet, meta }); } });
  const scratch = new mb.Output({ format: new mb.MkvOutputFormat(), target: new mb.NullTarget() });
  scratch.addAudioTrack(source);
  await scratch.start();
  try {
    let any = false;
    for await (const s of new mb.AudioSampleSink(track).samples(start, start + length)) {
      try {
        if (signal.aborted) break;
        const a = Math.max(0, Math.round((start - s.timestamp) * s.sampleRate));
        const b = Math.min(s.numberOfFrames, Math.round((start + length - s.timestamp) * s.sampleRate));
        if (a >= b) continue;
        const cut = s.trim(a, b);
        try {
          cut.setTimestamp(Math.max(0, cut.timestamp - start));
          await source.add(cut);
          any = true;
        } finally { cut.close(); }
      } finally { s.close(); }
    }
    if (any) await scratch.finalize();
  } finally { if (scratch.state !== 'finalized') await scratch.cancel().catch(() => {}); }
  return { codec, packets };
}

/**
 * Opus also stores the length of its run-up in its own header, and some players refuse a file where that differs from the
 * container's, so both are made to say the same number of samples.
 */
function matchPreSkip(first: SoundPacket) {
  const config = first.meta?.decoderConfig, d = config?.description;
  if (!config || !d) return;
  const skip = Math.max(0, Math.round(-first.packet.timestamp * 48000));
  const head = (ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d)).slice();
  new DataView(head.buffer).setUint16(10, skip, true);
  first.meta = { ...first.meta, decoderConfig: { ...config, description: head } };
  if (skip) first.packet = first.packet.clone({ timestamp: -skip / 48000 });
}

/**
 * Older browsers: record in real time, without sound. Recording is paused while the next picture is made, so the clip
 * plays at the right speed however slow the computer is.
 */
async function recordLive(job: ClipExportJob, canvas: HTMLCanvasElement): Promise<ClipExportResult> {
  if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) throw new Error(CANNOT);
  const type = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error(CANNOT);
  const parts: Blob[] = [];
  const total = Math.round(job.length * job.fps);
  let done = 0, recorded = 0;
  let live: ReturnType<typeof record> | undefined;
  try {
    for await (const frame of job.frames) {
      try {
        stopIfAborted(job);
        await job.draw(canvas, frame);
      } finally { frame.close(); }
      live ??= record(canvas, type, parts); // Firefox cannot capture a canvas nobody has drawn on
      const begin = performance.now();
      live.rec.resume();
      live.shot.requestFrame();
      done++;
      await new Promise((r) => setTimeout(r, Math.max(0, (done / job.fps) * 1000 - recorded)));
      live.rec.pause();
      recorded += performance.now() - begin;
      job.onProgress(Math.min(1, done / total));
    }
    stopIfAborted(job);
    if (done < total) throw new Error('The video stopped before the clip was finished.');
  } finally { await live?.stop(); }
  return {
    blob: new Blob(parts, { type }), ext: type.includes('mp4') ? 'mp4' : 'webm', audio: false, live: true,
    audioNote: job.audio ? 'This browser can only record the picture, so the clip is silent. Chrome, Edge or Safari 16.4+ keep the sound.' : undefined,
  };
}

/** A paused recorder that takes a picture of the canvas only when told to. */
function record(canvas: HTMLCanvasElement, mimeType: string, parts: Blob[]) {
  const stream = canvas.captureStream(0);
  // Firefox has requestFrame on the stream, the others on the track
  const shot = [stream, stream.getVideoTracks()[0]].find((s) => 'requestFrame' in s) as { requestFrame(): void } | undefined;
  if (!shot) throw new Error(CANNOT);
  const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 16_000_000 });
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  const stopped = new Promise<void>((r) => { rec.onstop = () => r(); });
  rec.start(); rec.pause();
  return { rec, shot, stop: async () => { rec.stop(); await stopped; stream.getTracks().forEach((t) => t.stop()); } };
}
