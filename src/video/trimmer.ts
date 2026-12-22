import { h } from '../ui/controls';
import type { TrimRequest, TrimResult } from './types';
import './trimmer.css';

type Part = 'body' | 'start' | 'end';
type StripName = 'whole' | 'near';
interface Drag { strip: StripName; part: Part; id: number; x: number; downX: number; moved: boolean; grab: number; s0: number; e0: number }

const ATTRS = ['style', 'class', 'hidden', 'controls', 'playsinline', 'preload', 'aria-label', 'tabindex'];
/** narrowest the chosen part is drawn on the whole-video strip, px */
const THUMB = 28;
/** how close to the end of the close-up strip a drag starts scrolling it, px */
const EDGE = 28;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const snap = (v: number) => Math.round(v * 10) / 10;
const exact = (v: number) => Math.round(v * 1e6) / 1e6;
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

function clock(t: number, digits = 1): string {
  const u = 10 ** digits, n = Math.round(t * u), s = Math.floor(n / u);
  const p2 = (v: number) => String(v).padStart(2, '0');
  const hr = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return `${hr ? `${hr}:${p2(m)}` : m}:${p2(s % 60)}${digits ? `.${n % u}` : ''}`;
}
function spoken(t: number): string {
  const n = snap(t), hr = Math.floor(n / 3600), m = Math.floor(n / 60) % 60, s = snap(n % 60);
  return [hr && plural(hr, 'hour'), m && plural(m, 'minute'), (s || n < 60) && plural(s, 'second')].filter(Boolean).join(' ');
}

/** Pictures for the close-up strip, read one at a time from a second copy of the video so playback is left alone. */
function frameGrabber(src: string, height: number, onFrame: () => void) {
  const v = h('video', { playsinline: '', preload: 'auto' }), got = new Map<number, HTMLCanvasElement>();
  let want: number[] = [], now: number | null = null, dead = !src;
  const next = () => {
    if (dead || now !== null || v.readyState < 1) return;
    const t = want.find((w) => !got.has(w));
    if (t === undefined) return;
    now = t; v.currentTime = t;
  };
  v.muted = true;
  v.addEventListener('loadedmetadata', next);
  v.addEventListener('error', () => { dead = true; });
  v.addEventListener('seeked', () => {
    if (dead || now === null) return;
    const c = h('canvas', { width: String(Math.max(1, Math.round((height * v.videoWidth) / (v.videoHeight || 1)))), height: String(height) });
    try { c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height); } catch { dead = true; return; }
    got.set(now, c); now = null;
    if (got.size > 160) got.delete(got.keys().next().value!);
    onFrame(); next();
  });
  if (!dead) { v.src = src; v.load(); }
  return {
    get: (t: number) => got.get(t),
    ask(times: number[]) { want = times; next(); },
    close() { dead = true; got.clear(); if (src) { v.removeAttribute('src'); v.load(); } },
  };
}

let closeOpen: (() => void) | null = null;

/**
 * Covers host with a screen for choosing which part of a video to convert.
 * Resolves with the choice, or null when cancelled. Opening another one cancels the first.
 */
