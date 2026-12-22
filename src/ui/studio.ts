import { clockFrame, clockText, countdownTotal, hiddenPart, quineFor, sizeMatters } from '../clock';
import { download, exportVideo } from '../export';
import { packDigit, unpackDigit } from '../engine/glyphs';
import { hexToRgb } from '../engine/grid';
import { charAspect, Painter } from '../engine/painter';
import { quineHtml } from '../engine/quine';
import { Stopwatch } from '../engine/time';
import { sample } from '../samples';
import { DEFAULTS, MONO_FONTS, SHAPES, FRAMES, FRAME_MAX, FRAME_MIN, MAX_COLS, encode, evenSize, fitCols, fitColsTo, sizeOf, videoSize, type AnimState, type Aspect, type ClockState, type State, type VideoState } from '../state';
import type { CodeFile, Lang } from '../codegen';
import { codeBox } from './codebox';
import type { AsciiRenderer } from '../three/ascii';
import type { Subject } from '../three/objects';
import type { VideoFramer } from '../video/frame';
import { MAX_CLIP, MIN_CLIP, TERMINAL_CELL, TERMINAL_WIDTHS, type Levels, type VideoClip } from '../video/types';
import { choice, color, custom, h, number, section, select, slider, text, toggle, type Bind, type Control } from './controls';

const ACCEPT = '.blend,.glb,.gltf,.bin,.fbx,.obj,.mtl,.stl,.ply,.usdz,.usdc,.usda,.usd,.dae,.3mf,.3ds,.wrl,.lwo,.amf,.vox,.drc,.kmz,.zip,.svg,.png,.jpg,.jpeg,.webp,.tga,.bmp,.gif,.mp4,.webm,.mov';
const THEMES: [string, string, string, string, string][] = [
  ['Lamp', '#fff4d6', '#ffb454', '#3a414d', '#0d0f12'],
  ['Phosphor', '#d4ffd9', '#3fd46b', '#1f3a2a', '#06120b'],
  ['Ice', '#ffffff', '#6ea8ff', '#31405c', '#0a0f1a'],
  ['Signal', '#ffe1d6', '#ff4b2b', '#4a2a26', '#150a09'],
  ['Orchid', '#ffe9ff', '#d06bff', '#453058', '#110a18'],
  ['Paper', '#15171a', '#15171a', '#c9cdd3', '#f6f7f8'],
];
const VIDEO_ACCEPT = 'video/*,.mp4,.m4v,.mov,.webm,.mkv';
const isVideo = (f: File) => f.type.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv)$/i.test(f.name);
const pct = (v: number) => `${Math.round(v * 100)}%`;
/** 75.3 seconds reads as 1:15.3 */
const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const brightness = (hex: string) => { const [r, g, b] = hexToRgb(hex); return r * 0.2126 + g * 0.7152 + b * 0.0722; };
const loadFonts = () => Promise.all(MONO_FONTS.flatMap((f) => [document.fonts.load(`400 16px "${f}"`), document.fonts.load(`700 16px "${f}"`)]));

export class Studio {
  private version = 0;
  private painter = new Painter();
  private timer = new Stopwatch();
  private ascii: AsciiRenderer | null = null;
  private subject: Subject | null = null;
  private subjectKey = '';
  private files: File[] = [];
  private get file(): File | null { return this.files[0] ?? null; }
  private view: 'art' | 'code' = 'art';
  private lang: Lang = 'python';
  private codeFile: CodeFile | null = null;
  private codeTimer = 0;
  private codeKey = '';
  private box = codeBox('Code');
  private loading = 0;
  private playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  private t = 0;
  private lastFrame = 0;
  private visible = true;
  private exporting: AbortController | null = null;
  private painted = '';
  private format: 'mp4' | 'webm' = 'mp4';
  private fps: 30 | 60 = 30;
  private digit = 0;
  private motionPicked = false;
  private panels: Control[] = [];
  private hashTimer = 0;
  private subjectTimer = 0;
  private kit: Promise<typeof import('../video')> | null = null;
  private clip: VideoClip | null = null;
  /** the part of the video being converted, in seconds */
  private trim = { start: 0, length: 0 };
  private levels: Levels = { lo: 0, hi: 1 };
  private framer: VideoFramer | null = null;
  private opening = 0;
  /** videos being opened right now */
  private opens = 0;
  /** a long video is waiting for its part to be chosen */
  private needTrim = false;
  private measuring: Promise<void> | null = null;
  /** characters across in the file that plays in a terminal */
  private termWidth = 100;
  private trimming: AbortController | null = null;
  private previewSound = false;
  private q = <T extends HTMLElement>(s: string) => this.root.querySelector(s) as T;
  readonly canvas: HTMLCanvasElement;

  private root: HTMLElement;
  private s: State;
  constructor(root: HTMLElement, s: State) {
    this.root = root;
    this.s = s;
    this.canvas = this.q<HTMLCanvasElement>('#stage');
    this.build();
    this.wire();
    this.change();
    void loadFonts().then(() => { this.version++; });
    new IntersectionObserver((e) => { this.visible = e[0].isIntersecting; }).observe(this.q('.stage'));
    // a hidden page stops drawing, so the video's sound has to be stopped by hand
    document.addEventListener('visibilitychange', () => this.holdClip());
    new ResizeObserver(() => this.fit()).observe(this.q('.stage'));
    requestAnimationFrame((n) => this.loop(n));
  }

