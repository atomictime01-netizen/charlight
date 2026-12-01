const two = (n: number) => String(n).padStart(2, '0');

export interface TimeFormat { h24: boolean; seconds: boolean; ampm: boolean }

export function formatClock(d: Date, f: TimeFormat): string {
  const h = d.getHours();
  const hh = f.h24 ? h : h % 12 || 12;
  let s = `${two(hh)}:${two(d.getMinutes())}`;
  if (f.seconds) s += `:${two(d.getSeconds())}`;
  if (!f.h24 && f.ampm) s += h < 12 ? ' AM' : ' PM';
  return s;
}

/** Durations. Hours are capped at 99 so the layout never changes width. */
export function formatDuration(ms: number, roundUp: boolean): string {
  const max = 99 * 3600 + 59 * 60 + 59;
  const raw = Math.max(0, ms) / 1000;
  const t = Math.min(max, roundUp ? Math.ceil(raw) : Math.floor(raw));
  return `${two(Math.floor(t / 3600))}:${two(Math.floor(t / 60) % 60)}:${two(t % 60)}`;
}

/** Wall-clock based stopwatch: stays right even if the tab sleeps. */
export class Stopwatch {
  private base = 0;
  private startedAt: number | null = null;
  private now: () => number;
  constructor(now: () => number = () => performance.timeOrigin + performance.now()) { this.now = now; }
  get running() { return this.startedAt !== null; }
  get elapsed() { return this.base + (this.startedAt === null ? 0 : this.now() - this.startedAt); }
  start() { if (this.startedAt === null) this.startedAt = this.now(); }
  pause() { this.base = this.elapsed; this.startedAt = null; }
  reset() { this.base = 0; this.startedAt = null; }
}