export function openTrimmer(host: HTMLElement, req: TrimRequest): Promise<TrimResult> {
  closeOpen?.();
  const { clip, canCancel } = req, { el, meta } = clip;
  const known = [meta.duration, el.duration].filter((d) => Number.isFinite(d) && d > 0);
  const D = known.length ? Math.min(...known) : req.max;
  const max = Math.min(req.max, D), min = Math.min(req.min, max);
  const span = max * 2, two = D > span * 1.25;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const aspect = clamp(meta.width / meta.height || 16 / 9, 0.6, 2.4);

  const len0 = clamp(req.length || max, min, max);
  let s = exact(clamp(req.start || 0, 0, D - len0)), e = Math.min(D, exact(s + len0));
  let view = 0, playing = !calm, held = false, want: number | null = null, drag: Drag | null = null;
  let settle = 0, raf = 0, last = 0, done = false;

  // ---- elements ----
  const maxText = plural(snap(req.max), 'second');
  const long = D > req.max, close = Math.abs(D - req.max) < 1;
  const lengthText = D < 60 ? plural(close || D < 10 ? snap(D) : Math.round(D), 'second') : clock(D, 0);
  const id = `trim${Math.random().toString(36).slice(2, 8)}`;
  const heading = h('h2', { id }, canCancel ? 'Trim the clip' : `Choose up to ${maxText}`);
  const intro = h('p', { id: `${id}d` },
    long ? `This video is ${lengthText} long. Charlight converts up to ${maxText} at a time, so pick the part you want.`
      : D - min < 0.05 ? 'This clip is too short to trim.' : 'Drag the ends to choose which part to convert.');
  const playBtn = h('button', { type: 'button', class: 'ghost trim-toggle' });
  const soundBtn = h('button', { type: 'button', class: 'ghost trim-sound' });
  const readout = h('p', { class: 'trim-read' });
  const live = h('p', { class: 'vh', role: 'status' });
  const okBtn = h('button', { type: 'button', class: 'solid trim-ok' }, 'Use this clip');
  const cancelBtn = h('button', { type: 'button', class: 'ghost trim-cancel' }, 'Cancel');

  const handle = (part: Part, label: string) =>
    h('div', { class: `trim-${part}`, 'data-part': part, role: 'slider', tabindex: '0', 'aria-label': label });
  const strip = (name: StripName, slim: boolean) => {
    const film = h('div', { class: 'trim-film' }), dimL = h('div', { class: 'trim-dim' }), dimR = h('div', { class: 'trim-dim' });
    const body = slim ? h('div', { class: 'trim-body', 'data-part': 'body' }) : handle('body', 'Chosen part');
    const head = h('div', { class: 'trim-head' });
    const from = h('span'), to = h('span');
    const track = h('div', { class: 'trim-track' }, film, dimL, dimR);
    const start = slim ? null : handle('start', 'Start'), end = slim ? null : handle('end', 'End');
    track.append(...(start ? [start, body, end!] : [body]), head);
    const root = h('div', { class: `trim-strip trim-${name}`, 'data-strip': name }, track);
    const labels = h('div', { class: 'trim-ends', 'aria-hidden': 'true' }, from, h('span', {}, two ? (name === 'whole' ? 'Whole video' : 'Close-up') : ''), to);
    return { root, track, film, dimL, dimR, body, start, end, head, from, to, labels, w: 1 };
  };
  const whole = strip('whole', two), near = two ? strip('near', false) : null;
  const fine = near ?? whole;
  const cells = near ? h('div', { class: 'trim-cells' }) : null;
  if (cells) near!.film.append(cells);

  const stage = h('div', { class: 'trim-view' });
  const root = h('div', { class: 'trim', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id, 'aria-describedby': `${id}d`, tabindex: '-1' },
    h('div', { class: 'trim-in' },
      h('div', { class: 'trim-top' }, heading, intro),
      stage,
      h('div', { class: 'trim-play' }, playBtn, soundBtn),
      h('div', { class: 'trim-time' }, whole.root, whole.labels, ...(near ? [near.root, near.labels] : [])),
      h('div', { class: 'trim-foot' }, readout, h('div', { class: 'trim-go' }, ...(canCancel ? [cancelBtn] : []), okBtn)),
      live));

  // ---- borrow the page and the video, remembering how they were ----
  const opener = document.activeElement as HTMLElement | null;
  const was = {
    parent: el.parentNode, next: el.nextSibling, attrs: ATTRS.map((a) => [a, el.getAttribute(a)] as const),
    muted: el.muted, loop: el.loop, time: el.currentTime,
    scroll: host.scrollTop, overflow: host.style.overflow,
  };
  const covered = [...host.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !c.inert && c !== el);
  for (const c of covered) c.inert = true;
  const scrolls = host.scrollHeight > host.clientHeight && /auto|scroll/.test(getComputedStyle(host).overflowY);
  if (scrolls) { host.scrollTop = 0; host.style.overflow = 'hidden'; }
  for (const a of ATTRS) el.removeAttribute(a);
  el.setAttribute('playsinline', ''); el.setAttribute('preload', 'auto'); el.setAttribute('aria-label', 'Your video');
  el.pause(); el.muted = true; el.loop = false;
  stage.append(el);
  host.append(root);

  // ---- video ----
  const pump = () => {
    if (done || want === null || el.seeking || el.readyState < 1) return;
    const t = want; want = null; el.currentTime = t;
  };
  const seek = (t: number) => { want = clamp(t, 0, Math.max(0, D - 0.01)); pump(); };
  const seekPart = (p: Part) => seek(p === 'end' ? Math.max(s, e - Math.max(0.02, 1 / (meta.fps || 25))) : s);
  const run = () => {
    el.play().catch((err: unknown) => {
      if (done || (err as Error)?.name === 'AbortError') return;
      playing = false; syncButtons();
    });
  };
  const hold = () => { clearTimeout(settle); held = true; el.pause(); };
  /** after the end has moved, plays the last two seconds first so the new end can be checked straight away */
  const release = (p: Part) => {
    clearTimeout(settle); held = false;
    if (!playing) return;
    seek(p === 'end' ? Math.max(s, e - 2) : s);
    run();
  };
  const loop = () => {
    if (!playing || held || want !== null || el.seeking || el.readyState < 1) return;
    if (el.ended) { seek(s); run(); } else if (el.currentTime >= e || el.currentTime < s - 0.15) seek(s);
  };
  const onPause = () => { if (playing && !held && el.paused && !el.ended) { playing = false; syncButtons(); } };
  const onPlay = () => { if (!playing && !held && !el.paused) { playing = true; syncButtons(); } };
  const toggle = () => {
    playing = !playing; clearTimeout(settle); held = false;
    if (playing) { if (el.currentTime >= e - 0.05 || el.currentTime < s) seek(s); run(); } else el.pause();
    syncButtons();
  };
  const events: [string, () => void][] = [['seeked', pump], ['loadedmetadata', pump], ['timeupdate', loop], ['ended', loop], ['pause', onPause], ['play', onPlay]];
  for (const [n, f] of events) el.addEventListener(n, f);

  function syncButtons() {
    playBtn.textContent = playing ? 'Pause' : 'Play';
    soundBtn.textContent = !meta.hasAudio ? 'No sound' : el.muted ? 'Turn sound on' : 'Turn sound off';
    soundBtn.disabled = !meta.hasAudio;
  }

  // ---- choosing ----
  const move = (v: number, len = e - s) => { s = exact(clamp(snap(v), 0, D - len)); e = Math.min(D, exact(s + len)); };
  const setStart = (v: number, e0 = e) => { s = clamp(snap(v), 0, D - min); e = exact(clamp(e0, s + min, Math.min(D, s + max))); };
  const setEnd = (v: number, s0 = s) => { e = clamp(snap(v), min, D); s = exact(clamp(s0, Math.max(0, e - max), e - min)); };

  const centred = () => clamp((s + e - span) / 2, 0, D - span);
  let target = 0;
  const follow = (at: 'now' | 'ease' | 'fit') => {
    if (!near) return;
    const pad = span * 0.2;
    if (at === 'fit' && s - view >= pad && view + span - e >= pad) { target = view; return; }
    target = centred();
    if (at === 'now' || calm) view = target;
  };

  // ---- drawing ----
  const px = (elm: HTMLElement, left: number, width?: number) => {
    elm.style.transform = `translateX(${left.toFixed(2)}px)`;
    if (width !== undefined) elm.style.width = `${Math.max(0, width).toFixed(2)}px`;
  };
  function drawStrip(k: typeof whole, from: number, len: number) {
    const pps = k.w / len;
    let l = (s - from) * pps, r = (e - from) * pps;
    // drawn wider than it is: slides like a scrollbar thumb, so it always covers the real position
    if (!k.start && r - l < THUMB) { l = (s / (D - (e - s) || 1)) * (k.w - THUMB); r = l + THUMB; }
    const cl = clamp(l, 0, k.w), cr = clamp(r, 0, k.w);
    px(k.dimL, 0, cl); px(k.dimR, cr, k.w - cr); px(k.body, cl, cr - cl);
    if (k.start && k.end) {
      px(k.start, l); px(k.end, r);
      k.start.classList.toggle('trim-off', l < -1 || l > k.w + 1); k.end.classList.toggle('trim-off', r < -1 || r > k.w + 1);
      k.track.style.setProperty('--inner', `${clamp((r - l) / 3, 0, 14).toFixed(1)}px`);
    }
    const now = (want ?? el.currentTime) - from;
    k.head.hidden = now < 0 || now > len;
    px(k.head, clamp(now * pps, 1, k.w - 1));
    k.from.textContent = clock(from, 0); k.to.textContent = clock(from + len, 0);
  }
  const aria = (k: HTMLElement, lo: number, hi: number, now: number, text: string) => {
    for (const [a, v] of [['valuemin', lo.toFixed(1)], ['valuemax', hi.toFixed(1)], ['valuenow', now.toFixed(1)], ['valuetext', text]]) k.setAttribute(`aria-${a}`, v);
  };
  let drawn = '';
  function draw() {
    const key = [s, e, view, whole.w, near?.w].join();
    drawStrip(whole, 0, D);
    if (near) drawStrip(near, view, span);
    if (key === drawn) return;
    drawn = key;
    const len = e - s;
    readout.replaceChildren(...[['Starts ', clock(s)], ['Ends ', clock(e)], ['', `${len.toFixed(1)} s`]].map(([t, v]) => h('span', {}, t, h('b', {}, v))));
    aria(fine.start!, 0, D - min, s, `Starts at ${spoken(s)}`);
    aria(fine.end!, min, D, e, `Ends at ${spoken(e)}`);
    aria(fine.body, 0, D - len, s, `Starts at ${spoken(s)}, ${spoken(len)} long`);
    drawCells();
  }

  // ---- pictures ----
  const dpr = Math.min(2, devicePixelRatio || 1);
  const grabber = near ? frameGrabber(el.currentSrc || el.src, Math.round(near.root.clientHeight * dpr) || 96, () => drawCells()) : null;
  const shown = new Map<number, HTMLElement>();
  let step = 0;
  function drawCells() {
    if (!near || !cells || !grabber || done) return;
    const n = clamp(Math.ceil(near.w / (near.root.clientHeight * aspect)), 4, 24);
    if (span / n !== step) { step = span / n; for (const c of shown.values()) c.remove(); shown.clear(); }
    const pps = near.w / span, a = Math.floor(view / step), b = Math.min(Math.ceil((view + span) / step), Math.ceil(D / step));
    const at = (k: number) => exact(Math.min((k + 0.5) * step, D - 0.05));
    px(cells, -view * pps);
    for (const [k, c] of shown) if (k < a || k >= b) { c.remove(); shown.delete(k); }
    const times: number[] = [];
    for (let k = a; k < b; k++) {
      let c = shown.get(k);
      if (!c) { c = h('div', { class: 'trim-cell' }); shown.set(k, c); cells.append(c); }
      c.style.left = `${k * step * pps}px`; c.style.width = `${step * pps + 0.5}px`;
      const pic = grabber.get(at(k));
      if (pic && c.firstChild !== pic) c.replaceChildren(pic);
      times.push(at(k));
    }
    const mid = (s + e) / 2;
    grabber.ask(times.sort((x, y) => Math.abs(x - mid) - Math.abs(y - mid)));
  }
  const stripH = whole.root.clientHeight || 48;
  const count = clamp(Math.ceil((whole.track.clientWidth || 600) / (stripH * aspect)), 4, 24);
  Promise.resolve().then(() => clip.thumbnails(count, Math.round(stripH * dpr))).then((pics) => {
    if (!done && pics.length) whole.film.replaceChildren(...pics);
  }, () => { /* the plain strip stays */ });

  // ---- pointer ----
  const timeAt = (k: typeof whole, x: number) => {
    const r = k.track.getBoundingClientRect();
    return (k === near ? view : 0) + ((x - r.left) / (r.width || 1)) * (k === near ? span : D);
  };
  function applyDrag() {
    const d = drag!, k = d.strip === 'near' ? near! : whole;
    if (d.strip === 'whole' && two) {
      const len = d.e0 - d.s0, room = Math.max(1, k.w - Math.max(THUMB, (k.w * len) / D));
      move(d.s0 + ((d.x - d.downX) / room) * (D - len), len);
      follow('now');
    } else {
      const t = timeAt(k, d.x) - d.grab;
      if (d.part === 'start') setStart(t, d.e0); else if (d.part === 'end') setEnd(t, d.s0); else move(t, d.e0 - d.s0);
    }
    seekPart(d.part);
  }
  const down = (k: typeof whole, name: StripName) => (ev: PointerEvent) => {
    if (drag || ev.button) return;
    const part = (ev.target as HTMLElement).dataset.part as Part | undefined;
    hold(); target = view;
    if (!part) move(timeAt(k, ev.clientX));
    const p = part ?? 'body';
    drag = {
      strip: name, part: p, id: ev.pointerId, x: ev.clientX, downX: ev.clientX, moved: false,
      grab: timeAt(k, ev.clientX) - (p === 'end' ? e : s), s0: s, e0: e,
    };
    k.root.setPointerCapture(ev.pointerId);
    root.classList.add('trim-dragging');
    fine[p]!.focus({ preventScroll: true });
    ev.preventDefault();
    if (name === 'whole') follow('now');
    seekPart(p);
  };
  const drags = (ev: PointerEvent) => {
    if (drag?.id !== ev.pointerId || ev.clientX === drag.x) return;
    drag.x = ev.clientX; drag.moved ||= Math.abs(drag.x - drag.downX) > 5;
    applyDrag();
  };
  const up = (ev: PointerEvent) => {
    if (drag?.id !== ev.pointerId) return;
    const p = drag.part; drag = null;
    root.classList.remove('trim-dragging');
    follow('fit'); release(p);
    live.textContent = `Starts at ${spoken(s)}, ends at ${spoken(e)}, ${spoken(e - s)} long`;
  };
  for (const [k, name] of [[whole, 'whole'], [near, 'near']] as const) {
    if (!k) continue;
    k.root.addEventListener('pointerdown', down(k, name));
    k.root.addEventListener('pointermove', drags);
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) k.root.addEventListener(n, up);
  }
  /** scrolls the close-up strip while a drag is held at its edge */
  const scrollView = (dt: number) => {
    if (drag?.strip === 'near' && drag.moved) {
      const r = near!.track.getBoundingClientRect(), a = r.left + EDGE - drag.x, b = drag.x - (r.right - EDGE);
      const push = a > 0 ? -(Math.min(1, a / 56) ** 2) : b > 0 ? Math.min(1, b / 56) ** 2 : 0, v = clamp(view + push * span * 0.5 * dt, 0, D - span);
      if (v !== view) { view = target = v; applyDrag(); }
    } else if (!drag && near && view !== target) {
      view += (target - view) * Math.min(1, dt * 14);
      if (Math.abs(target - view) < span / near.w / 2) view = target;
    }
  };

  // ---- keyboard ----
  const nudge = (p: Part, f: () => void) => {
    hold(); f(); follow('fit'); seekPart(p); draw();
    settle = window.setTimeout(() => release(p), 500);
  };
  const keys = (ev: KeyboardEvent) => {
    ev.stopPropagation();
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const at = ev.target as HTMLElement, part = at.dataset.part as Part | undefined;
    if (ev.key === 'Escape') { ev.preventDefault(); if (canCancel) finish(null); return; }
    if (ev.key === ' ' && !(at instanceof HTMLButtonElement)) { ev.preventDefault(); if (!ev.repeat) toggle(); return; }
    if (ev.key === 'Tab') {
      const stops = [...root.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')];
      const i = stops.indexOf(at), n = ev.shiftKey ? i - 1 : i + 1;
      if (i < 0 || n < 0 || n >= stops.length) { ev.preventDefault(); stops[ev.shiftKey ? stops.length - 1 : 0].focus(); }
      return;
    }
    if (!part || drag) return;
    const dir = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[ev.key], by = (ev.shiftKey ? 1 : 0.1) * (dir ?? 0);
    const go = (v: number) => (part === 'start' ? setStart(v) : part === 'end' ? setEnd(v) : move(v));
    const f = dir ? () => go((part === 'end' ? e : s) + by)
      : ev.key === 'PageUp' ? () => move(s + max) : ev.key === 'PageDown' ? () => move(s - max)
        : ev.key === 'Home' ? () => go(0) : ev.key === 'End' ? () => go(D) : null;
    if (f) { ev.preventDefault(); nudge(part, f); }
  };
  root.addEventListener('keydown', keys);
  let lastFocus: HTMLElement = root;
  const keepFocus = (ev: FocusEvent) => {
    const t = ev.target as HTMLElement;
    if (root.contains(t)) lastFocus = t; else if (root.offsetParent) lastFocus.focus({ preventScroll: true });
  };
  document.addEventListener('focusin', keepFocus);
  playBtn.addEventListener('click', toggle);
  soundBtn.addEventListener('click', () => { el.muted = !el.muted; syncButtons(); });
  okBtn.addEventListener('click', () => finish({ start: exact(s), length: Math.min(max, exact(e - s)) }));
  cancelBtn.addEventListener('click', () => finish(null));

  // ---- running ----
  const measure = () => { for (const k of [whole, near]) if (k) k.w = k.track.clientWidth || 1; draw(); };
  const sizes = new ResizeObserver(measure);
  sizes.observe(root);
  const tick = (t: number) => {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    loop(); scrollView(dt); draw();
    raf = requestAnimationFrame(tick);
  };

  let resolve!: (r: TrimResult) => void;
  const result = new Promise<TrimResult>((r) => { resolve = r; });
  const cancelNow = () => finish(null);
  function finish(r: TrimResult) {
    if (done) return;
    done = true; playing = false;
    if (closeOpen === cancelNow) closeOpen = null;
    cancelAnimationFrame(raf); clearTimeout(settle); sizes.disconnect(); grabber?.close();
    document.removeEventListener('focusin', keepFocus);
    for (const [n, f] of events) el.removeEventListener(n, f);
    el.pause(); el.muted = was.muted; el.loop = was.loop;
    for (const [a, v] of was.attrs) if (v === null) el.removeAttribute(a); else el.setAttribute(a, v);
    if (el.readyState > 0) el.currentTime = was.time;
    el.remove();
    if (was.parent?.isConnected) was.parent.insertBefore(el, was.next?.parentNode === was.parent ? was.next : null);
    root.remove();
    for (const c of covered) c.inert = false;
    if (scrolls) { host.style.overflow = was.overflow; host.scrollTop = was.scroll; }
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    req.signal?.removeEventListener('abort', cancelNow);
    document.removeEventListener('visibilitychange', onHide);
    resolve(r);
  }
  closeOpen = cancelNow;
  req.signal?.addEventListener('abort', cancelNow);
  // a page nobody is looking at stops drawing, so nothing would stop the sound at the end of the choice
  const onHide = () => { if (document.hidden && !el.paused) el.pause(); };
  document.addEventListener('visibilitychange', onHide);

  view = target = near ? centred() : 0;
  syncButtons(); measure();
  seek(s);
  if (playing) run();
  raf = requestAnimationFrame((t) => { last = t; tick(t); });
  fine.body.focus({ preventScroll: true });
  root.firstElementChild!.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  return result;
}
