import './fonts';
import { clockFrame, clockText, hiddenPart } from './clock';
import { Painter } from './engine/painter';
import { Stopwatch } from './engine/time';
import { sample } from './samples';
import { MONO_FONTS, decode, sizeOf } from './state';

const s = decode(location.hash);
if (s.tab === 'video') s.tab = 'anim'; // a video never travels in a link, so there is nothing of it to show here
const cv = document.querySelector('canvas')!;
const painter = new Painter();
const timer = new Stopwatch();
timer.start(); // embedded timers begin when the page opens
const look = s.tab === 'clock' ? s.clock : s.anim;
document.body.style.background = look.bg;
let dirty = 0;
const fit = () => {
  const [W, H] = sizeOf(look), k = Math.min(innerWidth / W, innerHeight / H);
  cv.style.width = `${W * k}px`; cv.style.height = `${H * k}px`;
  const q = Math.min(1, k * Math.min(2, devicePixelRatio));
  cv.width = Math.max(1, Math.round(W * q)); cv.height = Math.max(1, Math.round(H * q));
  dirty++;
};
addEventListener('resize', fit);
fit();
void Promise.all(MONO_FONTS.flatMap((f) => [document.fonts.load(`400 16px "${f}"`), document.fonts.load(`700 16px "${f}"`)])).then(() => { dirty++; });

if (s.tab === 'clock') {
  const c = s.clock;
  let last = '';
  const tick = () => {
    requestAnimationFrame(tick);
    const now = new Date(), el = timer.elapsed, t = clockText(c, now, el), hide = hiddenPart(c, now.getTime(), el);
    const key = `${dirty}${t}${hide}`;
    if (key === last) return;
    last = key;
    painter.paint(cv, clockFrame(c, t, hide), { bg: c.bg, glow: c.glow, font: c.font, weight: c.bold ? 700 : 400 });
  };
  tick();
} else {
  const a = s.anim;
  const [o, r] = await Promise.all([import('./three/objects'), import('./three/ascii')]);
  const ascii = new r.AsciiRenderer();
  ascii.setSubject(a.source === 'text' ? o.makeText(a.word, a.depth) : o.makeShape(a.shape));
  const code = sample(a.codeSource, a.code), begin = performance.now();
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let shown = -1;
  const tick = () => {
    if (!still) requestAnimationFrame(tick); else if (shown !== dirty) requestAnimationFrame(tick);
    shown = dirty;
    const t = still ? a.duration * 0.6 : ((performance.now() - begin) / 1000) % a.duration;
    painter.paint(cv, ascii.frame(a, t, code), { bg: a.bg, glow: a.glow, font: a.font, weight: a.bold ? 700 : 400 });
  };
  tick();
  if (still) addEventListener('resize', tick);
}
