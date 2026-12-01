import * as THREE from 'three';

/** A mesh with faces of any size, the way modelling tools store it. */
export interface Poly {
  pos: number[];
  faces: number[][];
  mat: number[];
  smooth: boolean[];
  /** neighbouring faces steeper than this get a hard edge */
  angle: number;
}

/** One round of Catmull-Clark (or plain splitting when simple). */
export function subdivide(p: Poly, simple: boolean): Poly {
  const nv = p.pos.length / 3;
  const edges = new Map<number, { a: number; b: number; faces: number[]; at: number }>();
  const key = (a: number, b: number) => (a < b ? a * nv + b : b * nv + a);
  const pos = p.pos.slice();
  const facePt: number[] = [];
  p.faces.forEach((f, fi) => {
    let x = 0, y = 0, z = 0;
    f.forEach((v, i) => {
      x += p.pos[v * 3]; y += p.pos[v * 3 + 1]; z += p.pos[v * 3 + 2];
      const w = f[(i + 1) % f.length], k = key(v, w), e = edges.get(k);
      if (e) e.faces.push(fi); else edges.set(k, { a: v, b: w, faces: [fi], at: -1 });
    });
    facePt.push(pos.length / 3);
    pos.push(x / f.length, y / f.length, z / f.length);
  });
  const G = (i: number, c: number) => pos[i * 3 + c];
  for (const e of edges.values()) {
    e.at = pos.length / 3;
    const inner = !simple && e.faces.length === 2;
    for (let c = 0; c < 3; c++) pos.push(inner ? (G(e.a, c) + G(e.b, c) + G(facePt[e.faces[0]], c) + G(facePt[e.faces[1]], c)) / 4 : (G(e.a, c) + G(e.b, c)) / 2);
  }
  if (!simple) {
    const F = new Float64Array(nv * 3), R = new Float64Array(nv * 3), B = new Float64Array(nv * 3), n = new Uint32Array(nv), ne = new Uint32Array(nv), nb = new Uint32Array(nv);
    p.faces.forEach((f, fi) => f.forEach((v) => { n[v]++; for (let c = 0; c < 3; c++) F[v * 3 + c] += G(facePt[fi], c); }));
    for (const e of edges.values()) for (const v of [e.a, e.b]) {
      ne[v]++;
      const border = e.faces.length !== 2;
      if (border) nb[v]++;
      for (let c = 0; c < 3; c++) {
        const mid = (p.pos[e.a * 3 + c] + p.pos[e.b * 3 + c]) / 2;
        R[v * 3 + c] += mid;
        if (border) B[v * 3 + c] += mid;
      }
    }
    for (let v = 0; v < nv; v++) {
      if (!n[v]) continue;
      for (let c = 0; c < 3; c++) {
        const o = p.pos[v * 3 + c];
        pos[v * 3 + c] = nb[v] ? (nb[v] === 2 ? (B[v * 3 + c] / 2 + o) / 2 : o) : (F[v * 3 + c] / n[v] + (2 * R[v * 3 + c]) / ne[v] + (n[v] - 3) * o) / n[v];
      }
    }
  }
  const out: Poly = { pos, faces: [], mat: [], smooth: [], angle: p.angle };
  p.faces.forEach((f, fi) => f.forEach((v, i) => {
    const prev = f[(i + f.length - 1) % f.length], next = f[(i + 1) % f.length];
    out.faces.push([v, edges.get(key(v, next))!.at, facePt[fi], edges.get(key(prev, v))!.at]);
    out.mat.push(p.mat[fi]); out.smooth.push(p.smooth[fi]);
  }));
  return out;
}

