export type Pt = [number, number];
export interface Outline { outer: Pt[]; holes: Pt[][] }

/** Marching squares over an alpha field. Returns closed outlines with their holes, in pixel units. */
export function trace(alpha: ArrayLike<number>, w: number, h: number, threshold = 0.5, tolerance = 0.6): Outline[] {
  // pad by one so shapes touching the border still close
  const W = w + 2, H = h + 2;
  const at = (x: number, y: number) => (x < 1 || y < 1 || x > w || y > h ? 0 : alpha[(y - 1) * w + x - 1]);
  const next = new Map<number, number>();
  const pts = new Map<number, Pt>();
  const hEdge = (x: number, y: number) => 2 * (y * W + x);
  const vEdge = (x: number, y: number) => 2 * (y * W + x) + 1;
  const lerp = (a: number, b: number) => (a === b ? 0.5 : Math.min(0.999, Math.max(0.001, (threshold - a) / (b - a))));
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const tl = at(x, y), tr = at(x + 1, y), br = at(x + 1, y + 1), bl = at(x, y + 1);
      const k = (tl > threshold ? 8 : 0) | (tr > threshold ? 4 : 0) | (br > threshold ? 2 : 0) | (bl > threshold ? 1 : 0);
      if (k === 0 || k === 15) continue;
      const E = {
        T: () => { const id = hEdge(x, y); pts.set(id, [x + lerp(tl, tr), y]); return id; },
        B: () => { const id = hEdge(x, y + 1); pts.set(id, [x + lerp(bl, br), y + 1]); return id; },
        L: () => { const id = vEdge(x, y); pts.set(id, [x, y + lerp(tl, bl)]); return id; },
        R: () => { const id = vEdge(x + 1, y); pts.set(id, [x + 1, y + lerp(tr, br)]); return id; },
      };
      const go = (a: keyof typeof E, b: keyof typeof E) => next.set(E[a](), E[b]());
      switch (k) { // every segment keeps the solid side on its right
        case 1: go('L', 'B'); break; case 14: go('B', 'L'); break;
        case 2: go('B', 'R'); break; case 13: go('R', 'B'); break;
        case 3: go('L', 'R'); break; case 12: go('R', 'L'); break;
        case 4: go('R', 'T'); break; case 11: go('T', 'R'); break;
        case 6: go('B', 'T'); break; case 9: go('T', 'B'); break;
        case 7: go('L', 'T'); break; case 8: go('T', 'L'); break;
        case 5: go('R', 'T'); go('L', 'B'); break;
        case 10: go('T', 'L'); go('B', 'R'); break;
      }
    }
  }
  const loops: Pt[][] = [];
  while (next.size) {
    const loop: Pt[] = [];
    let e: number | undefined = next.keys().next().value;
    while (e !== undefined && next.has(e)) {
      const p = pts.get(e)!;
      loop.push([p[0] - 0.5, p[1] - 0.5]);
      const n: number = next.get(e)!;
      next.delete(e);
      e = n;
    }
    const s = simplifyLoop(loop, tolerance);
    if (s.length >= 3 && Math.abs(area(s)) > 2) loops.push(s);
  }
  // big to small; even nesting depth is solid, odd is a hole in the smallest loop around it
  loops.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
  const depth: number[] = [];
  const out: Outline[] = [];
  const byLoop = new Map<number, Outline>();
  loops.forEach((l, i) => {
    let parent = -1;
    for (let j = i - 1; j >= 0; j--) if (inside(l[0], loops[j])) { parent = j; break; }
    depth[i] = parent < 0 ? 0 : depth[parent] + 1;
    if (depth[i] % 2 === 0) { const o: Outline = { outer: l, holes: [] }; out.push(o); byLoop.set(i, o); }
    else byLoop.get(parent)!.holes.push(l);
  });
  return out;
}

export const area = (p: Pt[]) => {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  return a / 2;
};
export const inside = ([x, y]: Pt, poly: Pt[]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};

function simplifyLoop(p: Pt[], tol: number): Pt[] {
  if (p.length < 8) return p;
  let far = 0, fd = -1;
  for (let i = 1; i < p.length; i++) {
    const d = (p[i][0] - p[0][0]) ** 2 + (p[i][1] - p[0][1]) ** 2;
    if (d > fd) { fd = d; far = i; }
  }
  return [...simplify(p.slice(0, far + 1), tol).slice(0, -1), ...simplify([...p.slice(far), p[0]], tol).slice(0, -1)];
}
function simplify(p: Pt[], tol: number): Pt[] {
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = p[a];
    const dx = p[b][0] - ax, dy = p[b][1] - ay, len = Math.hypot(dx, dy) || 1;
    let m = -1, md = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((p[i][0] - ax) * dy - (p[i][1] - ay) * dx) / len;
      if (d > md) { md = d; m = i; }
    }
    if (m > 0) { keep[m] = 1; stack.push([a, m], [m, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
