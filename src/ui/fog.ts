import { hash } from '../engine/grid';

/** The soft grey behind the headline is made of characters too. */
export function startFog(cv: HTMLCanvasElement) {
  const ctx = cv.getContext('2d')!;
  const CW = 9, CH = 15;
  const chars = '.,-~:;=!*#$@{}()<>/\\+01';
  let cols = 0, rows = 0, on = true;
  const size = () => {
    const d = Math.min(2, devicePixelRatio || 1);
    cv.width = cv.clientWidth * d; cv.height = cv.clientHeight * d;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    cols = Math.ceil(cv.clientWidth / CW); rows = Math.ceil(cv.clientHeight / CH);
    draw(0);
  };
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const noise = (x: number, y: number, s: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), u = smooth(x - xi), v = smooth(y - yi);
    const n = (a: number, b: number) => hash(a * 131 + b * 7919, s);
    return (n(xi, yi) * (1 - u) + n(xi + 1, yi) * u) * (1 - v) + (n(xi, yi + 1) * (1 - u) + n(xi + 1, yi + 1) * u) * v;
  };
  const draw = (t: number) => {
    ctx.clearRect(0, 0, cv.clientWidth, cv.clientHeight);
    ctx.font = '12px "JetBrains Mono", monospace';
    ctx.fillStyle = '#3b3f46';
    const levels: [number, number, number][][] = Array.from({ length: 7 }, () => []);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = c / cols - 0.5, y = r / rows;
      // clear in the middle where the words are, thicker at the sides and towards the window
      const open = Math.min(1, Math.max(0, Math.abs(x) * 2.5 - 0.55) + Math.max(0, y - 0.62) * 1.6);
      if (open <= 0) continue;
      const f = noise(c * 0.035 + t * 0.12, r * 0.06 - t * 0.05, 1) * 0.65 + noise(c * 0.09 - t * 0.1, r * 0.14, 2) * 0.35;
      const l = Math.floor(Math.max(0, f - 0.36) * open * 18);
      if (l > 0) levels[Math.min(6, l)].push([c * CW, r * CH + 12, Math.floor(hash(r * cols + c) * chars.length)]);
    }
    levels.forEach((list, l) => { ctx.globalAlpha = l * 0.045; for (const [x, y, k] of list) ctx.fillText(chars[k], x, y); });
    ctx.globalAlpha = 1;
  };
  new ResizeObserver(size).observe(cv);
  void document.fonts.load('12px "JetBrains Mono"').then(() => draw(0));
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  new IntersectionObserver((e) => { on = e[0].isIntersecting; }).observe(cv);
  setInterval(() => { if (on && !document.hidden) draw(performance.now() / 1000); }, 125);
}