/** Moves every point of a subdivided (all-quad) mesh to where endless subdivision would leave it. */
export function limitSurface(p: Poly): Poly {
  const nv = p.pos.length / 3, E = new Float64Array(nv * 3), F = new Float64Array(nv * 3), B = new Float64Array(nv * 3);
  const n = new Uint32Array(nv), nb = new Uint32Array(nv), seen = new Map<number, number>();
  const key = (a: number, b: number) => (a < b ? a * nv + b : b * nv + a);
  const add = (t: Float64Array, v: number, from: number) => { for (let c = 0; c < 3; c++) t[v * 3 + c] += p.pos[from * 3 + c]; };
  for (const f of p.faces) f.forEach((v, i) => {
    n[v]++;
    add(F, v, f[(i + 2) % 4]);
    const k = key(v, f[(i + 1) % 4]);
    seen.set(k, (seen.get(k) ?? 0) + 1);
  });
  for (const [k, count] of seen) {
    const a = Math.floor(k / nv), b = k % nv;
    add(E, a, b); add(E, b, a);
    if (count !== 2) { add(B, a, b); add(B, b, a); nb[a]++; nb[b]++; }
  }
  const pos = p.pos.map((x, i) => {
    const v = (i / 3) | 0, m = n[v];
    if (!m) return x;
    if (nb[v]) return nb[v] === 2 && m > 1 ? (4 * x + B[i]) / 6 : x;
    return (m * m * x + 4 * E[i] + F[i]) / (m * (m + 5));
  });
  return { ...p, pos };
}

/** Adds a mirrored copy, joining vertices that sit on the mirror plane. */
export function mirrorPoly(p: Poly, axis: number, tolerance: number, space: THREE.Matrix4 | null): Poly {
  const nv = p.pos.length / 3, pos = p.pos.slice(), map = new Int32Array(nv);
  const inv = space?.clone().invert(), v = new THREE.Vector3();
  for (let i = 0; i < nv; i++) {
    v.fromArray(p.pos, i * 3);
    if (space) v.applyMatrix4(space);
    const d = v.getComponent(axis);
    if (tolerance > 0 && Math.abs(d) <= tolerance) { map[i] = i; continue; }
    v.setComponent(axis, -d);
    if (inv) v.applyMatrix4(inv);
    map[i] = pos.length / 3;
    pos.push(v.x, v.y, v.z);
  }
  const extra = p.faces.map((f) => f.map((i) => map[i]).reverse());
  return { pos, faces: [...p.faces, ...extra], mat: [...p.mat, ...p.mat], smooth: [...p.smooth, ...p.smooth], angle: p.angle };
}

export function arrayPoly(p: Poly, count: number, fixed: number[], relative: number[]): Poly {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  p.pos.forEach((x, i) => { lo[i % 3] = Math.min(lo[i % 3], x); hi[i % 3] = Math.max(hi[i % 3], x); });
  const step = [0, 1, 2].map((c) => fixed[c] + relative[c] * (hi[c] - lo[c]));
  const out: Poly = { pos: [], faces: [], mat: [], smooth: [], angle: p.angle };
  const nv = p.pos.length / 3;
  for (let k = 0; k < Math.max(1, count); k++) {
    if (k && out.faces.length > 200_000) break;
    for (let i = 0; i < p.pos.length; i++) out.pos.push(p.pos[i] + step[i % 3] * k);
    for (const f of p.faces) out.faces.push(f.map((v) => v + nv * k));
    out.mat.push(...p.mat); out.smooth.push(...p.smooth);
  }
  return out;
}

/** Gives a surface thickness and closes its open borders. */
export function solidifyPoly(p: Poly, thickness: number, side: number): Poly {
  const nv = p.pos.length / 3, N = new Float64Array(nv * 3);
  for (const f of p.faces) { const n = faceNormal(p, f); for (const v of f) { N[v * 3] += n.x; N[v * 3 + 1] += n.y; N[v * 3 + 2] += n.z; } }
  const outer = thickness * (side + 1) / 2, inner = outer - thickness;
  const pos = new Array<number>(nv * 6);
  for (let i = 0; i < nv; i++) {
    const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1;
    for (let c = 0; c < 3; c++) { pos[i * 3 + c] = p.pos[i * 3 + c] + (N[i * 3 + c] / l) * outer; pos[(nv + i) * 3 + c] = p.pos[i * 3 + c] + (N[i * 3 + c] / l) * inner; }
  }
  const out: Poly = { pos, faces: [...p.faces, ...p.faces.map((f) => f.map((v) => v + nv).reverse())], mat: [...p.mat, ...p.mat], smooth: [...p.smooth, ...p.smooth], angle: p.angle };
  const seen = new Map<string, number>();
  for (const f of p.faces) f.forEach((v, i) => { const w = f[(i + 1) % f.length], k = v < w ? `${v}_${w}` : `${w}_${v}`; seen.set(k, (seen.get(k) ?? 0) + 1); });
  p.faces.forEach((f, fi) => f.forEach((v, i) => {
    const w = f[(i + 1) % f.length];
    if (seen.get(v < w ? `${v}_${w}` : `${w}_${v}`) === 1) { out.faces.push([w, v, v + nv, w + nv]); out.mat.push(p.mat[fi]); out.smooth.push(false); }
  }));
  return out;
}

