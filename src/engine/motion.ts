export type Motion = 'spin' | 'tumble' | 'swing' | 'bounce' | 'float' | 'pulse' | 'still';
export interface Pose { rx: number; ry: number; rz: number; y: number; s: number }
const TAU = Math.PI * 2;

/** phase runs 0..1 across the clip. Whole turns only, so every clip loops without a jump. */
export function pose(m: Motion, phase: number, turns: number): Pose {
  const n = Math.max(1, Math.round(turns));
  const a = phase * n * TAU;
  const p: Pose = { rx: 0, ry: 0, rz: 0, y: 0, s: 1 };
  switch (m) {
    case 'spin': p.ry = a; break;
    case 'tumble': p.rx = a * 2; p.rz = a; break;
    case 'swing': p.ry = Math.sin(a) * 0.8; break;
    case 'bounce': p.ry = a; p.y = Math.abs(Math.sin(a)) * 0.45 - 0.22; break;
    case 'float': p.ry = Math.sin(a) * 0.35; p.rx = Math.cos(a) * 0.18; p.y = Math.sin(a) * 0.08; break;
    case 'pulse': p.ry = a; p.s = 1 + Math.sin(a * 2) * 0.08; break;
  }
  return p;
}

/** How far into a model's own animation we are. Fits a whole number of repeats into the clip. */
export function clipTime(phase: number, duration: number, clipLen: number, speed: number): number {
  if (clipLen <= 0) return 0;
  const reps = Math.max(1, Math.round((duration / clipLen) * speed));
  return ((phase * reps) % 1) * clipLen;
}