  // ---------- state ----------
  private bindC<K extends keyof ClockState>(k: K, show?: () => boolean): Bind<ClockState[K]> {
    return { get: () => this.s.clock[k], set: (v) => { this.s.clock[k] = v; this.change(true); }, show };
  }
  private bindA<K extends keyof AnimState>(k: K, show?: () => boolean): Bind<AnimState[K]> {
    return { get: () => this.s.anim[k], set: (v) => { this.s.anim[k] = v; this.change(true); }, show };
  }
  private bindV<K extends keyof VideoState>(k: K, show?: () => boolean): Bind<VideoState[K]> {
    return { get: () => this.s.video[k], set: (v) => { this.s.video[k] = v; this.change(true); }, show };
  }
  /** Pixels of the finished frame for the tab on screen. */
  private frameSize(): [number, number] {
    return this.s.tab === 'video' ? videoSize(this.s.video, this.clip?.meta) : sizeOf(this.s[this.s.tab]);
  }
  private change(save = false) {
    this.version++;
    this.panels.forEach((p) => p.sync());
    this.q('#panel-clock-l').hidden = this.q('#panel-clock-r').hidden = this.s.tab !== 'clock';
    this.q('#panel-anim-l').hidden = this.q('#panel-anim-r').hidden = this.s.tab !== 'anim';
    this.q('#panel-video-l').hidden = this.q('#panel-video-r').hidden = this.s.tab !== 'video';
    if (this.s.tab !== 'video') this.trimming?.abort(); // the trimmer covers the whole studio, so it cannot stay up over another tab
    if (this.s.tab === 'video') {
      void this.videoKit().catch(() => {});
      if (this.needTrim && this.clip && !this.trimming && !this.exporting && !this.opens) { this.needTrim = false; void this.chooseClip(false); }
    }
    for (const b of this.root.querySelectorAll<HTMLElement>('[role=tab]')) {
      const on = b.dataset.tab === this.s.tab;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    this.syncTransport();
    this.syncView();
    this.fit();
    if (this.s.tab === 'anim') {
      clearTimeout(this.subjectTimer);
      this.subjectTimer = window.setTimeout(() => void this.loadSubject(), this.subject ? 120 : 0);
    }
    if (save) {
      clearTimeout(this.hashTimer);
      this.hashTimer = window.setTimeout(() => history.replaceState(null, '', '#' + encode(this.s).hash), 350);
    }
  }
  setTab(tab: State['tab']) { if (this.s.tab !== tab) { this.s.tab = tab; this.change(true); } }
  replace(s: State) { this.s.tab = s.tab; Object.assign(this.s.clock, s.clock); Object.assign(this.s.anim, s.anim); Object.assign(this.s.video, s.video); this.timer.reset(); this.change(); }

  // ---------- panels ----------
  private build() {
    const c = this.s.clock, a = this.s.anim, v = this.s.video;
    const isClock = () => c.mode === 'clock', quine = () => c.source === 'quine';
    const add = (id: string, ...cs: Control[]) => { this.q(id).append(...cs.map((x) => x.el)); this.panels.push(...cs); };
    const fonts = () => MONO_FONTS.map((f) => [f, f] as const);

    add('#panel-clock-l',
      section('Time',
        choice('Show', { ...this.bindC('mode'), set: (v) => { c.mode = v; this.timer.reset(); this.change(true); } }, [['clock', 'Clock'], ['countdown', 'Countdown'], ['stopwatch', 'Stopwatch']]),
        number('Minutes', { ...this.bindC('minutes', () => c.mode === 'countdown'), set: (v) => { c.minutes = v; this.timer.reset(); this.change(true); } }, 0, 5999),
        number('Seconds', { ...this.bindC('secs', () => c.mode === 'countdown'), set: (v) => { c.secs = v; this.timer.reset(); this.change(true); } }, 0, 59),
        toggle('24-hour', this.bindC('h24', isClock)),
        toggle('AM / PM', this.bindC('ampm', () => isClock() && !c.h24)),
        toggle('Seconds', this.bindC('seconds', isClock)),
        toggle('Blinking colon', this.bindC('blink', () => !quine() && !c.stacked))),
      section('Code behind it',
        select('Text', this.bindC('source'), () => [['site', "This site's clock code"], ['donut', 'donut.c'], ['css', 'A stylesheet'], ['custom', 'Your own text'], ['quine', 'Quine: its own source']], true),
        this.siteCode(),
        text('Your text', this.bindC('text', () => c.source === 'custom'), { rows: 7, max: 20000, hint: 'Any code or words. It repeats to fill the frame.' }),
        toggle('Close up spaces', this.bindC('dense', () => !quine())),
        custom(h('p', { class: 'hint' }, 'The program on screen is the program drawing it. Change anything and it rewrites itself. Save it as a file from Export; a saved countdown or stopwatch starts when the file opens.'), () => {}, quine)),
      section('Frame', ...this.frameControls(c, () => { const [w, hh] = sizeOf(c); c.stacked = hh > w * 1.2; }),
        number('Characters across', this.bindC('cols', () => !quine()), 20, MAX_COLS), this.colsHint(c, () => !quine())));

    add('#panel-clock-r',
      section('Colour', this.themes((t) => { [c.lit, c.lit2, c.dim, c.bg] = t; }),
        color('Lit', this.bindC('lit')), color('Lit, lower half', this.bindC('lit2', () => !quine())), color('Dim', this.bindC('dim')), color('Background', this.bindC('bg')),
        slider('Glow', this.bindC('glow'), 0, 1, 0.01, pct), slider('Fill behind digits', this.bindC('backing'), 0, 1, 0.01, pct)),
      section('Digits',
        choice('Glyphs', this.bindC('glyph'), [['3x5', '3×5'], ['5x7', '5×7'], ['custom', 'Draw']]),
        this.glyphEditor(),
        slider('Size', this.bindC('size', () => sizeMatters(c)), 0.1, 1, 0.01, pct), slider('Gap', this.bindC('gap'), 0, 4, 0.5),
        toggle('Stack on lines', this.bindC('stacked')),
        slider('Left / right', this.bindC('offsetX'), -1, 1, 0.02, pct), slider('Up / down', this.bindC('offsetY'), -1, 1, 0.02, pct)),
      section('Type', select('Font', this.bindC('font'), fonts), toggle('Bold', this.bindC('bold'))),
      this.exportBox('clock'));

    add('#panel-anim-l',
      section('Object',
        choice('From', { ...this.bindA('source'), set: (v) => { a.source = v; this.suggestMotion(); this.change(true); } }, [['shape', 'Shape'], ['text', 'Words'], ['file', 'Upload']]),
        this.shapeGrid(),
        text('Words', this.bindA('word', () => a.source === 'text'), { max: 60, hint: 'Any language or emoji. Use \\n for a new line.' }),
        this.fileBox(),
        slider('Depth', this.bindA('depth', () => a.source === 'text' || (a.source === 'file' && /\.(svg|png|jpe?g|webp)$/i.test(this.file?.name ?? ''))), 0.05, 1, 0.01, pct)),
      section('Movement',
        select('Motion', { ...this.bindA('motion'), set: (v) => { a.motion = v; this.motionPicked = true; this.change(true); } }, () => [['tumble', 'Tumble'], ['spin', 'Spin'], ['swing', 'Swing'], ['bounce', 'Bounce'], ['float', 'Float'], ['pulse', 'Pulse'], ['still', 'Still']]),
        slider('Turns per loop', this.bindA('turns', () => a.motion !== 'still'), 1, 6, 1),
        select('Built-in animation', { get: () => String(Math.min(a.clipIndex, (this.subject?.clips.length ?? 1) - 1)), set: (v) => { a.clipIndex = +v; this.change(true); }, show: () => !!this.subject?.clips.length },
          () => (this.subject?.clips ?? []).map((x, i) => [String(i), x.name || `Clip ${i + 1}`] as const)),
        slider('Animation speed', this.bindA('clipSpeed', () => !!this.subject?.clips.length), 0.25, 4, 0.25, (v) => `${v}×`),
        slider('Loop length', this.bindA('duration'), 2, 20, 1, (v) => `${v} s`)),
      section('Entrance',
        select('Effect', this.bindA('intro'), () => [['none', 'None'], ['code', 'Code, then reveal'], ['type', 'Type on'], ['assemble', 'Assemble'], ['dissolve', 'Dissolve'], ['rain', 'Rain']]),
        slider('Length', this.bindA('introLen', () => a.intro !== 'none'), 0.5, 8, 0.5, (v) => `${v} s`),
        toggle('Leave the same way', this.bindA('outro', () => a.intro !== 'none'))),
      section('View', slider('Turn', this.bindA('yaw'), -180, 180, 1, (v) => `${v}°`), slider('Tilt', this.bindA('pitch'), -90, 90, 1, (v) => `${v}°`), slider('Zoom', this.bindA('zoom'), 0.3, 3, 0.05, (v) => `${v.toFixed(2)}×`)));

    add('#panel-anim-r',
      section('Colour', this.themes((t) => { [a.ink, a.ink2, , a.bg] = t; if (a.color === 'object') a.color = 'gradient'; }),
        choice('Ink', this.bindA('color'), [['one', 'One'], ['gradient', 'Shaded'], ['object', 'Object']]),
        color('Ink', this.bindA('ink', () => a.color !== 'object')), color('Shadow ink', this.bindA('ink2', () => a.color === 'gradient')), color('Background', this.bindA('bg')),
        slider('Glow', this.bindA('glow'), 0, 1, 0.01, pct)),
      section('Characters',
        choice('Draw with', this.bindA('fill'), [['ramp', 'Shading set'], ['code', 'Code']]),
        select('Set', this.bindA('ramp', () => a.fill === 'ramp'), () => [['donut', '.,-~:;=!*#$@'], ['fine', 'Fine, 60 steps'], ['blocks', '░▒▓█'], ['digits', 'Digits'], ['binary', '0 and 1'], ['custom', 'Your own']]),
        text('Your characters', this.bindA('chars', () => a.fill === 'ramp' && a.ramp === 'custom'), { max: 100, hint: 'Sorted from faint to heavy for you.' }),
        select('Code', this.bindA('codeSource', () => a.fill === 'code' || a.intro === 'code'), () => [['donut', 'donut.c'], ['site', "This site's clock code"], ['css', 'A stylesheet'], ['custom', 'Your own text']]),
        text('Your text', this.bindA('code', () => (a.fill === 'code' || a.intro === 'code') && a.codeSource === 'custom'), { rows: 6, max: 20000 }),
        number('Characters across', this.bindA('cols'), 20, MAX_COLS), this.colsHint(a),
        toggle('Draw outlines', this.bindA('edges', () => a.fill === 'ramp'))),
      section('Light', slider('From side', this.bindA('light'), -180, 180, 1, (v) => `${v}°`), slider('From above', this.bindA('lightY'), -80, 80, 1, (v) => `${v}°`), slider('Contrast', this.bindA('contrast'), 0.4, 2.5, 0.05, pct)),
      section('Frame', ...this.frameControls(a), select('Font', this.bindA('font'), fonts), toggle('Bold', this.bindA('bold'))),
      this.exportBox('anim'));

    const sounds = () => !!this.clip?.meta.hasAudio, shaded = () => v.fill === 'ramp';
    add('#panel-video-l',
      section('Video', this.videoBox(),
        toggle('Sound while previewing', { get: () => this.previewSound, set: (on) => { this.previewSound = on; this.change(); }, show: sounds }),
        toggle('Keep sound in the export', this.bindV('sound', sounds))),
      section('Picture',
        slider('Contrast', this.bindV('contrast'), 0.4, 2.5, 0.05, pct),
        toggle('Smooth shading', this.bindV('dither', shaded)),
        toggle('Draw outlines', this.bindV('edges', shaded)),
        toggle('Swap light and dark', this.bindV('invert'))),
      section('Frame', ...this.frameControls(v, () => {}, () => this.frameSize(), [['match', 'Same shape as the video']]),
        choice('If the shapes differ', this.bindV('crop', () => v.aspect !== 'match'), [['fill', 'Fill the frame'], ['fit', 'Show it all']]),
        select('Font', this.bindV('font'), fonts), toggle('Bold', this.bindV('bold'))));

    const vcols = h('p', { class: 'hint' });
    const vused = () => { const [W, H] = this.frameSize(); return fitColsTo(v.cols, W, H, charAspect(v.font)); };
    add('#panel-video-r',
      section('Colour', this.themes((t) => { [v.ink, v.ink2, , v.bg] = t; if (v.color === 'video') v.color = 'gradient'; v.invert = brightness(v.bg) > brightness(v.ink); }),
        choice('Ink', this.bindV('color'), [['one', 'One'], ['gradient', 'Shaded'], ['video', 'Video']]),
        color('Ink', this.bindV('ink', () => v.color !== 'video')), color('Shadow ink', this.bindV('ink2', () => v.color === 'gradient')), color('Background', this.bindV('bg')),
        slider('Glow', this.bindV('glow'), 0, 1, 0.01, pct)),
      section('Characters',
        choice('Draw with', this.bindV('fill'), [['ramp', 'Shading set'], ['code', 'Code']]),
        select('Set', this.bindV('ramp', shaded), () => [['donut', '.,-~:;=!*#$@'], ['fine', 'Fine, 60 steps'], ['blocks', '░▒▓█'], ['digits', 'Digits'], ['binary', '0 and 1'], ['custom', 'Your own']]),
        text('Your characters', this.bindV('chars', () => shaded() && v.ramp === 'custom'), { max: 100, hint: 'Sorted from faint to heavy for you.' }),
        select('Code', this.bindV('codeSource', () => !shaded()), () => [['donut', 'donut.c'], ['site', "This site's clock code"], ['css', 'A stylesheet'], ['custom', 'Your own text']]),
        text('Your text', this.bindV('code', () => !shaded() && v.codeSource === 'custom'), { rows: 6, max: 20000 }),
        number('Characters across', this.bindV('cols'), 20, MAX_COLS),
        custom(vcols, () => { vcols.textContent = `This frame uses ${vused()}, the most it can handle.`; }, () => vused() < v.cols)),
      this.exportBox('video'), this.terminalBox());
  }

  /** The clip as one file of code that plays it in a terminal. */
  private terminalBox(): Control {
    const btn = (label: string, lang: 'python' | 'javascript') => { const b = h('button', { type: 'button', class: 'ghost' }, label); b.addEventListener('click', () => void this.saveTerminal(lang)); return b; };
    const size = h('p', { class: 'hint' });
    return section('Run it in a terminal',
      select('Characters across', { get: () => String(this.termWidth), set: (v) => { this.termWidth = +v; this.change(); } }, () => TERMINAL_WIDTHS.map((w) => [String(w), String(w)] as [string, string])),
      custom(size, () => {
        const [W, H] = this.frameSize();
        size.textContent = `${this.termWidth} by ${Math.max(1, Math.round((H / W) * this.termWidth * TERMINAL_CELL))} characters. One file with the clip inside it, played by Python or Node.js alone. No sound.`;
      }),
      custom(h('div', { class: 'exports' }, btn('Python file', 'python'), btn('Node.js file', 'javascript'))));
  }

  /** Choosing a video, and which part of it is being converted. */
  private videoBox(): Control {
    const input = h('input', { type: 'file', accept: VIDEO_ACCEPT, id: 'vfile', class: 'vh' });
    input.addEventListener('change', () => { if (input.files?.[0]) void this.takeVideo(input.files[0]); input.value = ''; });
    const pick = h('label', { for: 'vfile', class: 'filebtn' }, 'Choose a video');
    const name = h('span', { class: 'fname' }), part = h('p', { class: 'hint' });
    const again = h('button', { type: 'button', class: 'ghost vtrim' }, 'Choose another part');
    again.addEventListener('click', () => void this.chooseClip(true));
    const el = h('div', { class: 'filebox' }, input, pick, name, part, again,
      h('p', { class: 'hint' }, `MP4, WebM or MOV. It stays on your device. Up to ${MAX_CLIP} seconds are converted at a time.`));
    return custom(el, () => {
      const c = this.clip;
      pick.textContent = c ? 'Choose another video' : 'Choose a video';
      name.textContent = c?.meta.name ?? ''; name.hidden = !c;
      part.hidden = again.hidden = !c;
      if (!c) return;
      const { start, length } = this.trim, whole = length >= c.meta.duration - 0.05;
      part.textContent = whole ? `Using all of it, ${clock(length)}.` : `Using ${clock(start)} to ${clock(start + length)}, out of ${clock(c.meta.duration)}.`;
      again.textContent = whole ? 'Trim it' : 'Choose another part';
      again.hidden = c.meta.duration <= MIN_CLIP;
    });
  }

  private themes(apply: (t: [string, string, string, string]) => void): Control {
    const el = h('div', { class: 'themes', role: 'group', 'aria-label': 'Colour themes' }, ...THEMES.map(([name, ...t]) => {
      const b = h('button', { type: 'button', title: name, 'aria-label': name, style: `background:linear-gradient(135deg,${t[3]} 50%,${t[1]} 50%)` });
      b.addEventListener('click', () => { apply(t as [string, string, string, string]); this.change(true); });
      return b;
    }));
    return custom(el);
  }

  /** The whole clock program, one unbroken line per line. */
  private siteCode(): Control {
    const box = codeBox("This site's clock code");
    box.set(sample('site', ''));
    const big = h('button', { type: 'button', class: 'ghost' }, 'Open full width');
    big.addEventListener('click', () => this.setView('code'));
    const copy = h('button', { type: 'button', class: 'ghost' }, 'Copy');
    copy.addEventListener('click', () => void this.copy(sample('site', ''), 'Code copied'));
    return custom(h('div', { class: 'sitecode' }, box.el, h('div', { class: 'pair' }, big, copy)), () => {}, () => this.s.clock.source === 'site');
  }

  /** Preset sizes, or any width and height typed in. */
  private frameControls(f: { aspect: Aspect | 'match'; w: number; h: number }, after: () => void = () => {},
    size: () => [number, number] = () => sizeOf(f as ClockState), first: (readonly [Aspect | 'match', string])[] = []): Control[] {
    const set = (run: () => void) => { run(); after(); this.change(true); };
    const typed = () => f.aspect === 'custom';
    const swap = h('button', { type: 'button', class: 'ghost' }, 'Swap width and height');
    swap.addEventListener('click', () => set(() => { const [w, hh] = size(); f.aspect = 'custom'; f.w = hh; f.h = w; }));
    const side = (label: string, k: 'w' | 'h') => number(label, { get: () => f[k], set: (v) => set(() => { f[k] = evenSize(v); }), show: typed }, FRAME_MIN, FRAME_MAX, true);
    return [
      select<Aspect | 'match'>('Size', { get: () => f.aspect, set: (v) => set(() => { if (v === 'custom') [f.w, f.h] = size(); f.aspect = v; }) },
        () => [...first, ...FRAMES.map(([k, n, w, hh]) => [k, `${k.split('-')[0]}  ${n}, ${w} × ${hh}`] as const), ['custom', 'Custom size'] as const], true),
      side('Width, pixels', 'w'), side('Height, pixels', 'h'),
      custom(swap),
    ];
  }
  private colsHint(f: ClockState | AnimState, show?: () => boolean): Control {
    const p = h('p', { class: 'hint' });
    const used = () => fitCols(f.cols, f, charAspect(f.font));
    return custom(p, () => { p.textContent = `This frame uses ${used()}, the most it can handle.`; }, () => (show?.() ?? true) && used() < f.cols);
  }

  private glyphEditor(): Control {
    const c = this.s.clock;
    const digits = h('div', { class: 'digits', role: 'group', 'aria-label': 'Digit to draw' });
    const dBtns = Array.from({ length: 10 }, (_, d) => {
      const b = h('button', { type: 'button' }, String(d));
      b.addEventListener('click', () => { this.digit = d; sync(); });
      digits.append(b);
      return b;
    });
    const grid = h('div', { class: 'pixels' });
    const cells = Array.from({ length: 35 }, (_, i) => {
      const b = h('button', { type: 'button' });
      b.addEventListener('click', () => {
        const rows = unpackDigit(c.custom.slice(this.digit * 9, this.digit * 9 + 9)).map((r) => [...r]);
        const r = (i / 5) | 0, x = i % 5;
        rows[r][x] = rows[r][x] === '#' ? '.' : '#';
        c.custom = c.custom.slice(0, this.digit * 9) + packDigit(rows.map((v) => v.join(''))) + c.custom.slice(this.digit * 9 + 9);
        this.change(true);
      });
      grid.append(b);
      return b;
    });
    const reset = h('button', { type: 'button', class: 'small' }, 'Reset digits');
    reset.addEventListener('click', () => { c.custom = DEFAULTS.clock.custom; this.change(true); });
    const el = h('div', { class: 'glyphed' }, digits, grid, reset);
    const sync = () => {
      dBtns.forEach((b, d) => b.setAttribute('aria-pressed', String(d === this.digit)));
      const flat = unpackDigit(c.custom.slice(this.digit * 9, this.digit * 9 + 9)).join('');
      cells.forEach((b, i) => {
        b.setAttribute('aria-pressed', String(flat[i] === '#'));
        b.setAttribute('aria-label', `Row ${((i / 5) | 0) + 1}, column ${(i % 5) + 1}`);
      });
    };
    return custom(el, sync, () => c.glyph === 'custom');
  }

  private shapeGrid(): Control {
    const a = this.s.anim;
    const btns = SHAPES.map((s) => {
      const b = h('button', { type: 'button' }, s[0].toUpperCase() + s.slice(1));
      b.addEventListener('click', () => { a.shape = s; a.clipIndex = 0; this.suggestMotion(); this.change(true); });
      return [s, b] as const;
    });
    return custom(h('div', { class: 'shapes', role: 'group', 'aria-label': 'Shape' }, ...btns.map((x) => x[1])),
      () => btns.forEach(([s, b]) => b.setAttribute('aria-pressed', String(a.shape === s))), () => a.source === 'shape');
  }

  private fileBox(): Control {
    const input = h('input', { type: 'file', accept: ACCEPT, id: 'file', class: 'vh', multiple: '' });
    input.addEventListener('change', () => { if (input.files?.length) this.takeFiles([...input.files]); input.value = ''; });
    const name = h('span', { class: 'fname' });
    const el = h('div', { class: 'filebox' }, input, h('label', { for: 'file', class: 'filebtn' }, 'Upload a 3D file'), name,
      h('p', { class: 'hint' }, 'Blender (.blend), GLB, GLTF, FBX, OBJ, STL, USDZ, DAE, 3MF, PLY, 3DS and more. Pictures and GIFs work too. A video opens in the Video tab.'),
      h('p', { class: 'hint' }, 'Does it come with textures or a .bin? Select every file together, or use a zip. You can also drop files on the preview. They stay on your device.'));
    return custom(el, () => { name.textContent = this.files.length > 1 ? `${this.file!.name} and ${this.files.length - 1} more` : this.file?.name ?? ''; name.hidden = !this.file; }, () => this.s.anim.source === 'file');
  }

  private exportBox(kind: 'clock' | 'anim' | 'video'): Control {
    const fmt: Bind<'mp4' | 'webm'> = { get: () => this.format, set: (v) => { this.format = v; this.change(); } };
    const fps: Bind<'30' | '60'> = { get: () => String(this.fps) as '30' | '60', set: (v) => { this.fps = +v as 30 | 60; this.change(); } };
    const btn = (label: string, cls: string, run: () => void) => { const b = h('button', { type: 'button', class: cls }, label); b.addEventListener('click', run); return b; };
    const row = h('div', { class: 'exports' },
      btn('Export video', 'solid', () => void this.saveVideo()),
      btn('PNG frame', kind === 'video' ? 'ghost full' : 'ghost', () => void this.savePng()),
      ...(kind === 'video' ? [] : [btn('Copy embed', 'ghost', () => void this.copyEmbed())]),
      btn('Copy link', 'ghost phone', () => void this.copyLink()),
      ...(kind === 'anim' ? [btn('View and download code', 'ghost full', () => this.setView('code'))] : []));
    const quineBtn = btn('Save quine (.html)', 'ghost', () => download(new Blob([quineHtml(quineFor(this.s.clock).source)], { type: 'text/html' }), 'quine-clock.html'));
    return section('Export',
      choice('Video', fmt, [['mp4', 'MP4'], ['webm', 'WebM']]), choice('Frames per second', fps, [['30', '30'], ['60', '60']]),
      ...(kind === 'clock' ? [slider('Clip length', this.bindC('clip'), 2, 30, 1, (v) => `${v} s`)] : []),
      custom(row),
      ...(kind === 'clock' ? [custom(quineBtn, () => {}, () => this.s.clock.source === 'quine')] : []));
  }

  // ---------- wiring ----------
  private wire() {
    const tabs = [...this.root.querySelectorAll<HTMLElement>('[role=tab]')];
    tabs.forEach((b, i) => {
      b.addEventListener('click', () => this.setTab(b.dataset.tab as State['tab']));
      b.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const n = tabs[(i + 1) % tabs.length];
        this.setTab(n.dataset.tab as State['tab']); n.focus();
      });
    });
    this.q('#copy').addEventListener('click', () => void this.copyLink());
    this.q('#expand').addEventListener('click', () => this.expand());
    this.q('#bare').addEventListener('click', () => { const on = this.root.classList.toggle('bare'); this.q('#bare').textContent = on ? 'Show controls' : 'Hide controls'; this.fit(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.root.classList.contains('full')) this.expand(false); });
    this.q('#play').addEventListener('click', () => this.togglePlay());
    this.q('#reset').addEventListener('click', () => { this.timer.reset(); this.syncTransport(); });
    const scrub = this.q<HTMLInputElement>('#scrub');
    scrub.addEventListener('input', () => {
      this.playing = false;
      if (this.s.tab === 'video') this.seekClip((+scrub.value / 1000) * this.trim.length);
      else { this.t = (+scrub.value / 1000) * this.s.anim.duration * 0.99999; void this.subject?.seek?.(this.t); }
      this.syncTransport();
    });
    this.q('#codeview').append(this.box.el);
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-view]')) b.addEventListener('click', () => this.setView(b.dataset.view as 'art' | 'code'));
    const lang = this.q<HTMLSelectElement>('#lang');
    lang.append(...([['python', 'Python'], ['javascript', 'JavaScript'], ['c', 'C']] as const).map(([v, t]) => h('option', { value: v }, t)));
    lang.addEventListener('change', () => { this.lang = lang.value as Lang; this.queueCode(0); });
    this.q('#copycode').addEventListener('click', () => void this.currentCode().then((f) => { if (f) void this.copy(f.head + f.data + f.tail, `Copied ${f.name}`); }));
    this.q('#getcode').addEventListener('click', () => void this.downloadCode());
    this.q('#cancel').addEventListener('click', () => this.exporting?.abort());

    const stage = this.q('.stage');
    this.canvas.addEventListener('keydown', (e) => { if (e.key === ' ') { e.preventDefault(); this.togglePlay(); } });
    let drag: { x: number; y: number; yaw: number; pitch: number } | null = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.s.tab !== 'anim' || e.button) return;
      drag = { x: e.clientX, y: e.clientY, yaw: this.s.anim.yaw, pitch: this.s.anim.pitch };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const wrap = (v: number) => ((((v + 180) % 360) + 360) % 360) - 180;
      this.s.anim.yaw = Math.round(wrap(drag.yaw + (e.clientX - drag.x) * 0.5));
      this.s.anim.pitch = Math.round(Math.max(-90, Math.min(90, drag.pitch + (e.clientY - drag.y) * 0.4)));
      this.change(true);
    });
    const end = () => { drag = null; };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);

    for (const ev of ['dragenter', 'dragover']) stage.addEventListener(ev, (e) => { e.preventDefault(); stage.classList.add('drop'); });
    for (const ev of ['dragleave', 'drop']) stage.addEventListener(ev, (e) => { e.preventDefault(); stage.classList.remove('drop'); });
    stage.addEventListener('drop', (e) => { const f = [...((e as DragEvent).dataTransfer?.files ?? [])]; if (f.length) this.takeFiles(f); });
    // a file dropped beside the stage, or on the trimmer, would otherwise make the browser leave the page to open it
    const work = this.q('#work');
    work.addEventListener('dragover', (e) => e.preventDefault());
    work.addEventListener('drop', (e) => {
      e.preventDefault();
      const f = [...(e.dataTransfer?.files ?? [])];
      if (f.length && !stage.contains(e.target as Node)) this.takeFiles(f);
    });
  }

  takeFiles(f: File[]) {
    if (f.length === 1 && isVideo(f[0])) { void this.takeVideo(f[0]); return; }
    this.files = f;
    this.s.tab = 'anim';
    this.s.anim.source = 'file';
    this.s.anim.clipIndex = 0;
    this.suggestMotion();
    this.change(true);
  }

  /** A starting motion that keeps the object readable, until one is chosen by hand. */
  private suggestMotion() {
    if (this.motionPicked) return;
    const a = this.s.anim;
    if (a.source === 'shape') a.motion = ['donut', 'cube', 'gem', 'knot'].includes(a.shape) ? 'tumble' : 'spin';
    else if (a.source === 'text') a.motion = 'swing';
    else a.motion = /\.(svg|png|jpe?g|webp|gif|mp4|webm|mov)$/i.test(this.file?.name ?? '') ? 'swing' : 'spin';
  }

  expand(on = !this.root.classList.contains('full')) {
    this.root.classList.toggle('full', on);
    document.documentElement.classList.toggle('locked', on);
    this.q('#expand').textContent = on ? 'Close' : 'Full screen';
    if (!on) { this.root.classList.remove('bare'); this.q('#bare').textContent = 'Hide controls'; }
    this.fit();
  }

  private togglePlay() {
    if (this.s.tab !== 'clock') this.playing = !this.playing;
    else if (this.s.clock.mode !== 'clock') {
      if (this.s.clock.mode === 'countdown' && this.timer.elapsed >= countdownTotal(this.s.clock)) this.timer.reset();
      if (this.timer.running) this.timer.pause(); else this.timer.start();
    }
    this.syncTransport();
  }

  private syncTransport() {
    const object = this.s.tab === 'anim', video = this.s.tab === 'video' && !!this.clip, anim = object || video;
    const timed = this.s.tab === 'clock' && this.s.clock.mode !== 'clock';
    this.q('.transport').classList.toggle('idle', !anim && !timed);
    this.q('#play').hidden = !anim && !timed;
    this.q('#reset').hidden = !timed;
    this.q('#scrub').hidden = !anim;
    this.q('#time').hidden = !anim;
    const running = anim ? this.playing : this.timer.running;
    const over = timed && this.s.clock.mode === 'countdown' && this.timer.elapsed >= countdownTotal(this.s.clock) && this.timer.elapsed > 0;
    this.q('#play').textContent = anim ? (running ? 'Pause' : 'Play') : over ? 'Restart' : running ? 'Pause' : this.timer.elapsed > 0 ? 'Resume' : 'Start';
    this.canvas.setAttribute('aria-label', video ? 'Video drawn with characters. Press space to play or pause.' : object ? 'Animated object drawn with characters. Press space to play or pause.' : 'Clock drawn with code characters');
    this.canvas.classList.toggle('grab', object);
    if (this.subject?.play) this.subject.play(object && this.playing && !this.exporting && this.view === 'art');
    this.holdClip();
  }

  private fit() {
    const st = this.q('.stage'), [W, H] = this.frameSize();
    const k = Math.min(st.clientWidth / W, st.clientHeight / H);
    if (!(k > 0)) return;
    const w = Math.floor(W * k), hh = Math.floor(H * k), dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.style.width = `${w}px`; this.canvas.style.height = `${hh}px`;
    const s = Math.min(1, (w * dpr) / W);
    const cw = Math.round(W * s), ch = Math.round(H * s);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; this.version++; }
  }

  // ---------- objects ----------
  private async loadSubject() {
    const a = this.s.anim;
    const key = a.source === 'shape' ? `s:${a.shape}` : a.source === 'text' ? `t:${a.word}:${a.depth}` : this.file ? `f:${this.files.map((f) => `${f.name}:${f.size}:${f.lastModified}`).join('|')}:${a.depth}` : '';
    if (!key || key === this.subjectKey) return;
    const turn = ++this.loading;
    const before = this.subjectKey;
    this.subjectKey = key;
    const busy = this.q('#busy');
    const slow = setTimeout(() => { busy.hidden = false; }, 150);
    try {
      const [o, r] = await Promise.all([import('../three/objects'), import('../three/ascii')]);
      this.ascii ??= new r.AsciiRenderer();
      const made = a.source === 'shape' ? o.makeShape(a.shape) : a.source === 'text' ? o.makeText(a.word, a.depth) : await o.loadFiles(this.files, a.depth);
      if (turn !== this.loading) { o.disposeSubject(made); return; }
      this.ascii.setSubject(made);
      this.subject = made;
      if (made.note && a.source === 'file') this.say(made.note);
      if (made.mediaLength) a.duration = Math.min(20, Math.max(2, Math.round(made.mediaLength))); // loop with the clip
      this.version++;
      this.panels.forEach((p) => p.sync());
      this.syncTransport();
      this.codeKey = '';
      this.queueCode();
    } catch (e) {
      if (turn !== this.loading) return;
      this.subjectKey = before;
      console.error(e);
      const msg = e instanceof Error && /webgl/i.test(e.message) ? 'This browser has WebGL turned off, which 3D objects need.' : a.source === 'file' && !(e instanceof Error && /[.!]$/.test(e.message)) ? 'That file could not be read. It may be damaged or use a feature this tool does not support.' : (e as Error).message;
      this.say(msg, true);
      if (a.source === 'file') { this.files = []; a.source = 'shape'; this.change(true); }
    } finally {
      clearTimeout(slow);
      if (turn === this.loading) busy.hidden = true;
    }
  }
  private code() { return sample(this.s.anim.codeSource, this.s.anim.code); }

  // ---------- video ----------
  private videoKit() {
    // a failed download must not stick: the next try may work
    this.kit ??= import('../video').then((m) => { this.framer = new m.VideoFramer(); this.version++; return m; }, (e) => { this.kit = null; throw e; });
    return this.kit;
  }
  private videoCode() { return sample(this.s.video.codeSource, this.s.video.code); }

  /** Opens a video. One longer than the limit goes to the trimmer first. */
  async takeVideo(file: File) {
    if (this.exporting) { this.say('Wait for the export to finish, or cancel it.'); return; }
    this.opens++;
    this.trimming?.abort(); // a new video replaces the one being trimmed
    this.s.tab = 'video';
    this.change(true);
    const turn = ++this.opening, busy = this.q('#busy');
    busy.textContent = 'Opening video';
    busy.hidden = false;
    let long = false, opened = false;
    try {
      const kit = await this.videoKit();
      const clip = await kit.openVideo(file);
      if (turn !== this.opening) { clip.dispose(); return; }
      this.clip?.dispose();
      this.clip = clip;
      clip.el.addEventListener('seeked', () => { this.painted = ''; });
      this.trim = { start: 0, length: Math.min(MAX_CLIP, clip.meta.duration) };
      this.levels = { lo: 0, hi: 1 };
      this.playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.needTrim = false;
      busy.hidden = true;
      long = clip.meta.duration > MAX_CLIP + 0.1;
      opened = true;
    } catch (e) {
      if (turn !== this.opening) return;
      console.error(e);
      this.say(e instanceof Error && /[.!]$/.test(e.message) ? e.message : 'That video could not be opened. It may be damaged, or in a format this browser cannot play.', true);
    } finally {
      this.opens--;
      if (turn === this.opening) { busy.hidden = true; busy.textContent = 'Loading object'; }
    }
    if (turn !== this.opening) return;
    if (!opened) { this.change(); return; } // the video from before is still there, and may still need its part chosen
    // the trimmer covers the studio, so it waits if another tab was opened meanwhile
    if (long && this.s.tab === 'video') await this.chooseClip(false);
    else { this.needTrim = long; await this.useClip(); }
  }

  /** The trimming screen: which part of the video to convert. */
  private async chooseClip(canCancel: boolean) {
    const clip = this.clip;
    if (!clip || this.trimming || this.exporting || this.opens) return;
    const stop = this.trimming = new AbortController();
    this.holdClip();
    try {
      const kit = await this.videoKit();
      if (stop.signal.aborted) return;
      const r = await kit.openTrimmer(this.q('#work'), { clip, ...this.trim, max: MAX_CLIP, min: Math.min(MIN_CLIP, clip.meta.duration), canCancel, signal: stop.signal });
      if (clip !== this.clip) return;
      if (!r && !canCancel && stop.signal.aborted) this.needTrim = true;
      if (r) this.trim = { start: Math.max(0, r.start), length: Math.min(MAX_CLIP, r.length, clip.meta.duration - Math.max(0, r.start)) };
    } finally {
      this.trimming = null;
      if (clip === this.clip) await this.useClip();
    }
  }

  /** Starts showing the chosen part, and measures how bright it is so dull footage still uses every character. */
  private async useClip() {
    const clip = this.clip;
    if (!clip) return;
    const { start, length } = this.trim;
    this.seekClip(0);
    this.change();
    const job = this.measuring = (async () => {
      try {
        const kit = await this.videoKit();
        const shots = await clip.sample(start, length, 10, 96, 54);
        if (clip === this.clip && this.trim.start === start && this.trim.length === length) { this.levels = kit.measureLevels(shots); this.version++; }
      } catch (e) { if ((e as Error).name !== 'AbortError') console.error(e); }
    })();
    await job;
  }

  private seekClip(t: number) {
    const c = this.clip;
    if (!c) return;
    c.el.currentTime = Math.min(c.meta.duration - 0.001, this.trim.start + Math.max(0, Math.min(t, this.trim.length - 0.001)));
    this.framer?.reset();
    this.painted = '';
  }

  /** Keeps the video itself in step with the studio: playing only while its characters are on screen. */
  private holdClip() {
    const el = this.clip?.el;
    if (!el || this.trimming) return;
    el.muted = !this.previewSound;
    const on = this.s.tab === 'video' && this.playing && this.visible && !this.exporting && !document.hidden;
    if (!on && !el.paused) el.pause();
    else if (on && el.paused && !el.seeking) void el.play().catch((e: Error) => {
      if (e?.name !== 'NotAllowedError') return; // anything else is just a pause that came first
      if (!el.muted) { this.previewSound = false; this.change(); } else { this.playing = false; this.syncTransport(); }
    });
  }

  private drawClip() {
    const c = this.clip, f = this.framer;
    if (!c || !f || this.trimming) return;
    const el = c.el, { start, length } = this.trim;
    if (this.playing && (el.ended || el.currentTime >= start + length - 0.01 || el.currentTime < start - 0.05)) this.seekClip(0);
    this.holdClip();
    if (el.readyState < 2 || el.seeking) return;
    const key = `v${this.version}|${el.currentTime}`;
    if (key === this.painted) return;
    const v = this.s.video, [W, H] = this.frameSize();
    const g = f.grid(el, v, W, H, this.levels, this.videoCode());
    if (!g) return;
    this.painted = key;
    this.painter.paint(this.canvas, g, { bg: v.bg, glow: v.glow, font: v.font, weight: v.bold ? 700 : 400 });
    const t = Math.max(0, Math.min(length, el.currentTime - start));
    this.q<HTMLInputElement>('#scrub').value = String(Math.round((t / length) * 1000));
    this.q('#time').textContent = `${t.toFixed(1)} / ${length.toFixed(1)} s`;
  }

  // ---------- drawing ----------
  private loop(now: number) {
    requestAnimationFrame((n) => this.loop(n));
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (!this.visible || this.exporting || document.hidden || this.view === 'code') { this.holdClip(); return; }
    if (this.s.tab === 'video') this.drawClip();
    else if (this.s.tab === 'clock') {
      const c = this.s.clock, el = this.timer.elapsed, date = new Date();
      const t = clockText(c, date, el), hide = hiddenPart(c, date.getTime(), el);
      const key = `c${this.version}|${t}|${hide}`;
      if (key === this.painted) return;
      this.painted = key;
      this.painter.paint(this.canvas, clockFrame(c, t, hide), { bg: c.bg, glow: c.glow, font: c.font, weight: c.bold ? 700 : 400 });
      if (c.mode === 'countdown') this.syncTransport();
    } else if (this.ascii && this.subject) {
      const a = this.s.anim;
      if (this.playing) {
        this.t = (this.t + dt) % a.duration;
        if (this.subject.seek && !this.subject.play) void this.subject.seek(this.t);
      }
      if (this.t >= a.duration) this.t = 0;
      const key = `a${this.version}|${this.t}`;
      const moving = this.subject.flat && this.subject.mediaLength;
      if (key === this.painted && !moving) return;
      this.painted = key;
      this.painter.paint(this.canvas, this.ascii.frame(a, this.t, this.code()), { bg: a.bg, glow: a.glow, font: a.font, weight: a.bold ? 700 : 400 });
      this.q<HTMLInputElement>('#scrub').value = String(Math.round((this.t / a.duration) * 1000));
      this.q('#time').textContent = `${this.t.toFixed(1)} / ${a.duration} s`;
    }
  }

  // ---------- output ----------
  private async saveVideo() {
    if (this.exporting || this.trimming) return;
    const tab = this.s.tab, st: State = structuredClone(this.s);
    const clip = this.clip;
    if (tab === 'video' && !clip) { this.say('Choose a video first.'); return; }
    if (tab === 'video' && this.opens) { this.say('Wait for the video to open.'); return; }
    if (tab === 'anim' && !(this.ascii && this.subject)) return;
    this.exporting = new AbortController();
    const box = this.q('#progress'), bar = this.q<HTMLProgressElement>('#bar'), label = this.q('#plabel');
    box.hidden = false; bar.value = 0; label.textContent = 'Rendering 0%';
    this.syncTransport();
    const [width, height] = this.frameSize();
    const painter = new Painter();
    const start = Date.now(), base = this.timer.elapsed, code = this.code();
    try {
      await loadFonts();
      if (tab === 'video' && clip) {
        const kit = await this.videoKit(), framer = new kit.VideoFramer(), v = st.video, trim = { ...this.trim }, text = this.videoCode();
        await this.measuring; // an export started straight after opening would otherwise be flatter than the preview
        const levels = this.levels;
        const signal = this.exporting.signal;
        const r = await kit.exportClip({
          width, height, fps: this.fps, length: trim.length, prefer: this.format, signal,
          frames: clip.frames(trim.start, trim.length, this.fps, signal),
          draw: (cv, fr) => { const g = framer.grid(fr.image, v, width, height, levels, text); if (g) painter.paint(cv, g, { bg: v.bg, glow: v.glow, font: v.font, weight: v.bold ? 700 : 400 }); },
          audio: v.sound && clip.meta.hasAudio ? { file: clip.file, ...trim } : null,
          onProgress: (p) => { bar.value = p; label.textContent = `Rendering ${Math.round(p * 100)}%`; },
        });
        const name = `ascii-${clip.meta.name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-').slice(0, 40) || 'video'}.${r.ext}`;
        download(r.blob, name);
        this.lastExport = r.blob;
        const size = `${(r.blob.size / 1e6).toFixed(1)} MB`;
        this.say([r.ext === this.format ? `Saved ${name}, ${size}.` : `This browser cannot make ${this.format.toUpperCase()}, so it saved ${name} instead.`, r.audioNote ?? ''].join(' ').trim());
        return;
      }
      const r = await exportVideo({
        width, height, fps: this.fps, seconds: tab === 'clock' ? st.clock.clip : st.anim.duration, prefer: this.format, signal: this.exporting.signal,
        onProgress: (p) => { bar.value = p; label.textContent = `Rendering ${Math.round(p * 100)}%`; },
        draw: async (cv, _i, t) => {
          if (tab === 'clock') {
            const c = st.clock, el = base + t * 1000;
            painter.paint(cv, clockFrame(c, clockText(c, new Date(start + t * 1000), el), hiddenPart(c, start + t * 1000, el)), { bg: c.bg, glow: c.glow, font: c.font, weight: c.bold ? 700 : 400 });
          } else {
            await this.subject?.seek?.(t);
            painter.paint(cv, this.ascii!.frame(st.anim, t, code), { bg: st.anim.bg, glow: st.anim.glow, font: st.anim.font, weight: st.anim.bold ? 700 : 400 });
          }
        },
      });
      const name = `${tab === 'clock' ? 'code-' + st.clock.mode : 'ascii-' + (st.anim.source === 'shape' ? st.anim.shape : st.anim.source)}.${r.ext}`;
      download(r.blob, name);
      this.lastExport = r.blob;
      this.say(r.ext === this.format ? `Saved ${name}, ${(r.blob.size / 1e6).toFixed(1)} MB` : `This browser cannot make ${this.format.toUpperCase()}, so it saved ${name} instead.`);
    } catch (e) {
      if ((e as Error).name === 'AbortError') this.say('Export cancelled');
      else { console.error(e); this.say(`Export failed: ${(e as Error).message}`, true); }
    } finally {
      this.exporting = null;
      box.hidden = true;
      this.version++;
      this.syncTransport();
    }
  }
  /** Saves the clip as a program that plays it in a terminal. */
  private async saveTerminal(lang: 'python' | 'javascript') {
    if (this.exporting || this.trimming) return;
    const clip = this.clip;
    if (!clip) { this.say('Choose a video first.'); return; }
    if (this.opens) { this.say('Wait for the video to open.'); return; }
    const stop = this.exporting = new AbortController();
    const box = this.q('#progress'), bar = this.q<HTMLProgressElement>('#bar'), label = this.q('#plabel');
    box.hidden = false; bar.value = 0; label.textContent = 'Reading 0%';
    this.syncTransport();
    try {
      const kit = await this.videoKit(), framer = new kit.VideoFramer();
      const v = structuredClone(this.s.video), trim = { ...this.trim }, text = this.videoCode(), [W, H] = this.frameSize();
      await this.measuring;
      const levels = this.levels, cols = this.termWidth, rows = Math.max(1, Math.round((H / W) * cols * TERMINAL_CELL));
      // a terminal redraws whole screens of text, and more than 30 a second only makes the file bigger
      const fps = Math.min(30, Math.max(1, Math.round(clip.meta.fps))), total = Math.round(trim.length * fps);
      const pack = new kit.TerminalPacker(cols, rows, fps, v.color !== 'one', hexToRgb(v.ink), hexToRgb(v.bg));
      let done = 0;
      for await (const fr of clip.frames(trim.start, trim.length, fps, stop.signal)) {
        try { const g = framer.grid(fr.image, v, W, H, levels, text, [cols, rows]); if (g) pack.add(g); } finally { fr.close(); }
        bar.value = ++done / total; label.textContent = `Reading ${Math.round((done / total) * 100)}%`;
        if (done % 8 === 0) await new Promise((r) => setTimeout(r)); // keep the page responsive
      }
      if (done < total) throw new Error('The video stopped before the clip was finished.');
      const prog = kit.terminalProgram(lang, await pack.finish(), clip.meta.name);
      const blob = new Blob([prog.text], { type: 'text/plain' });
      download(blob, prog.name);
      this.lastExport = blob;
      this.say(`Saved ${prog.name}, ${(blob.size / 1e6).toFixed(1)} MB. To play it, type: ${prog.run}`);
    } catch (e) {
      if ((e as Error).name === 'AbortError') this.say('Export cancelled');
      else { console.error(e); this.say(`That did not work: ${(e as Error).message}`, true); }
    } finally {
      this.exporting = null;
      box.hidden = true;
      this.version++;
      this.syncTransport();
    }
  }
  /** last finished export, kept for checks */
  lastExport: Blob | null = null;

  // ---------- code files ----------
  private hasCode() { return this.s.tab === 'anim' || (this.s.tab === 'clock' && this.s.clock.source === 'site'); }
  private setView(v: 'art' | 'code') {
    this.view = v;
    this.syncView();
    this.syncTransport();
    this.painted = '';
    if (v === 'code') this.queueCode(0);
    this.fit();
  }
  private syncView() {
    if (!this.hasCode()) this.view = 'art';
    const code = this.view === 'code', anim = this.s.tab === 'anim';
    this.q('.views').hidden = !this.hasCode();
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === this.view));
    this.q('#work').classList.toggle('reading', code && !anim);
    this.q('.codetools').hidden = !code;
    this.q('#lang').hidden = !anim;
    this.q('#codeview').hidden = !code;
    const empty = this.s.tab === 'video' && !this.clip;
    this.q('#vdrop').hidden = !empty;
    this.canvas.hidden = code || empty;
    this.q('.transport').hidden = code;
    if (code && !anim) { this.codeKey = ''; this.box.set(sample('site', '')); this.codeFile = { name: 'clock-mask.ts', head: sample('site', ''), data: '', tail: '', run: '' }; }
    if (code && anim) this.queueCode();
  }
  private queueCode(wait = 350) {
    if (this.view !== 'code' || this.s.tab !== 'anim') return;
    clearTimeout(this.codeTimer);
    this.codeTimer = window.setTimeout(() => void this.buildCode(), wait);
  }
  private title() {
    const a = this.s.anim;
    return a.source === 'shape' ? a.shape : a.source === 'text' ? a.word.replace(/\\n/g, ' ') || 'words' : this.file?.name ?? 'object';
  }
  /** One at a time, so a background refresh can never cancel a download. */
  private buildCode(): Promise<CodeFile | null> {
    const next = this.codeChain.then(() => this.buildCodeNow());
    this.codeChain = next;
    return next;
  }
  private codeChain: Promise<unknown> = Promise.resolve();
  private async buildCodeNow(): Promise<CodeFile | null> {
    if (!this.ascii || !this.subject) return null;
    const a = structuredClone(this.s.anim), key = JSON.stringify(a) + this.lang + this.subjectKey;
    if (key === this.codeKey && this.codeFile) return this.codeFile;
    try {
      const { makeCode } = await import('../codegen');
      const { baked, range, ramp } = await this.ascii.export(a);
      const file = await makeCode(this.lang, { baked, a, range, ramp, code: this.code(), title: this.title() });
      this.codeFile = file;
      this.codeKey = key;
      const kb = Math.max(1, Math.round((file.data.length) / 1024));
      const note = this.lang === 'c' ? `/* ... ${kb} KB of points, triangles and colours for this object. Included in Copy and Download. ... */\n`
        : this.lang === 'python' ? `DATA = "..."  # ${kb} KB for this object. Included in Copy and Download.\n` : `const DATA = "..."; // ${kb} KB for this object. Included in Copy and Download.\n`;
      if (this.view === 'code' && this.s.tab === 'anim') this.box.set(file.head + note + file.tail);
      return file;
    } catch (e) {
      console.error(e);
      this.say(e instanceof Error && /\.$/.test(e.message) ? e.message : 'The code for this object could not be made.', true);
      return null;
    }
  }
  private async currentCode() { return this.s.tab === 'anim' ? this.buildCode() : this.codeFile; }
  private async downloadCode() {
    const f = await this.currentCode();
    if (!f) return;
    download(new Blob([f.head + f.data + f.tail], { type: 'text/plain' }), f.name);
    this.say(f.run ? `Saved ${f.name}. Open it in VS Code, then run: ${f.run}` : `Saved ${f.name}`);
  }

  private async savePng() {
    const tab = this.s.tab, [w, hh] = this.frameSize(), cv = document.createElement('canvas');
    cv.width = w; cv.height = hh;
    await loadFonts();
    if (tab === 'video') {
      const c = this.clip, v = this.s.video;
      if (!c || c.el.readyState < 2) { this.say('Choose a video first.'); return; }
      await this.measuring;
      const g = new (await this.videoKit()).VideoFramer().grid(c.el, v, w, hh, this.levels, this.videoCode());
      if (!g) return;
      new Painter().paint(cv, g, { bg: v.bg, glow: v.glow, font: v.font, weight: v.bold ? 700 : 400 });
    } else if (tab === 'clock') {
      const c = this.s.clock;
      new Painter().paint(cv, clockFrame(c, clockText(c, new Date(), this.timer.elapsed)), { bg: c.bg, glow: c.glow, font: c.font, weight: c.bold ? 700 : 400 });
    } else if (this.ascii && this.subject) {
      const a = this.s.anim;
      new Painter().paint(cv, this.ascii.frame(a, this.t, this.code()), { bg: a.bg, glow: a.glow, font: a.font, weight: a.bold ? 700 : 400 });
    } else return;
    cv.toBlob((b) => { if (b) { download(b, `${tab === 'clock' ? 'code-clock' : tab === 'video' ? 'ascii-video-frame' : 'ascii-frame'}.png`); this.say('Saved PNG'); } });
  }

  private link(page: string) {
    const { hash, trimmed } = encode(this.s);
    const u = new URL(page, document.baseURI);
    u.hash = hash;
    return { url: u.href, trimmed };
  }
  private async copy(textValue: string, ok: string) {
    try { await navigator.clipboard.writeText(textValue); this.say(ok); } catch { window.prompt('Copy this:', textValue); }
  }
  private async copyLink() {
    const { url, trimmed } = this.link('./');
    const file = this.s.tab === 'anim' && this.s.anim.source === 'file';
    await this.copy(url, this.s.tab === 'video' ? (trimmed ? 'Link copied, without your video or your text: the text is too long for a link.' : 'Link copied. Your video stays on your device, so the link carries only the look.') : file ? 'Link copied. Your file stays on your device, so the link shows a shape instead.' : trimmed ? 'Link copied, without your text: it is too long for a link.' : 'Link copied');
  }
  private async copyEmbed() {
    const { url } = this.link('./embed.html');
    const [w, hh] = this.frameSize();
    await this.copy(`<iframe src="${url}" style="width:100%;aspect-ratio:${w}/${hh};border:0" loading="lazy" title="Code art"></iframe>`, 'Embed code copied');
  }

  private sayTimer = 0;
  private say(msg: string, bad = false) {
    const t = this.q('#toast');
    t.textContent = msg;
    t.classList.toggle('bad', bad);
    t.hidden = false;
    clearTimeout(this.sayTimer);
    this.sayTimer = window.setTimeout(() => { t.hidden = true; }, bad ? 8000 : 4500);
  }
}