function faceNormal(p: Poly, f: number[]): THREE.Vector3 {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < f.length; i++) {
    const a = f[i] * 3, b = f[(i + 1) % f.length] * 3, P = p.pos;
    x += (P[a + 1] - P[b + 1]) * (P[a + 2] + P[b + 2]);
    y += (P[a + 2] - P[b + 2]) * (P[a] + P[b]);
    z += (P[a] - P[b]) * (P[a + 1] + P[b + 1]);
  }
  return new THREE.Vector3(x, y, z); // length is twice the area
}

/** Triangles for one face, as corner positions within the face. */
function triangulate(p: Poly, f: number[], n: THREE.Vector3): number[][] {
  if (f.length === 3) return [[0, 1, 2]];
  const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
  const [u, v, flip] = az >= ax && az >= ay ? [0, 1, n.z < 0] : ax >= ay ? [1, 2, n.x < 0] : [2, 0, n.y < 0];
  const pts = f.map((i) => new THREE.Vector2(p.pos[i * 3 + u], p.pos[i * 3 + v] * 1));
  if (f.length === 4) {
    const cross = (a: number, b: number, c: number) => (pts[b].x - pts[a].x) * (pts[c].y - pts[a].y) - (pts[b].y - pts[a].y) * (pts[c].x - pts[a].x);
    const s = flip ? -1 : 1;
    if (cross(0, 1, 2) * s > 0 && cross(0, 2, 3) * s > 0) return [[0, 1, 2], [0, 2, 3]];
    if (cross(1, 2, 3) * s > 0 && cross(1, 3, 0) * s > 0) return [[1, 2, 3], [1, 3, 0]];
  }
  const tris = THREE.ShapeUtils.triangulateShape(pts, []);
  if (!tris.length) return f.slice(2).map((_, i) => [0, i + 1, i + 2]);
  const cw = (t: number[]) => (pts[t[1]].x - pts[t[0]].x) * (pts[t[2]].y - pts[t[0]].y) - (pts[t[1]].y - pts[t[0]].y) * (pts[t[2]].x - pts[t[0]].x) < 0;
  return tris.map((t) => (cw(t) !== flip ? [t[0], t[2], t[1]] : t));
}

export function polyToGeometry(p: Poly): THREE.BufferGeometry {
  const normals = p.faces.map((f) => faceNormal(p, f));
  const units = normals.map((n) => n.clone().normalize());
  const around = new Map<number, number[]>();
  p.faces.forEach((f, i) => f.forEach((v) => { const l = around.get(v); if (l) l.push(i); else around.set(v, [i]); }));
  const cosLimit = Math.cos(Math.min(Math.PI, p.angle + 1e-4));
  const order = p.faces.map((_, i) => i).sort((a, b) => p.mat[a] - p.mat[b]);
  const P: number[] = [], N: number[] = [];
  const geo = new THREE.BufferGeometry();
  let start = 0;
  const n = new THREE.Vector3();
  order.forEach((fi, k) => {
    const f = p.faces[fi];
    const cn = f.map((v) => {
      if (!p.smooth[fi]) return units[fi].toArray();
      n.set(0, 0, 0);
      for (const o of around.get(v)!) if (o === fi || (p.smooth[o] && units[o].dot(units[fi]) >= cosLimit)) n.add(normals[o]);
      return n.lengthSq() > 0 ? n.normalize().toArray() : units[fi].toArray();
    });
    for (const t of triangulate(p, f, normals[fi])) for (const c of t) { P.push(p.pos[f[c] * 3], p.pos[f[c] * 3 + 1], p.pos[f[c] * 3 + 2]); N.push(...cn[c]); }
    const m = p.mat[fi];
    if (k === order.length - 1 || p.mat[order[k + 1]] !== m) { geo.addGroup(start, P.length / 3 - start, Math.max(0, m)); start = P.length / 3; }
  });
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  return geo;
}
